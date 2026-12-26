"""Integration tests for M5-BE Utility Bills (unit/property bills, split preview, edit/cancel, MinIO docs, cross-owner 404)."""

from __future__ import annotations

import os
from typing import Any

import boto3
import httpx
import pytest
from app.core.config import get_settings
from app.core.storage import (
    S3StorageBackend,
    get_storage_backend,
    reset_storage_backend,
)
from app.modules.audit.models import AuditLog
from app.modules.bills import service as bills_service
from app.modules.bills.models import Bill
from httpx import AsyncClient
from tests.factories import create_property, create_tenancy, create_tenant, create_unit

# Ensure real local MinIO settings match infra/docker-compose.yml in test runs
os.environ.setdefault("S3_ENDPOINT", "http://localhost:9000")
os.environ.setdefault("S3_BUCKET", "house-docs")
os.environ.setdefault("S3_ACCESS_KEY", "minioadmin")
os.environ.setdefault("S3_SECRET_KEY", "minioadmin123")
os.environ.setdefault("S3_REGION", "auto")


def _ensure_minio_bucket_exists() -> None:
    settings = get_settings()
    client = boto3.client(
        "s3",
        endpoint_url=settings.s3_endpoint,
        aws_access_key_id=settings.s3_access_key,
        aws_secret_access_key=settings.s3_secret_key,
        region_name=settings.s3_region,
    )
    existing = [b["Name"] for b in client.list_buckets().get("Buckets", [])]
    if settings.s3_bucket not in existing:
        client.create_bucket(Bucket=settings.s3_bucket)


async def _cleanup_minio_prefix(prefix: str = "owners/") -> None:
    storage = get_storage_backend()
    if isinstance(storage, S3StorageBackend):
        for obj in await storage.list_objects(prefix):
            await storage.delete_object(obj.key)


async def _upload_real_minio_document(
    async_client: AsyncClient,
    headers: dict[str, str],
    *,
    ref_kind: str,
    ref_id: str,
    category: str = "bill",
    file_name: str = "utility_bill.pdf",
) -> dict[str, Any]:
    payload_bytes = b"%PDF-1.4\n%HouseUtilityBillTest\n" + b"0" * 512
    up_res = await async_client.post(
        "/api/v1/documents/upload-url",
        json={
            "ref": {"kind": ref_kind, "id": ref_id},
            "category": category,
            "file_name": file_name,
            "content_type": "application/pdf",
            "size_bytes": len(payload_bytes),
        },
        headers=headers,
    )
    assert up_res.status_code == 200, up_res.text
    up_data = up_res.json()

    async with httpx.AsyncClient(timeout=10.0) as s3_http:
        put_res = await s3_http.put(
            up_data["upload_url"],
            content=payload_bytes,
            headers=up_data["headers"],
        )
        assert put_res.status_code in (200, 204), put_res.text

    confirm_res = await async_client.post(
        "/api/v1/documents",
        json={
            "storage_key": up_data["storage_key"],
            "ref": {"kind": ref_kind, "id": ref_id},
            "category": category,
            "file_name": file_name,
            "content_type": "application/pdf",
            "size_bytes": len(payload_bytes),
        },
        headers=headers,
    )
    assert confirm_res.status_code == 201, confirm_res.text
    return dict(confirm_res.json())


