"""Integration tests for P9-BE-04 owner data export & P9-BE-03 security hardening."""

from __future__ import annotations

import base64
import csv
import io
import json
import zipfile
from typing import Any

import pytest
from app.core.config import Settings
from app.modules.audit.models import AuditLog
from app.modules.users.models import User
from httpx import AsyncClient
from tests import factories

_COLLECTIONS = (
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


@pytest.mark.asyncio
async def test_export_requires_authentication(async_client: AsyncClient) -> None:
    res = await async_client.get("/api/v1/me/export")
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "unauthorized"


@pytest.mark.asyncio
async def test_owner_export_zip_structure_isolation_and_audit(
    async_client: AsyncClient,
    owner: User,
    second_owner: User,
    auth_headers: dict[str, str],
    second_owner_headers: dict[str, str],
    freeze_date: Any,
) -> None:
    assert owner.id is not None
    assert second_owner.id is not None

    with freeze_date("2026-06-15"):
        # Seed full dataset for Owner A
        prop_a = await factories.create_property(
            owner.id,
            name="Asha Residency",
            client=async_client,
            headers=auth_headers,
        )
        unit_a = await factories.create_unit(
            owner.id,
            prop_a["id"],
            name="101-A",
            listed_rent_paise=1_500_000,
            client=async_client,
            headers=auth_headers,
        )
        tenant_a = await factories.create_tenant(
            owner.id,
            full_name="Aarav Tenant",
            phone="+919811111111",
            id_proof_type="aadhaar",
            id_number="987654321098",
            client=async_client,
            headers=auth_headers,
        )
        tenancy_a = await factories.create_tenancy(
            owner.id,
            unit_a["id"],
            tenant_a["id"],
            start_date="2026-05-01",
            agreed_rent_paise=1_500_000,
            deposit_amount_paise=3_000_000,
            deposit_received_on="2026-05-01",
            client=async_client,
            headers=auth_headers,
        )
        await factories.create_charge(
            owner.id,
            tenancy_a["id"],
            label="Late fee",
            charge_type="late_fee",
            amount_paise=50_000,
            due_date="2026-05-10",
            client=async_client,
            headers=auth_headers,
        )
        await factories.create_payment(
            owner.id,
            tenancy_a["id"],
            amount_paise=1_550_000,
            paid_on="2026-05-11",
            reference="UPI-OWNER-A",
            client=async_client,
            headers=auth_headers,
        )
        await factories.create_bill(
            owner.id,
            prop_a["id"],
            scope="unit",
            unit_id=unit_a["id"],
            utility_type="electricity",
            period_start="2026-05-01",
            period_end="2026-05-31",
            amount_paise=120_000,
            bill_number="EB-A-01",
            client=async_client,
            headers=auth_headers,
        )
        doc_a = await factories.create_document(
            owner.id,
            "tenant",
            tenant_a["id"],
            category="aadhaar",
            file_name="aadhaar-a.pdf",
            storage_key=f"owners/{owner.id}/tenant/{tenant_a['id']}/secretkeya.pdf",
        )

        # Seed isolated dataset for Owner B (must NEVER appear in Owner A export)
        prop_b = await factories.create_property(
            second_owner.id,
            name="Bimal Towers SECRET",
            client=async_client,
            headers=second_owner_headers,
        )
        unit_b = await factories.create_unit(
            second_owner.id,
            prop_b["id"],
            name="999-B",
            listed_rent_paise=2_500_000,
            client=async_client,
            headers=second_owner_headers,
        )
        tenant_b = await factories.create_tenant(
            second_owner.id,
            full_name="Bhavna SecretTenant",
            phone="+919822222222",
            id_proof_type="pan",
            id_number="ABCDE1234F",
            client=async_client,
            headers=second_owner_headers,
        )
        tenancy_b = await factories.create_tenancy(
            second_owner.id,
            unit_b["id"],
            tenant_b["id"],
            start_date="2026-05-01",
            agreed_rent_paise=2_500_000,
            client=async_client,
            headers=second_owner_headers,
        )
        await factories.create_payment(
            second_owner.id,
            tenancy_b["id"],
            amount_paise=2_500_000,
            paid_on="2026-05-05",
            reference="UPI-OWNER-B-SECRET",
            client=async_client,
            headers=second_owner_headers,
        )
        await factories.create_document(
            second_owner.id,
            "tenant",
            tenant_b["id"],
            category="pan",
            file_name="pan-b.pdf",
            storage_key=(
                f"owners/{second_owner.id}/tenant/{tenant_b['id']}/secretkeyb.pdf"
            ),
        )

        # Call export endpoint as Owner A
        resp = await async_client.get("/api/v1/me/export", headers=auth_headers)
        assert resp.status_code == 200
        assert resp.headers["content-type"] == "application/zip"
        assert (
            resp.headers["content-disposition"]
            == 'attachment; filename="house-export-2026-06-15.zip"'
        )
        assert resp.headers.get("cache-control") == "no-store"

    with zipfile.ZipFile(io.BytesIO(resp.content), "r") as zf:
        names = set(zf.namelist())
        assert "manifest.json" in names
        assert "json/owner_profile.json" in names
        for col in _COLLECTIONS:
            assert f"json/{col}.json" in names
            assert f"csv/{col}.csv" in names

        manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
        assert manifest["owner_id"] == str(owner.id)
        assert manifest["business_date"] == "2026-06-15"
        assert manifest["format_version"] == 1

        profile = json.loads(zf.read("json/owner_profile.json").decode("utf-8"))
        assert profile["id"] == str(owner.id)
        assert profile["email"] == owner.email
        assert "password_hash" not in profile

        # Verify every JSON and CSV parses cleanly and matches manifest counts
        for col in _COLLECTIONS:
            json_rows = json.loads(zf.read(f"json/{col}.json").decode("utf-8"))
            assert isinstance(json_rows, list)
            assert len(json_rows) == manifest["counts"][col]

            csv_text = zf.read(f"csv/{col}.csv").decode("utf-8")
            csv_rows = list(csv.DictReader(io.StringIO(csv_text)))
            assert len(csv_rows) == manifest["counts"][col]

            for row in json_rows:
                assert row["owner_id"] == str(owner.id)

        # Verify tenant id_number is decrypted cleanly and ciphertext field omitted
        tenants_json = json.loads(zf.read("json/tenants.json").decode("utf-8"))
        assert len(tenants_json) == 1
        assert tenants_json[0]["full_name"] == "Aarav Tenant"
        assert tenants_json[0]["id_number"] == "987654321098"
        assert "id_number_encrypted" not in tenants_json[0]

        # Verify documents metadata present without storage_key
        docs_json = json.loads(zf.read("json/documents.json").decode("utf-8"))
        assert len(docs_json) == 1
        assert docs_json[0]["id"] == str(doc_a.id)
        assert docs_json[0]["file_name"] == "aadhaar-a.pdf"
        assert "storage_key" not in docs_json[0]

        # Verify no secrets or second-owner data leak anywhere in any archive entry
        forbidden_substrings = [
            "password_hash",
            "id_number_encrypted",
            "storage_key",
            "secretkeya",
            "secretkeyb",
            str(second_owner.id),
            prop_b["id"],
            "Bimal Towers SECRET",
            "Bhavna SecretTenant",
            "ABCDE1234F",
            "UPI-OWNER-B-SECRET",
        ]
        for entry_name in names:
            raw_text = zf.read(entry_name).decode("utf-8")
            for forbidden in forbidden_substrings:
                assert forbidden not in raw_text, (
                    f"Forbidden substring {forbidden!r} found in {entry_name}"
                )

    # Verify audit log entry was recorded for the export
    export_audits = await AuditLog.find(
        AuditLog.owner_id == owner.id,
        AuditLog.entity_type == "user",
        AuditLog.entity_id == str(owner.id),
        AuditLog.action == "create",
    ).to_list()
    assert len(export_audits) == 1
    assert export_audits[0].after is not None
    assert export_audits[0].after["export"] == "zip"
    assert export_audits[0].after["counts"] == manifest["counts"]


@pytest.mark.asyncio
async def test_owner_export_empty_account(async_client: AsyncClient) -> None:
    empty_owner, empty_headers = await factories.create_authenticated_owner(
        name="Empty Owner"
    )
    assert empty_owner.id is not None

    resp = await async_client.get("/api/v1/me/export", headers=empty_headers)
    assert resp.status_code == 200
    with zipfile.ZipFile(io.BytesIO(resp.content), "r") as zf:
        manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
        for col in _COLLECTIONS:
            assert manifest["counts"][col] == 0
            assert json.loads(zf.read(f"json/{col}.json").decode("utf-8")) == []
            csv_text = zf.read(f"csv/{col}.csv").decode("utf-8")
            lines = [ln for ln in csv_text.splitlines() if ln.strip()]
            assert len(lines) == 1  # header row only


@pytest.mark.asyncio
async def test_security_hardening_cursor_injection_and_input_limits(
    async_client: AsyncClient,
    auth_headers: dict[str, str],
) -> None:
    # Crafted MongoDB operator dict inside base64 pagination cursor must be rejected
    crafted_payload = json.dumps([{"$gt": ""}, {"$gt": ""}]).encode("utf-8")
    crafted_cursor = (
        base64.urlsafe_b64encode(crafted_payload).decode("ascii").rstrip("=")
    )

    for path in (
        f"/api/v1/properties?cursor={crafted_cursor}",
        f"/api/v1/units?cursor={crafted_cursor}",
        f"/api/v1/tenants?cursor={crafted_cursor}",
        f"/api/v1/audit-logs?cursor={crafted_cursor}",
        f"/api/v1/charges?cursor={crafted_cursor}",
        f"/api/v1/payments?cursor={crafted_cursor}",
        f"/api/v1/bills?cursor={crafted_cursor}",
    ):
        res = await async_client.get(path, headers=auth_headers)
        assert res.status_code == 422, f"Expected 422 on {path}, got {res.status_code}"
        assert res.json()["error"]["code"] == "validation_error"

    # Oversized query string rejected with 422
    long_q = "a" * 250
    res_q = await async_client.get(
        f"/api/v1/properties?q={long_q}",
        headers=auth_headers,
    )
    assert res_q.status_code == 422
    assert res_q.json()["error"]["code"] == "validation_error"

    # Oversized Idempotency-Key header rejected with 422
    res_idem = await async_client.post(
        "/api/v1/payments",
        headers={**auth_headers, "Idempotency-Key": "k" * 300},
        json={
            "tenancy_id": "507f1f77bcf86cd799439011",
            "amount_paise": 1000,
            "paid_on": "2026-05-01",
            "mode": "upi",
        },
    )
    assert res_idem.status_code == 422
    assert res_idem.json()["error"]["code"] == "validation_error"

    # Prod wildcard CORS with credentials rejected
    with pytest.raises(ValueError, match="CORS_ORIGINS"):
        Settings(
            APP_ENV="prod",
            JWT_SECRET="prod-very-strong-jwt-secret-at-least-32-bytes!",
            ID_ENCRYPTION_KEY="BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=",
            INTERNAL_JOB_SECRET="strong-prod-job-secret-1234",
            CORS_ORIGINS="*",
        )
