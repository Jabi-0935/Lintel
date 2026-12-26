"""Full owner API lifecycle E2E test against real MongoDB RS, MinIO, and Mailpit."""

from __future__ import annotations

import asyncio
import csv
import io
import json
import os
import re
import zipfile
from typing import Any

import boto3
import httpx
import pytest
from app.core.config import get_settings
from app.core.db import get_database
from app.core.health import register_storage_health_check
from app.core.storage import (
    S3StorageBackend,
    get_storage_backend,
    reset_storage_backend,
    storage_health_check,
)
from app.modules.audit.models import AuditLog
from beanie import PydanticObjectId
from httpx import AsyncClient

from tests.conftest import MailpitClient

_EXPORT_COLLECTIONS = (
    "properties",
    "units",
    "tenants",
    "tenancies",
    "charges",
    "payments",
    "allocations",
    "bills",
    "documents",
    "audit_logs",
)


def _ensure_minio_env_and_bucket() -> None:
    os.environ.setdefault("S3_ENDPOINT", "http://localhost:9000")
    os.environ.setdefault("S3_BUCKET", "house-docs")
    os.environ.setdefault("S3_ACCESS_KEY", "minioadmin")
    os.environ.setdefault("S3_SECRET_KEY", "minioadmin123")
    os.environ.setdefault("S3_REGION", "auto")
    get_settings.cache_clear()
    reset_storage_backend()

    settings = get_settings()
    client = boto3.client(
        "s3",
        endpoint_url=settings.s3_endpoint,
        aws_access_key_id=settings.s3_access_key,
        aws_secret_access_key=settings.s3_secret_key,
        region_name=settings.s3_region,
    )
    buckets = [b["Name"] for b in client.list_buckets().get("Buckets", [])]
    if settings.s3_bucket not in buckets:
        client.create_bucket(Bucket=settings.s3_bucket)


async def _cleanup_minio_owner_prefix(owner_id: str) -> None:
    storage = get_storage_backend()
    if isinstance(storage, S3StorageBackend):
        for obj in await storage.list_objects(f"owners/{owner_id}/"):
            await storage.delete_object(obj.key)