@pytest.mark.asyncio
async def test_unit_scope_bills_occupied_vacant_owner_pays_and_mid_period_switch(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    freeze_date: Any,
) -> None:
    assert owner.id is not None

    with freeze_date("2026-01-20"):
        prop = await create_property(
            owner.id, client=async_client, headers=auth_headers
        )
        unit_occ = await create_unit(
            owner.id, prop["id"], name="101", client=async_client, headers=auth_headers
        )
        unit_vac = await create_unit(
            owner.id, prop["id"], name="102", client=async_client, headers=auth_headers
        )
        unit_switch = await create_unit(
            owner.id, prop["id"], name="103", client=async_client, headers=auth_headers
        )

        t1 = await create_tenant(
            owner.id, full_name="Alice", client=async_client, headers=auth_headers
        )
        tenancy_occ = await create_tenancy(
            owner.id,
            unit_occ["id"],
            t1["id"],
            start_date="2026-01-01",
            agreed_rent_paise=1_000_000,
            client=async_client,
            headers=auth_headers,
        )

        # Validation: period_end < period_start -> 422 bill_period_invalid
        bad_period = await async_client.post(
            "/api/v1/bills",
            json={
                "scope": "unit",
                "property_id": prop["id"],
                "unit_id": unit_occ["id"],
                "type": "electricity",
                "period_start": "2026-01-31",
                "period_end": "2026-01-01",
                "amount_paise": 150_000,
            },
            headers=auth_headers,
        )
        assert bad_period.status_code == 422
        assert bad_period.json()["error"]["code"] == "bill_period_invalid"

        # Validation: split_mode on unit bill rejected
        bad_split = await async_client.post(
            "/api/v1/bills",
            json={
                "scope": "unit",
                "property_id": prop["id"],
                "unit_id": unit_occ["id"],
                "type": "electricity",
                "period_start": "2026-01-01",
                "period_end": "2026-01-31",
                "amount_paise": 150_000,
                "split_mode": "equal",
            },
            headers=auth_headers,
        )
        assert bad_split.status_code == 422
        assert bad_split.json()["error"]["code"] == "bill_split_invalid"

        # Pre-pay excess on tenancy_occ so credit auto-applies to new utility bill
        pay_res = await async_client.post(
            "/api/v1/payments",
            json={
                "tenancy_id": tenancy_occ["id"],
                "amount_paise": 1_100_000,  # 1,000,000 rent + 100,000 credit
                "paid_on": "2026-01-05",
                "mode": "upi",
            },
            headers=auth_headers,
        )
        assert pay_res.status_code == 201
        assert pay_res.json()["unallocated_paise"] == 100_000

        # 1) Occupied unit-scope bill with omitted period (defaults to Jan 2026 calendar month)
        bill_occ_res = await async_client.post(
            "/api/v1/bills",
            json={
                "scope": "unit",
                "property_id": prop["id"],
                "unit_id": unit_occ["id"],
                "type": "electricity",
                "amount_paise": 150_000,
                "units_consumed": 212.5,
                "bill_number": "BESCOM-101",
                "bill_due_date": "2026-01-25",
                "notes": "Jan meter reading",
            },
            headers=auth_headers,
        )
        assert bill_occ_res.status_code == 201, bill_occ_res.text
        bill_occ = bill_occ_res.json()
        assert bill_occ["period_start"] == "2026-01-01"
        assert bill_occ["period_end"] == "2026-01-31"
        assert bill_occ["owner_absorbed_paise"] == 0
        assert bill_occ["units_consumed"] == 212.5
        assert bill_occ["bill_number"] == "BESCOM-101"
        assert len(bill_occ["shares"]) == 1
        share = bill_occ["shares"][0]
        assert share["unit_id"] == unit_occ["id"]
        assert share["tenancy_id"] == tenancy_occ["id"]
        assert share["amount_paise"] == 150_000
        assert share["charge_id"] is not None
        assert share["charge_status"] == "partial"
        assert share["charge_allocated_paise"] == 100_000
        assert share["charge_outstanding_paise"] == 50_000

        # Charge created on ledger with bill_id & source="bill"
        charge_res = await async_client.get(
            f"/api/v1/charges/{share['charge_id']}", headers=auth_headers
        )
        assert charge_res.status_code == 200
        ch = charge_res.json()
        assert ch["type"] == "electricity"
        assert ch["source"] == "bill"
        assert ch["bill_id"] == bill_occ["id"]
        assert ch["due_date"] == "2026-01-25"

        # 2) Occupied unit with charge_tenant=False -> owner absorbs 100%, no charge
        bill_owner_res = await async_client.post(
            "/api/v1/bills",
            json={
                "scope": "unit",
                "property_id": prop["id"],
                "unit_id": unit_occ["id"],
                "type": "water",
                "period_start": "2026-01-01",
                "period_end": "2026-01-31",
                "amount_paise": 60_000,
                "charge_tenant": False,
            },
            headers=auth_headers,
        )
        assert bill_owner_res.status_code == 201
        bill_owner = bill_owner_res.json()
        assert bill_owner["shares"] == []
        assert bill_owner["owner_absorbed_paise"] == 60_000

        # 3) Vacant unit -> owner absorbs 100%, no charge
        bill_vac_res = await async_client.post(
            "/api/v1/bills",
            json={
                "scope": "unit",
                "property_id": prop["id"],
                "unit_id": unit_vac["id"],
                "type": "municipal",
                "period_start": "2026-01-01",
                "period_end": "2026-01-31",
                "amount_paise": 90_000,
            },
            headers=auth_headers,
        )
        assert bill_vac_res.status_code == 201
        bill_vac = bill_vac_res.json()
        assert bill_vac["shares"] == []
        assert bill_vac["owner_absorbed_paise"] == 90_000
        assert len(bill_vac["warnings"]) >= 1

        # 4) Multiple tenancies overlapping period -> selects tenancy active on period_end
        t_old = await create_tenant(
            owner.id, full_name="Bob Old", client=async_client, headers=auth_headers
        )
        t_new = await create_tenant(
            owner.id, full_name="Carol New", client=async_client, headers=auth_headers
        )
        ten_old = await create_tenancy(
            owner.id,
            unit_switch["id"],
            t_old["id"],
            start_date="2026-01-01",
            agreed_rent_paise=800_000,
            client=async_client,
            headers=auth_headers,
        )
        end_res = await async_client.post(
            f"/api/v1/tenancies/{ten_old['id']}/end",
            json={"end_date": "2026-01-10", "last_period_mode": "prorated"},
            headers=auth_headers,
        )
        assert end_res.status_code == 200

        ten_new = await create_tenancy(
            owner.id,
            unit_switch["id"],
            t_new["id"],
            start_date="2026-01-15",
            agreed_rent_paise=850_000,
            client=async_client,
            headers=auth_headers,
        )
        bill_switch_res = await async_client.post(
            "/api/v1/bills",
            json={
                "scope": "unit",
                "property_id": prop["id"],
                "unit_id": unit_switch["id"],
                "type": "electricity",
                "period_start": "2026-01-01",
                "period_end": "2026-01-31",
                "amount_paise": 120_000,
            },
            headers=auth_headers,
        )
        assert bill_switch_res.status_code == 201
        bill_switch = bill_switch_res.json()
        assert len(bill_switch["shares"]) == 1
        assert bill_switch["shares"][0]["tenancy_id"] == ten_new["id"]
        assert bill_switch["shares"][0]["tenant_name"] == "Carol New"


@pytest.mark.asyncio
async def test_property_scope_preview_equals_persisted_equal_manual_owner_pays_and_vacant(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    freeze_date: Any,
) -> None:
    assert owner.id is not None

    with freeze_date("2026-02-10"):
        prop = await create_property(
            owner.id, client=async_client, headers=auth_headers
        )
        # Create units out of alphabetical order to verify deterministic unit-name sorting
        u_c = await create_unit(
            owner.id,
            prop["id"],
            name="C-301",
            client=async_client,
            headers=auth_headers,
        )
        u_a = await create_unit(
            owner.id,
            prop["id"],
            name="A-101",
            client=async_client,
            headers=auth_headers,
        )
        u_b = await create_unit(
            owner.id,
            prop["id"],
            name="B-201",
            client=async_client,
            headers=auth_headers,
        )
        u_vac = await create_unit(
            owner.id,
            prop["id"],
            name="D-401",
            client=async_client,
            headers=auth_headers,
        )

        # Property with 0 occupied units (before creating tenancies)
        empty_preview = await async_client.post(
            "/api/v1/bills/preview-split",
            json={
                "property_id": prop["id"],
                "type": "water",
                "period_start": "2026-02-01",
                "period_end": "2026-02-28",
                "amount_paise": 100_000,
                "split_mode": "equal",
            },
            headers=auth_headers,
        )
        assert empty_preview.status_code == 200
        assert empty_preview.json()["shares"] == []
        assert empty_preview.json()["owner_absorbed_paise"] == 100_000
        assert len(empty_preview.json()["warnings"]) >= 1

        # Occupy A-101, B-201, C-301; leave D-401 vacant
        for unit, t_name in [
            (u_a, "Tenant A"),
            (u_b, "Tenant B"),
            (u_c, "Tenant C"),
        ]:
            t = await create_tenant(
                owner.id, full_name=t_name, client=async_client, headers=auth_headers
            )
            await create_tenancy(
                owner.id,
                unit["id"],
                t["id"],
                start_date="2026-02-01",
                client=async_client,
                headers=auth_headers,
            )

        # 1) Equal split: 100,000 paise across 3 occupied units -> 33334, 33333, 33333
        preview_eq_res = await async_client.post(
            "/api/v1/bills/preview-split",
            json={
                "property_id": prop["id"],
                "type": "water",
                "period_start": "2026-02-01",
                "period_end": "2026-02-28",
                "amount_paise": 100_000,
                "split_mode": "equal",
            },
            headers=auth_headers,
        )
        assert preview_eq_res.status_code == 200, preview_eq_res.text
        preview_eq = preview_eq_res.json()
        assert [(s["unit_id"], s["amount_paise"]) for s in preview_eq["shares"]] == [
            (u_a["id"], 33_334),
            (u_b["id"], 33_333),
            (u_c["id"], 33_333),
        ]
        assert preview_eq["owner_absorbed_paise"] == 0

        # Persist equal split -> matches preview to the exact paisa
        bill_eq_res = await async_client.post(
            "/api/v1/bills",
            json={
                "scope": "property",
                "property_id": prop["id"],
                "type": "water",
                "period_start": "2026-02-01",
                "period_end": "2026-02-28",
                "amount_paise": 100_000,
                "split_mode": "equal",
            },
            headers=auth_headers,
        )
        assert bill_eq_res.status_code == 201, bill_eq_res.text
        bill_eq = bill_eq_res.json()
        assert [(s["unit_id"], s["amount_paise"]) for s in bill_eq["shares"]] == [
            (s["unit_id"], s["amount_paise"]) for s in preview_eq["shares"]
        ]
        assert bill_eq["owner_absorbed_paise"] == preview_eq["owner_absorbed_paise"]
        assert all(s["charge_id"] is not None for s in bill_eq["shares"])

        # 2) Manual split: sum > total -> 422 bill_split_invalid
        bad_manual_sum = await async_client.post(
            "/api/v1/bills/preview-split",
            json={
                "property_id": prop["id"],
                "type": "electricity",
                "period_start": "2026-02-01",
                "period_end": "2026-02-28",
                "amount_paise": 100_000,
                "split_mode": "manual",
                "manual_shares": [
                    {"unit_id": u_a["id"], "amount_paise": 60_000},
                    {"unit_id": u_b["id"], "amount_paise": 50_000},
                ],
            },
            headers=auth_headers,
        )
        assert bad_manual_sum.status_code == 422
        assert bad_manual_sum.json()["error"]["code"] == "bill_split_invalid"

        # Manual split targeting vacant unit -> 422 bill_split_invalid
        bad_manual_vacant = await async_client.post(
            "/api/v1/bills",
            json={
                "scope": "property",
                "property_id": prop["id"],
                "type": "electricity",
                "period_start": "2026-02-01",
                "period_end": "2026-02-28",
                "amount_paise": 100_000,
                "split_mode": "manual",
                "manual_shares": [
                    {"unit_id": u_vac["id"], "amount_paise": 50_000},
                ],
            },
            headers=auth_headers,
        )
        assert bad_manual_vacant.status_code == 422
        assert bad_manual_vacant.json()["error"]["code"] == "bill_split_invalid"

        # Valid manual split with remainder absorbed by owner & zero-share unit skipped
        manual_req = {
            "property_id": prop["id"],
            "type": "electricity",
            "period_start": "2026-02-01",
            "period_end": "2026-02-28",
            "amount_paise": 100_000,
            "split_mode": "manual",
            "manual_shares": [
                {"unit_id": u_a["id"], "amount_paise": 40_000},
                {"unit_id": u_b["id"], "amount_paise": 35_000},
                {"unit_id": u_c["id"], "amount_paise": 0},
            ],
        }
        prev_manual = await async_client.post(
            "/api/v1/bills/preview-split", json=manual_req, headers=auth_headers
        )
        assert prev_manual.status_code == 200
        bill_manual_res = await async_client.post(
            "/api/v1/bills",
            json={"scope": "property", **manual_req},
            headers=auth_headers,
        )
        assert bill_manual_res.status_code == 201
        bill_manual = bill_manual_res.json()
        assert (
            [(s["unit_id"], s["amount_paise"]) for s in bill_manual["shares"]]
            == [(s["unit_id"], s["amount_paise"]) for s in prev_manual.json()["shares"]]
            == [(u_a["id"], 40_000), (u_b["id"], 35_000)]
        )
        assert bill_manual["owner_absorbed_paise"] == 25_000

        # 3) Owner-pays split mode: 0 charges, 100% owner absorbed
        bill_op_res = await async_client.post(
            "/api/v1/bills",
            json={
                "scope": "property",
                "property_id": prop["id"],
                "type": "municipal",
                "period_start": "2026-02-01",
                "period_end": "2026-02-28",
                "amount_paise": 250_000,
                "split_mode": "owner_pays",
            },
            headers=auth_headers,
        )
        assert bill_op_res.status_code == 201
        bill_op = bill_op_res.json()
        assert bill_op["shares"] == []
        assert bill_op["owner_absorbed_paise"] == 250_000