@pytest.mark.asyncio
async def test_full_owner_api_lifecycle_e2e(
    async_client: AsyncClient,
    freeze_date: Any,
    mailpit_client: MailpitClient,
) -> None:
    """Exercise complete v1 owner lifecycle end-to-end against Mongo RS + MinIO + Mailpit."""
    _ensure_minio_env_and_bucket()
    register_storage_health_check(storage_health_check)
    await mailpit_client.clear()

    owner_id: str | None = None
    try:
        # 0. Deep health check verifies both MongoDB RS and MinIO storage
        health = await async_client.get("/api/v1/health")
        assert health.status_code == 200, health.text
        assert health.json() == {
            "status": "ok",
            "db": "ok",
            "storage": "ok",
            "env": "test",
        }

        # 1. Register owner + verify /me
        owner_email = "lifecycle.owner@example.com"
        initial_password = "LifecycleOwner#2026!"
        reg = await async_client.post(
            "/api/v1/auth/register",
            json={
                "email": owner_email,
                "password": initial_password,
                "name": "Meera Owner",
                "phone": "+919876500001",
            },
        )
        assert reg.status_code == 201, reg.text
        reg_body = reg.json()
        owner_id = reg_body["user"]["id"]
        access_token = reg_body["access_token"]
        refresh_token = reg_body["refresh_token"]
        assert refresh_token
        headers = {"Authorization": f"Bearer {access_token}"}

        me_res = await async_client.get("/api/v1/me", headers=headers)
        assert me_res.status_code == 200
        assert me_res.json()["email"] == owner_email

        # 2. Create Property + Bulk Units (101, 102, 103)
        prop_res = await async_client.post(
            "/api/v1/properties",
            headers=headers,
            json={
                "name": "Cauvery Residency",
                "type": "apartment_building",
                "address_line": "101 5th Cross, Malleswaram",
                "city": "Bengaluru",
                "state": "Karnataka",
                "pincode": "560003",
                "utility_connections": [
                    {
                        "type": "water",
                        "consumer_number": "BWSSB-901",
                        "provider": "BWSSB",
                    }
                ],
            },
        )
        assert prop_res.status_code == 201, prop_res.text
        prop_id = prop_res.json()["id"]

        bulk_res = await async_client.post(
            f"/api/v1/properties/{prop_id}/units/bulk",
            headers=headers,
            json={
                "names": ["101", "102", "103"],
                "floor": "1",
                "bhk": "2BHK",
                "area_sqft": 1100.0,
                "listed_rent_paise": 2_000_000,
            },
        )
        assert bulk_res.status_code == 201, bulk_res.text
        units = {u["name"]: u for u in bulk_res.json()["items"]}
        assert set(units.keys()) == {"101", "102", "103"}
        assert all(u["occupancy"] == "vacant" for u in units.values())

        # 3. Create Tenants with AES-GCM encrypted id_number
        t1_aadhaar = "412398765401"
        t1_res = await async_client.post(
            "/api/v1/tenants",
            headers=headers,
            json={
                "full_name": "Kiran Rao",
                "phone": "+919845011111",
                "email": "kiran.rao@example.com",
                "occupation": "Engineer",
                "id_proof_type": "aadhaar",
                "id_number": t1_aadhaar,
            },
        )
        assert t1_res.status_code == 201, t1_res.text
        tenant1 = t1_res.json()
        assert tenant1["id_number"] == t1_aadhaar

        # Raw Mongo document must store ciphertext, never plaintext id_number
        raw_tenant1 = await get_database()["tenants"].find_one(
            {"_id": PydanticObjectId(tenant1["id"])}
        )
        assert raw_tenant1 is not None
        assert raw_tenant1["id_number_encrypted"].startswith("enc:v1:")
        assert t1_aadhaar not in str(raw_tenant1)

        # List endpoint masks id_number; detail endpoint decrypts for owner
        tenants_list = await async_client.get("/api/v1/tenants", headers=headers)
        assert tenants_list.status_code == 200
        assert tenants_list.json()["items"][0]["id_number"] == "••••••••5401"
        tenant1_detail = await async_client.get(
            f"/api/v1/tenants/{tenant1['id']}", headers=headers
        )
        assert tenant1_detail.status_code == 200
        assert tenant1_detail.json()["id_number"] == t1_aadhaar

        t2_res = await async_client.post(
            "/api/v1/tenants",
            headers=headers,
            json={
                "full_name": "Divya Iyer",
                "phone": "+919845022222",
                "id_proof_type": "pan",
                "id_number": "ABCDE1234F",
            },
        )
        assert t2_res.status_code == 201, t2_res.text
        tenant2 = t2_res.json()

        # 4. Tenancy preview + creation (frozen on 2026-01-15)
        with freeze_date("2026-01-15"):
            prev_res = await async_client.post(
                "/api/v1/tenancies/preview",
                headers=headers,
                json={
                    "start_date": "2026-01-15",
                    "billing_day": 1,
                    "first_period_mode": "prorated",
                    "rent_paise": 2_000_000,
                },
            )
            assert prev_res.status_code == 200, prev_res.text
            prev_body = prev_res.json()
            assert prev_body["first_period"]["is_stub"] is True
            assert prev_body["first_period"]["days"] == 17
            assert prev_body["first_charge_paise"] < 2_000_000
            assert len(prev_body["next_periods"]) == 3

            ten1_res = await async_client.post(
                "/api/v1/tenancies",
                headers=headers,
                json={
                    "unit_id": units["101"]["id"],
                    "tenant_id": tenant1["id"],
                    "start_date": "2026-01-01",
                    "agreed_rent_paise": 2_000_000,
                    "billing_day": 1,
                    "grace_days": 3,
                    "first_period_mode": "full",
                    "deposit_amount_paise": 4_000_000,
                },
            )
            assert ten1_res.status_code == 201, ten1_res.text
            ten1 = ten1_res.json()
            assert ten1["status"] == "active"

            ten2_res = await async_client.post(
                "/api/v1/tenancies",
                headers=headers,
                json={
                    "unit_id": units["102"]["id"],
                    "tenant_id": tenant2["id"],
                    "start_date": "2026-01-01",
                    "agreed_rent_paise": 1_500_000,
                    "billing_day": 1,
                    "grace_days": 3,
                    "first_period_mode": "full",
                    "deposit_amount_paise": 3_000_000,
                },
            )
            assert ten2_res.status_code == 201, ten2_res.text
            ten2 = ten2_res.json()

        # 5. Advance clock to 2026-02-15 -> internal job & idempotent rent generation
        with freeze_date("2026-02-15"):
            job_secret = get_settings().internal_job_secret
            job_res = await async_client.post(
                "/api/v1/internal/jobs/generate-rent",
                headers={"X-Job-Secret": job_secret},
            )
            assert job_res.status_code == 200, job_res.text

            # Second owner-triggered generate-rent is idempotent (0 new charges)
            gen_res = await async_client.post(
                f"/api/v1/tenancies/{ten1['id']}/generate-rent",
                headers=headers,
            )
            assert gen_res.status_code == 200
            assert gen_res.json()["charges_created"] == 0

            bal1 = await async_client.get(
                f"/api/v1/tenancies/{ten1['id']}/balance", headers=headers
            )
            assert bal1.status_code == 200
            assert bal1.json()["charged"] == 4_000_000
            assert bal1.json()["outstanding"] == 4_000_000

            # 6. Partial payment + idempotency replay + overpayment creating credit
            p1_payload = {
                "tenancy_id": ten1["id"],
                "amount_paise": 1_500_000,
                "paid_on": "2026-01-05",
                "mode": "upi",
                "reference": "UPI-E2E-1",
            }
            p1_res = await async_client.post(
                "/api/v1/payments",
                headers={**headers, "Idempotency-Key": "e2e-pay-partial"},
                json=p1_payload,
            )
            assert p1_res.status_code == 201, p1_res.text
            p1_replay = await async_client.post(
                "/api/v1/payments",
                headers={**headers, "Idempotency-Key": "e2e-pay-partial"},
                json=p1_payload,
            )
            assert p1_replay.status_code == 201
            assert p1_replay.json()["id"] == p1_res.json()["id"]

            # Overpay 3,000,000 -> clears remaining 2,500,000 + creates 500,000 credit
            p2_res = await async_client.post(
                "/api/v1/payments",
                headers=headers,
                json={
                    "tenancy_id": ten1["id"],
                    "amount_paise": 3_000_000,
                    "paid_on": "2026-02-05",
                    "mode": "bank_transfer",
                    "reference": "NEFT-E2E-2",
                },
            )
            assert p2_res.status_code == 201, p2_res.text
            assert p2_res.json()["unallocated_paise"] == 500_000

            bal_after_overpay = await async_client.get(
                f"/api/v1/tenancies/{ten1['id']}/balance", headers=headers
            )
            assert bal_after_overpay.json()["outstanding"] == 0
            assert bal_after_overpay.json()["credit"] == 500_000

            # 7. Manual charge auto-consumes available credit FIFO
            man_ch = await async_client.post(
                "/api/v1/charges",
                headers=headers,
                json={
                    "tenancy_id": ten1["id"],
                    "type": "other",
                    "label": "Gate key replacement",
                    "amount_paise": 200_000,
                    "due_date": "2026-02-10",
                },
            )
            assert man_ch.status_code == 201, man_ch.text
            assert man_ch.json()["status"] == "paid"
            assert man_ch.json()["allocated_paise"] == 200_000

            # 8. Unit bill (Unit 102) + Property equal-split bill (odd paise remainder)
            unit_bill_res = await async_client.post(
                "/api/v1/bills",
                headers=headers,
                json={
                    "scope": "unit",
                    "property_id": prop_id,
                    "unit_id": units["102"]["id"],
                    "type": "electricity",
                    "period_start": "2026-01-01",
                    "period_end": "2026-01-31",
                    "amount_paise": 120_000,
                    "units_consumed": 140.5,
                    "bill_number": "BESCOM-E2E-102",
                    "charge_tenant": True,
                },
            )
            assert unit_bill_res.status_code == 201, unit_bill_res.text
            assert len(unit_bill_res.json()["shares"]) == 1
            assert unit_bill_res.json()["owner_absorbed_paise"] == 0

            split_preview = await async_client.post(
                "/api/v1/bills/preview-split",
                headers=headers,
                json={
                    "property_id": prop_id,
                    "type": "water",
                    "period_start": "2026-01-01",
                    "period_end": "2026-01-31",
                    "amount_paise": 200_001,
                    "split_mode": "equal",
                },
            )
            assert split_preview.status_code == 200, split_preview.text
            preview_shares = split_preview.json()["shares"]
            assert [s["unit_name"] for s in preview_shares] == ["101", "102"]
            assert [s["amount_paise"] for s in preview_shares] == [100_001, 100_000]
            assert split_preview.json()["owner_absorbed_paise"] == 0

            prop_bill_res = await async_client.post(
                "/api/v1/bills",
                headers=headers,
                json={
                    "scope": "property",
                    "property_id": prop_id,
                    "type": "water",
                    "period_start": "2026-01-01",
                    "period_end": "2026-01-31",
                    "amount_paise": 200_001,
                    "split_mode": "equal",
                    "bill_number": "BWSSB-E2E-JAN",
                },
            )
            assert prop_bill_res.status_code == 201, prop_bill_res.text
            assert (
                sum(s["amount_paise"] for s in prop_bill_res.json()["shares"])
                == 200_001
            )

            # Tenancy 1 credit should now be 500,000 - 200,000 - 100,001 = 199,999
            bal_after_bills = await async_client.get(
                f"/api/v1/tenancies/{ten1['id']}/balance", headers=headers
            )
            assert bal_after_bills.json()["credit"] == 199_999
            assert bal_after_bills.json()["outstanding"] == 0

            # 9. Document upload to real MinIO + KYC checklist + signed download
            png_bytes = b"\x89PNG\r\n\x1a\n" + b"E2E-AADHAAR-DATA" * 8
            up_url_res = await async_client.post(
                "/api/v1/documents/upload-url",
                headers=headers,
                json={
                    "ref": {"kind": "tenant", "id": tenant1["id"]},
                    "category": "aadhaar",
                    "file_name": "kiran-aadhaar.png",
                    "content_type": "image/png",
                    "size_bytes": len(png_bytes),
                },
            )
            assert up_url_res.status_code == 200, up_url_res.text
            up_data = up_url_res.json()
            storage_key = up_data["storage_key"]

            settings = get_settings()
            async with httpx.AsyncClient(timeout=10.0) as s3_http:
                put_resp = await s3_http.put(
                    up_data["upload_url"],
                    content=png_bytes,
                    headers=up_data["headers"],
                )
                assert put_resp.status_code in (200, 204), put_resp.text

                # Anonymous direct MinIO GET must be denied (403)
                anon_get = await s3_http.get(
                    f"{settings.s3_endpoint}/{settings.s3_bucket}/{storage_key}"
                )
                assert anon_get.status_code == 403

            conf_res = await async_client.post(
                "/api/v1/documents",
                headers=headers,
                json={
                    "storage_key": storage_key,
                    "ref": {"kind": "tenant", "id": tenant1["id"]},
                    "category": "aadhaar",
                    "file_name": "kiran-aadhaar.png",
                    "content_type": "image/png",
                    "size_bytes": len(png_bytes),
                },
            )
            assert conf_res.status_code == 201, conf_res.text
            doc_id = conf_res.json()["id"]
            assert "storage_key" not in conf_res.json()

            docs_list = await async_client.get(
                f"/api/v1/documents?ref_kind=tenant&ref_id={tenant1['id']}",
                headers=headers,
            )
            assert docs_list.status_code == 200
            assert len(docs_list.json()["items"]) == 1
            assert "storage_key" not in docs_list.json()["items"][0]

            chk_res = await async_client.get(
                f"/api/v1/tenants/{tenant1['id']}/document-checklist",
                headers=headers,
            )
            assert chk_res.status_code == 200
            assert "aadhaar" not in chk_res.json()["missing_categories"]

            dl_res = await async_client.get(
                f"/api/v1/documents/{doc_id}/download-url",
                headers=headers,
            )
            assert dl_res.status_code == 200
            assert dl_res.json()["expires_in"] == 300
            async with httpx.AsyncClient(timeout=10.0) as s3_http:
                dl_bytes = await s3_http.get(dl_res.json()["download_url"])
                assert dl_bytes.status_code == 200
                assert dl_bytes.content == png_bytes

            # 10. Deposit receipt on both tenancies + Move-out settlement on Tenancy 1
            dep1 = await async_client.put(
                f"/api/v1/tenancies/{ten1['id']}/deposit",
                headers=headers,
                json={
                    "amount_paise": 4_000_000,
                    "received_on": "2026-01-01",
                    "mode": "bank_transfer",
                },
            )
            assert dep1.status_code == 200
            assert dep1.json()["status"] == "received"

            dep2 = await async_client.put(
                f"/api/v1/tenancies/{ten2['id']}/deposit",
                headers=headers,
                json={
                    "amount_paise": 3_000_000,
                    "received_on": "2026-01-01",
                    "mode": "upi",
                },
            )
            assert dep2.status_code == 200

            settle_prev = await async_client.post(
                f"/api/v1/tenancies/{ten1['id']}/settlement/preview",
                headers=headers,
                json={
                    "end_date": "2026-02-15",
                    "last_period_mode": "prorated",
                    "deductions": [{"reason": "Wall repaint", "amount_paise": 250_000}],
                    "apply_dues_from_deposit": True,
                },
            )
            assert settle_prev.status_code == 200, settle_prev.text
            sp = settle_prev.json()
            assert sp["last_period_adjustment"]["adjusted_amount_paise"] < 2_000_000
            assert sp["suggested_refund_paise"] == 4_000_000 - 250_000

            settle_res = await async_client.post(
                f"/api/v1/tenancies/{ten1['id']}/settlement",
                headers={**headers, "Idempotency-Key": "e2e-settle-1"},
                json={
                    "end_date": "2026-02-15",
                    "last_period_mode": "prorated",
                    "deductions": [{"reason": "Wall repaint", "amount_paise": 250_000}],
                    "apply_dues_from_deposit": True,
                    "refunded_on": "2026-02-15",
                    "mode": "bank_transfer",
                    "notes": "Settled smoothly",
                },
            )
            assert settle_res.status_code == 200, settle_res.text
            assert settle_res.json()["status"] == "ended"
            assert settle_res.json()["refund_paise"] == 3_750_000

            # Idempotent settlement replay
            settle_replay = await async_client.post(
                f"/api/v1/tenancies/{ten1['id']}/settlement",
                headers={**headers, "Idempotency-Key": "e2e-settle-1"},
                json={
                    "end_date": "2026-02-15",
                    "last_period_mode": "prorated",
                    "deductions": [{"reason": "Wall repaint", "amount_paise": 250_000}],
                    "apply_dues_from_deposit": True,
                    "refunded_on": "2026-02-15",
                    "mode": "bank_transfer",
                    "notes": "Settled smoothly",
                },
            )
            assert settle_replay.status_code == 200
            assert settle_replay.json() == settle_res.json()

            get_settle = await async_client.get(
                f"/api/v1/tenancies/{ten1['id']}/settlement",
                headers=headers,
            )
            assert get_settle.status_code == 200
            assert get_settle.json()["refund_paise"] == 3_750_000

            # 11. Dashboard verification
            dash_sum = await async_client.get(
                "/api/v1/dashboard/summary", headers=headers
            )
            assert dash_sum.status_code == 200, dash_sum.text
            summary = dash_sum.json()
            assert summary["occupancy"] == {
                "total": 3,
                "occupied": 1,
                "vacant": 2,
                "maintenance": 0,
            }
            assert summary["deposits_held_paise"] == 3_000_000

            who_owes = await async_client.get(
                "/api/v1/dashboard/who-owes", headers=headers
            )
            assert who_owes.status_code == 200
            assert len(who_owes.json()["items"]) == 1
            assert who_owes.json()["items"][0]["tenancy_id"] == ten2["id"]
            assert who_owes.json()["items"][0]["outstanding_paise"] == 3_220_000

            vacant = await async_client.get(
                "/api/v1/dashboard/vacant-units", headers=headers
            )
            assert vacant.status_code == 200
            vac_names = {item["unit_name"]: item for item in vacant.json()["items"]}
            assert set(vac_names.keys()) == {"101", "103"}
            assert vac_names["101"]["vacant_since"] == "2026-02-15"
            assert vac_names["103"]["vacant_since"] is None

            # 12. Owner data export (/me/export) ZIP
            export_res = await async_client.get("/api/v1/me/export", headers=headers)
            assert export_res.status_code == 200
            assert export_res.headers["content-type"] == "application/zip"
            with zipfile.ZipFile(io.BytesIO(export_res.content), "r") as zf:
                names = set(zf.namelist())
                assert "manifest.json" in names
                for col in _EXPORT_COLLECTIONS:
                    assert f"json/{col}.json" in names
                    assert f"csv/{col}.csv" in names
                    json_rows = json.loads(zf.read(f"json/{col}.json").decode("utf-8"))
                    csv_rows = list(
                        csv.DictReader(
                            io.StringIO(zf.read(f"csv/{col}.csv").decode("utf-8"))
                        )
                    )
                    assert len(json_rows) == len(csv_rows)
                tenants_export = json.loads(
                    zf.read("json/tenants.json").decode("utf-8")
                )
                by_name = {t["full_name"]: t for t in tenants_export}
                assert by_name["Kiran Rao"]["id_number"] == t1_aadhaar
                for entry in names:
                    raw = zf.read(entry).decode("utf-8")
                    assert "password_hash" not in raw
                    assert "storage_key" not in raw

            export_audits = await AuditLog.find(
                AuditLog.owner_id == PydanticObjectId(owner_id),
                AuditLog.entity_type == "user",
                AuditLog.entity_id == owner_id,
                AuditLog.action == "create",
            ).to_list()
            assert len(export_audits) == 1

        # 13. Forgot/reset password via real Mailpit
        forgot_res = await async_client.post(
            "/api/v1/auth/forgot-password",
            json={"email": owner_email},
        )
        assert forgot_res.status_code == 202

        messages: list[dict[str, Any]] = []
        for _ in range(20):
            messages = await mailpit_client.list_messages()
            if messages:
                break
            await asyncio.sleep(0.1)
        assert len(messages) == 1

        detail = await mailpit_client.get_message(messages[0]["ID"])
        body_text = str(detail.get("Text", "")) + str(detail.get("HTML", ""))
        match = re.search(r"token=([A-Za-z0-9_\-]+)", body_text)
        assert match is not None
        reset_token = match.group(1)

        new_password = "ResetOwner#2026New!"
        reset_res = await async_client.post(
            "/api/v1/auth/reset-password",
            json={"token": reset_token, "new_password": new_password},
        )
        assert reset_res.status_code == 200
        assert reset_res.json() == {"ok": True}

        # Existing refresh token must be revoked after password reset
        old_refresh_res = await async_client.post(
            "/api/v1/auth/refresh",
            json={"refresh_token": refresh_token},
        )
        assert old_refresh_res.status_code == 401

        # Old password fails; new password succeeds
        old_login = await async_client.post(
            "/api/v1/auth/login",
            json={"email": owner_email, "password": initial_password},
        )
        assert old_login.status_code == 401

        new_login = await async_client.post(
            "/api/v1/auth/login",
            json={"email": owner_email, "password": new_password},
        )
        assert new_login.status_code == 200
        assert new_login.json()["access_token"]
    finally:
        if owner_id is not None:
            await _cleanup_minio_owner_prefix(owner_id)
        register_storage_health_check(None)
        reset_storage_backend()
        await mailpit_client.clear()