@pytest.mark.asyncio
async def test_edit_and_cancel_bill_recomputes_allocations_into_credit_and_audits(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    freeze_date: Any,
) -> None:
    assert owner.id is not None

    with freeze_date("2026-03-10"):
        prop = await create_property(
            owner.id, client=async_client, headers=auth_headers
        )
        unit = await create_unit(
            owner.id, prop["id"], name="101", client=async_client, headers=auth_headers
        )
        tenant = await create_tenant(
            owner.id, full_name="Dinesh", client=async_client, headers=auth_headers
        )
        tenancy = await create_tenancy(
            owner.id,
            unit["id"],
            tenant["id"],
            start_date="2026-03-01",
            agreed_rent_paise=1_000_000,
            client=async_client,
            headers=auth_headers,
        )

        # Create unit bill 200,000 due 2026-03-15
        bill_res = await async_client.post(
            "/api/v1/bills",
            json={
                "scope": "unit",
                "property_id": prop["id"],
                "unit_id": unit["id"],
                "type": "electricity",
                "period_start": "2026-03-01",
                "period_end": "2026-03-31",
                "amount_paise": 200_000,
                "bill_due_date": "2026-03-15",
            },
            headers=auth_headers,
        )
        assert bill_res.status_code == 201
        bill = bill_res.json()
        old_charge_id = bill["shares"][0]["charge_id"]

        # Pay 1,150,000 (1,000,000 rent + 150,000 partial on electricity bill)
        pay_res = await async_client.post(
            "/api/v1/payments",
            json={
                "tenancy_id": tenancy["id"],
                "amount_paise": 1_150_000,
                "paid_on": "2026-03-12",
                "mode": "bank_transfer",
            },
            headers=auth_headers,
        )
        assert pay_res.status_code == 201
        assert pay_res.json()["allocated_paise"] == 1_150_000

        # Edit bill amount down from 200,000 to 100,000 -> 50,000 becomes credit!
        patch_res = await async_client.patch(
            f"/api/v1/bills/{bill['id']}",
            json={"amount_paise": 100_000, "notes": "Corrected meter reading"},
            headers=auth_headers,
        )
        assert patch_res.status_code == 200, patch_res.text
        edited = patch_res.json()
        assert edited["is_edited"] is True
        assert edited["last_edited_at"] is not None
        assert edited["amount_paise"] == 100_000
        new_charge_id = edited["shares"][0]["charge_id"]
        assert new_charge_id != old_charge_id
        assert edited["shares"][0]["charge_status"] == "paid"
        assert edited["shares"][0]["charge_allocated_paise"] == 100_000

        old_ch = await async_client.get(
            f"/api/v1/charges/{old_charge_id}", headers=auth_headers
        )
        assert old_ch.json()["status"] == "cancelled"

        bal_after_edit = await async_client.get(
            f"/api/v1/tenancies/{tenancy['id']}/balance", headers=auth_headers
        )
        assert bal_after_edit.json()["credit"] == 50_000
        assert bal_after_edit.json()["outstanding"] == 0

        # Cancel bill (with empty body) -> cancels new charge, full 150,000 becomes credit!
        cancel_res = await async_client.post(
            f"/api/v1/bills/{bill['id']}/cancel",
            json={},
            headers=auth_headers,
        )
        assert cancel_res.status_code == 200, cancel_res.text
        cancelled = cancel_res.json()
        assert cancelled["cancelled_at"] is not None
        assert cancelled["shares"][0]["charge_status"] == "cancelled"

        bal_after_cancel = await async_client.get(
            f"/api/v1/tenancies/{tenancy['id']}/balance", headers=auth_headers
        )
        assert bal_after_cancel.json()["credit"] == 150_000
        assert bal_after_cancel.json()["outstanding"] == 0

        # Re-cancelling or editing cancelled bill -> 409
        dup_cancel = await async_client.post(
            f"/api/v1/bills/{bill['id']}/cancel",
            json={"reason": "Again"},
            headers=auth_headers,
        )
        assert dup_cancel.status_code == 409

        edit_cancelled = await async_client.patch(
            f"/api/v1/bills/{bill['id']}",
            json={"notes": "Nope"},
            headers=auth_headers,
        )
        assert edit_cancelled.status_code == 409

        audits = await AuditLog.find(
            AuditLog.owner_id == owner.id,
            AuditLog.entity_type == "bill",
            AuditLog.entity_id == bill["id"],
        ).to_list()
        assert {a.action for a in audits} == {"create", "update", "cancel"}


@pytest.mark.asyncio
async def test_bill_document_minio_filters_absorbed_total_and_cross_owner_404(
    async_client: AsyncClient,
    owner: Any,
    second_owner: Any,
    auth_headers: dict[str, str],
    second_owner_headers: dict[str, str],
    freeze_date: Any,
) -> None:
    assert owner.id is not None and second_owner.id is not None
    reset_storage_backend()
    _ensure_minio_bucket_exists()
    await _cleanup_minio_prefix("owners/")

    try:
        with freeze_date("2026-04-10"):
            prop1 = await create_property(
                owner.id, name="Sunrise", client=async_client, headers=auth_headers
            )
            prop2 = await create_property(
                owner.id, name="Moonlight", client=async_client, headers=auth_headers
            )
            u1 = await create_unit(
                owner.id,
                prop1["id"],
                name="101",
                client=async_client,
                headers=auth_headers,
            )
            await create_unit(
                owner.id,
                prop1["id"],
                name="102",
                client=async_client,
                headers=auth_headers,
            )
            t1 = await create_tenant(
                owner.id, full_name="Esha", client=async_client, headers=auth_headers
            )
            ten1 = await create_tenancy(
                owner.id,
                u1["id"],
                t1["id"],
                start_date="2026-04-01",
                client=async_client,
                headers=auth_headers,
            )

            # Foreign owner's property + document uploaded to MinIO
            foreign_prop = await create_property(
                second_owner.id,
                name="Foreign Tower",
                client=async_client,
                headers=second_owner_headers,
            )
            foreign_doc = await _upload_real_minio_document(
                async_client,
                second_owner_headers,
                ref_kind="property",
                ref_id=foreign_prop["id"],
                file_name="foreign_bill.pdf",
            )

            # Using foreign bill_document_id -> 404
            bad_doc_bill = await async_client.post(
                "/api/v1/bills",
                json={
                    "scope": "property",
                    "property_id": prop1["id"],
                    "type": "water",
                    "period_start": "2026-04-01",
                    "period_end": "2026-04-30",
                    "amount_paise": 50_000,
                    "split_mode": "owner_pays",
                    "bill_document_id": foreign_doc["id"],
                },
                headers=auth_headers,
            )
            assert bad_doc_bill.status_code == 404

            # Owned document uploaded to real MinIO
            own_doc = await _upload_real_minio_document(
                async_client,
                auth_headers,
                ref_kind="property",
                ref_id=prop1["id"],
                file_name="water_apr.pdf",
            )

            # Bill 1: prop1, Apr 2026, equal split (u1 occupied, u2 vacant) with MinIO doc
            b1_res = await async_client.post(
                "/api/v1/bills",
                json={
                    "scope": "property",
                    "property_id": prop1["id"],
                    "type": "water",
                    "period_start": "2026-04-01",
                    "period_end": "2026-04-30",
                    "amount_paise": 80_000,
                    "split_mode": "equal",
                    "bill_document_id": own_doc["id"],
                },
                headers=auth_headers,
            )
            assert b1_res.status_code == 201, b1_res.text
            b1 = b1_res.json()
            assert b1["bill_document_id"] == own_doc["id"]

            # Upload a second document directly referencing the created bill (tests main.py "bill" ref checker!)
            direct_bill_doc = await _upload_real_minio_document(
                async_client,
                auth_headers,
                ref_kind="bill",
                ref_id=b1["id"],
                file_name="bill_attachment.pdf",
            )
            assert direct_bill_doc["ref"] == {"kind": "bill", "id": b1["id"]}

            # Bill 2: prop1, Mar 2026, owner_pays -> 100,000 absorbed
            b2_res = await async_client.post(
                "/api/v1/bills",
                json={
                    "scope": "property",
                    "property_id": prop1["id"],
                    "type": "municipal",
                    "period_start": "2026-03-01",
                    "period_end": "2026-03-31",
                    "amount_paise": 100_000,
                    "split_mode": "owner_pays",
                },
                headers=auth_headers,
            )
            assert b2_res.status_code == 201

            # Bill 3: prop2, Apr 2026, owner_pays -> 45,000 absorbed
            b3_res = await async_client.post(
                "/api/v1/bills",
                json={
                    "scope": "property",
                    "property_id": prop2["id"],
                    "type": "electricity",
                    "period_start": "2026-04-01",
                    "period_end": "2026-04-30",
                    "amount_paise": 45_000,
                    "split_mode": "owner_pays",
                },
                headers=auth_headers,
            )
            assert b3_res.status_code == 201

            # Bill 4: prop2, Apr 2026, owner_pays, then cancelled -> excluded from absorbed total
            b4_res = await async_client.post(
                "/api/v1/bills",
                json={
                    "scope": "property",
                    "property_id": prop2["id"],
                    "type": "water",
                    "period_start": "2026-04-01",
                    "period_end": "2026-04-30",
                    "amount_paise": 30_000,
                    "split_mode": "owner_pays",
                },
                headers=auth_headers,
            )
            assert b4_res.status_code == 201
            b4 = b4_res.json()
            cancel_b4 = await async_client.post(
                f"/api/v1/bills/{b4['id']}/cancel",
                json={"reason": "Duplicate entry"},
                headers=auth_headers,
            )
            assert cancel_b4.status_code == 200

            # Verify owner_absorbed_total helper for M8-BE
            assert await bills_service.owner_absorbed_total(owner.id) == 145_000
            assert (
                await bills_service.owner_absorbed_total(
                    owner.id, property_id=prop1["id"]
                )
                == 100_000
            )
            assert (
                await bills_service.owner_absorbed_total(owner.id, month="2026-04")
                == 45_000
            )
            assert (
                await bills_service.owner_absorbed_total(
                    owner.id, property_id=prop2["id"], month="2026-04"
                )
                == 45_000
            )
            assert await bills_service.owner_absorbed_total(second_owner.id) == 0

            # List filters & pagination
            list_prop1 = await async_client.get(
                f"/api/v1/bills?property_id={prop1['id']}&period=2026-04",
                headers=auth_headers,
            )
            assert list_prop1.status_code == 200
            assert [item["id"] for item in list_prop1.json()["items"]] == [b1["id"]]

            list_unit1 = await async_client.get(
                f"/api/v1/bills?unit_id={u1['id']}&tenancy_id={ten1['id']}",
                headers=auth_headers,
            )
            assert list_unit1.status_code == 200
            assert [item["id"] for item in list_unit1.json()["items"]] == [b1["id"]]

            list_active_only = await async_client.get(
                "/api/v1/bills?include_cancelled=false&limit=2",
                headers=auth_headers,
            )
            assert list_active_only.status_code == 200
            page1 = list_active_only.json()
            assert len(page1["items"]) == 2
            assert page1["next_cursor"] is not None

            page2_res = await async_client.get(
                f"/api/v1/bills?include_cancelled=false&limit=2&cursor={page1['next_cursor']}",
                headers=auth_headers,
            )
            assert page2_res.status_code == 200
            page2 = page2_res.json()
            assert len(page2["items"]) == 1
            assert page2["next_cursor"] is None
            assert b4["id"] not in {i["id"] for i in page1["items"] + page2["items"]}

            # Cross-owner 404 isolation on every bill endpoint
            assert (
                await async_client.get(
                    f"/api/v1/bills/{b1['id']}", headers=second_owner_headers
                )
            ).status_code == 404
            assert (
                await async_client.patch(
                    f"/api/v1/bills/{b1['id']}",
                    json={"notes": "Hijack"},
                    headers=second_owner_headers,
                )
            ).status_code == 404
            assert (
                await async_client.post(
                    f"/api/v1/bills/{b1['id']}/cancel",
                    json={"reason": "Hijack"},
                    headers=second_owner_headers,
                )
            ).status_code == 404
            assert (
                await async_client.post(
                    "/api/v1/bills/preview-split",
                    json={
                        "property_id": prop1["id"],
                        "type": "water",
                        "period_start": "2026-04-01",
                        "period_end": "2026-04-30",
                        "amount_paise": 50_000,
                        "split_mode": "equal",
                    },
                    headers=second_owner_headers,
                )
            ).status_code == 404
            assert (
                await async_client.post(
                    "/api/v1/bills",
                    json={
                        "scope": "property",
                        "property_id": prop1["id"],
                        "type": "water",
                        "period_start": "2026-04-01",
                        "period_end": "2026-04-30",
                        "amount_paise": 50_000,
                        "split_mode": "owner_pays",
                    },
                    headers=second_owner_headers,
                )
            ).status_code == 404
            assert (
                await async_client.post(
                    "/api/v1/bills",
                    json={
                        "scope": "unit",
                        "property_id": foreign_prop["id"],
                        "unit_id": u1["id"],
                        "type": "water",
                        "period_start": "2026-04-01",
                        "period_end": "2026-04-30",
                        "amount_paise": 50_000,
                    },
                    headers=second_owner_headers,
                )
            ).status_code == 404

            # Second owner's list does not include first owner's bills
            second_list = await async_client.get(
                "/api/v1/bills", headers=second_owner_headers
            )
            assert second_list.status_code == 200
            assert second_list.json()["items"] == []

            # Verify Bill sum invariant in MongoDB directly
            for bill_doc in await Bill.find(Bill.owner_id == owner.id).to_list():
                assert (
                    sum(s.amount_paise for s in bill_doc.shares)
                    + bill_doc.owner_absorbed_paise
                    == bill_doc.amount_paise
                )
    finally:
        await _cleanup_minio_prefix("owners/")
        reset_storage_backend()
