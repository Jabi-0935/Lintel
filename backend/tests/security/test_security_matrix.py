"""Comprehensive Phase 9 / OWASP security matrix tests."""

from __future__ import annotations

import base64
import io
import json
import logging
import os
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import boto3
import httpx
import jwt
import pytest
from app.core.config import get_settings
from app.core.logging import JsonFormatter
from app.core.security import rate_limiter
from app.core.storage import (
    S3StorageBackend,
    get_storage_backend,
    reset_storage_backend,
)
from app.modules.audit.models import AuditLog
from app.modules.documents.schemas import MAX_DOCUMENT_BYTES
from app.modules.users.models import User
from beanie import PydanticObjectId
from httpx import AsyncClient

from tests import factories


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


async def _cleanup_minio_prefix(prefix: str) -> None:
    storage = get_storage_backend()
    if isinstance(storage, S3StorageBackend):
        for obj in await storage.list_objects(prefix):
            await storage.delete_object(obj.key)


# ---------------------------------------------------------------------------
# 1. Cross-owner 404 authorization matrix & unauthenticated 401 checks
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_cross_owner_404_matrix_every_endpoint(
    async_client: AsyncClient,
    owner: User,
    second_owner: User,
    auth_headers: dict[str, str],
    second_owner_headers: dict[str, str],
    freeze_date: Any,
) -> None:
    """Every owner-scoped endpoint must return 404 on foreign IDs and never leak data."""
    assert owner.id is not None and second_owner.id is not None
    _ensure_minio_env_and_bucket()

    with freeze_date("2026-04-10"):
        # Owner A full resource graph
        prop_a = await factories.create_property(
            owner.id, name="Owner A Towers", client=async_client, headers=auth_headers
        )
        unused_prop_a = await factories.create_property(
            owner.id,
            name="Owner A Empty Plot",
            client=async_client,
            headers=auth_headers,
        )
        unit_a = await factories.create_unit(
            owner.id,
            prop_a["id"],
            name="A-101",
            client=async_client,
            headers=auth_headers,
        )
        unit_a2 = await factories.create_unit(
            owner.id,
            prop_a["id"],
            name="A-102",
            client=async_client,
            headers=auth_headers,
        )
        unused_unit_a = await factories.create_unit(
            owner.id,
            prop_a["id"],
            name="A-103",
            client=async_client,
            headers=auth_headers,
        )
        tenant_a = await factories.create_tenant(
            owner.id,
            full_name="Tenant A",
            id_proof_type="aadhaar",
            id_number="998877665544",
            client=async_client,
            headers=auth_headers,
        )
        tenant_a2 = await factories.create_tenant(
            owner.id,
            full_name="Tenant A2",
            client=async_client,
            headers=auth_headers,
        )
        unused_tenant_a = await factories.create_tenant(
            owner.id,
            full_name="Unused Tenant A",
            client=async_client,
            headers=auth_headers,
        )
        tenancy_a = await factories.create_tenancy(
            owner.id,
            unit_a["id"],
            tenant_a["id"],
            start_date="2026-03-01",
            agreed_rent_paise=1_500_000,
            deposit_amount_paise=3_000_000,
            deposit_received_on="2026-03-01",
            client=async_client,
            headers=auth_headers,
        )
        # Future rent revision on tenancy_a (index 1)
        rev_res = await async_client.post(
            f"/api/v1/tenancies/{tenancy_a['id']}/rent-revisions",
            headers=auth_headers,
            json={"effective_from": "2026-06-01", "amount_paise": 1_650_000},
        )
        assert rev_res.status_code == 200

        # Settled tenancy_a2 so GET /settlement also exists
        tenancy_a2 = await factories.create_tenancy(
            owner.id,
            unit_a2["id"],
            tenant_a2["id"],
            start_date="2026-03-01",
            agreed_rent_paise=1_000_000,
            deposit_amount_paise=2_000_000,
            deposit_received_on="2026-03-01",
            client=async_client,
            headers=auth_headers,
        )
        settle_res = await async_client.post(
            f"/api/v1/tenancies/{tenancy_a2['id']}/settlement",
            headers=auth_headers,
            json={
                "end_date": "2026-04-05",
                "last_period_mode": "prorated",
                "deductions": [],
                "apply_dues_from_deposit": True,
            },
        )
        assert settle_res.status_code == 200

        charge_a = await factories.create_charge(
            owner.id,
            tenancy_a["id"],
            label="Late fee",
            charge_type="late_fee",
            amount_paise=50_000,
            due_date="2026-03-10",
            client=async_client,
            headers=auth_headers,
        )
        payment_a = await factories.create_payment(
            owner.id,
            tenancy_a["id"],
            amount_paise=500_000,
            paid_on="2026-03-12",
            client=async_client,
            headers=auth_headers,
        )
        bill_a = await factories.create_bill(
            owner.id,
            prop_a["id"],
            scope="unit",
            unit_id=unit_a["id"],
            utility_type="electricity",
            period_start="2026-03-01",
            period_end="2026-03-31",
            amount_paise=90_000,
            client=async_client,
            headers=auth_headers,
        )
        doc_a = await factories.create_document(
            owner.id,
            "tenant",
            tenant_a["id"],
            category="aadhaar",
            file_name="secret.pdf",
            storage_key=(
                f"owners/{owner.id}/tenant/{tenant_a['id']}/{uuid.uuid4().hex}.pdf"
            ),
        )

        # Owner B own property/unit/tenant/tenancy for cross-reference payload checks
        prop_b = await factories.create_property(
            second_owner.id,
            name="Owner B Prop",
            client=async_client,
            headers=second_owner_headers,
        )
        unit_b = await factories.create_unit(
            second_owner.id,
            prop_b["id"],
            name="B-101",
            client=async_client,
            headers=second_owner_headers,
        )
        tenant_b = await factories.create_tenant(
            second_owner.id,
            full_name="Tenant B",
            client=async_client,
            headers=second_owner_headers,
        )
        tenancy_b = await factories.create_tenancy(
            second_owner.id,
            unit_b["id"],
            tenant_b["id"],
            start_date="2026-03-01",
            agreed_rent_paise=1_200_000,
            client=async_client,
            headers=second_owner_headers,
        )

        matrix: list[tuple[str, str, dict[str, Any] | None]] = [
            # Properties
            ("GET", f"/api/v1/properties/{prop_a['id']}", None),
            ("PATCH", f"/api/v1/properties/{prop_a['id']}", {"name": "Hijack"}),
            ("POST", f"/api/v1/properties/{prop_a['id']}/archive", None),
            ("POST", f"/api/v1/properties/{prop_a['id']}/unarchive", None),
            ("DELETE", f"/api/v1/properties/{unused_prop_a['id']}", None),
            ("GET", f"/api/v1/properties/{prop_a['id']}/units", None),
            (
                "POST",
                f"/api/v1/properties/{prop_a['id']}/units",
                {"name": "X", "listed_rent_paise": 100_000},
            ),
            (
                "POST",
                f"/api/v1/properties/{prop_a['id']}/units/bulk",
                {"names": ["X1", "X2"], "listed_rent_paise": 100_000},
            ),
            # Units
            ("GET", f"/api/v1/units/{unit_a['id']}", None),
            ("PATCH", f"/api/v1/units/{unit_a['id']}", {"name": "Hijack"}),
            ("POST", f"/api/v1/units/{unit_a['id']}/archive", None),
            ("POST", f"/api/v1/units/{unit_a['id']}/unarchive", None),
            ("DELETE", f"/api/v1/units/{unused_unit_a['id']}", None),
            ("GET", f"/api/v1/units/{unit_a['id']}/tenancies", None),
            # Tenants
            ("GET", f"/api/v1/tenants/{tenant_a['id']}", None),
            ("PATCH", f"/api/v1/tenants/{tenant_a['id']}", {"full_name": "Hijack"}),
            ("POST", f"/api/v1/tenants/{tenant_a['id']}/archive", None),
            ("POST", f"/api/v1/tenants/{tenant_a['id']}/unarchive", None),
            ("DELETE", f"/api/v1/tenants/{unused_tenant_a['id']}", None),
            ("GET", f"/api/v1/tenants/{tenant_a['id']}/tenancies", None),
            ("GET", f"/api/v1/tenants/{tenant_a['id']}/document-checklist", None),
            # Tenancies
            (
                "POST",
                "/api/v1/tenancies",
                {
                    "unit_id": unit_a["id"],
                    "tenant_id": tenant_b["id"],
                    "start_date": "2026-04-01",
                    "agreed_rent_paise": 1_000_000,
                    "billing_day": 1,
                },
            ),
            (
                "POST",
                "/api/v1/tenancies",
                {
                    "unit_id": unit_b["id"],
                    "tenant_id": tenant_a["id"],
                    "start_date": "2026-04-01",
                    "agreed_rent_paise": 1_000_000,
                    "billing_day": 1,
                },
            ),
            ("GET", f"/api/v1/tenancies/{tenancy_a['id']}", None),
            ("PATCH", f"/api/v1/tenancies/{tenancy_a['id']}", {"grace_days": 5}),
            (
                "POST",
                f"/api/v1/tenancies/{tenancy_a['id']}/rent-revisions",
                {"effective_from": "2026-07-01", "amount_paise": 2_000_000},
            ),
            ("DELETE", f"/api/v1/tenancies/{tenancy_a['id']}/rent-revisions/1", None),
            (
                "POST",
                f"/api/v1/tenancies/{tenancy_a['id']}/end",
                {"end_date": "2026-04-10", "last_period_mode": "full"},
            ),
            ("GET", f"/api/v1/tenancies/{tenancy_a['id']}/ledger", None),
            ("GET", f"/api/v1/tenancies/{tenancy_a['id']}/balance", None),
            ("POST", f"/api/v1/tenancies/{tenancy_a['id']}/generate-rent", None),
            # Charges
            (
                "POST",
                "/api/v1/charges",
                {
                    "tenancy_id": tenancy_a["id"],
                    "type": "other",
                    "label": "Hijack",
                    "amount_paise": 10_000,
                    "due_date": "2026-04-10",
                },
            ),
            ("GET", f"/api/v1/charges/{charge_a['id']}", None),
            ("PATCH", f"/api/v1/charges/{charge_a['id']}", {"label": "Hijack"}),
            ("POST", f"/api/v1/charges/{charge_a['id']}/cancel", {"reason": "Hijack"}),
            # Payments
            (
                "POST",
                "/api/v1/payments",
                {
                    "tenancy_id": tenancy_a["id"],
                    "amount_paise": 100_000,
                    "paid_on": "2026-04-10",
                    "mode": "upi",
                },
            ),
            (
                "POST",
                "/api/v1/payments",
                {
                    "tenancy_id": tenancy_b["id"],
                    "amount_paise": 100_000,
                    "paid_on": "2026-04-10",
                    "mode": "upi",
                    "proof_document_id": str(doc_a.id),
                },
            ),
            ("GET", f"/api/v1/payments/{payment_a['id']}", None),
            ("PATCH", f"/api/v1/payments/{payment_a['id']}", {"notes": "Hijack"}),
            (
                "POST",
                f"/api/v1/payments/{payment_a['id']}/cancel",
                {"reason": "Hijack"},
            ),
            # Bills
            (
                "POST",
                "/api/v1/bills/preview-split",
                {
                    "property_id": prop_a["id"],
                    "type": "water",
                    "period_start": "2026-03-01",
                    "period_end": "2026-03-31",
                    "amount_paise": 50_000,
                    "split_mode": "equal",
                },
            ),
            (
                "POST",
                "/api/v1/bills",
                {
                    "scope": "property",
                    "property_id": prop_a["id"],
                    "type": "water",
                    "period_start": "2026-03-01",
                    "period_end": "2026-03-31",
                    "amount_paise": 50_000,
                    "split_mode": "equal",
                },
            ),
            (
                "POST",
                "/api/v1/bills",
                {
                    "scope": "unit",
                    "property_id": prop_b["id"],
                    "unit_id": unit_a["id"],
                    "type": "electricity",
                    "period_start": "2026-03-01",
                    "period_end": "2026-03-31",
                    "amount_paise": 50_000,
                },
            ),
            (
                "POST",
                "/api/v1/bills",
                {
                    "scope": "unit",
                    "property_id": prop_b["id"],
                    "unit_id": unit_b["id"],
                    "type": "electricity",
                    "period_start": "2026-03-01",
                    "period_end": "2026-03-31",
                    "amount_paise": 50_000,
                    "bill_document_id": str(doc_a.id),
                },
            ),
            ("GET", f"/api/v1/bills/{bill_a['id']}", None),
            ("PATCH", f"/api/v1/bills/{bill_a['id']}", {"notes": "Hijack"}),
            ("POST", f"/api/v1/bills/{bill_a['id']}/cancel", {"reason": "Hijack"}),
            # Deposits & Settlement
            (
                "PUT",
                f"/api/v1/tenancies/{tenancy_a['id']}/deposit",
                {"amount_paise": 100_000},
            ),
            (
                "GET",
                f"/api/v1/tenancies/{tenancy_a['id']}/settlement/preview",
                None,
            ),
            (
                "POST",
                f"/api/v1/tenancies/{tenancy_a['id']}/settlement/preview",
                {
                    "end_date": "2026-04-10",
                    "last_period_mode": "prorated",
                    "deductions": [],
                },
            ),
            (
                "POST",
                f"/api/v1/tenancies/{tenancy_a['id']}/settlement",
                {
                    "end_date": "2026-04-10",
                    "last_period_mode": "prorated",
                    "deductions": [],
                },
            ),
            ("GET", f"/api/v1/tenancies/{tenancy_a2['id']}/settlement", None),
            # Documents
            (
                "POST",
                "/api/v1/documents/upload-url",
                {
                    "ref": {"kind": "tenant", "id": tenant_a["id"]},
                    "category": "aadhaar",
                    "file_name": "a.pdf",
                    "content_type": "application/pdf",
                    "size_bytes": 100,
                },
            ),
            (
                "POST",
                "/api/v1/documents",
                {
                    "storage_key": doc_a.storage_key,
                    "ref": {"kind": "tenant", "id": tenant_b["id"]},
                    "category": "aadhaar",
                    "file_name": "a.pdf",
                    "content_type": "application/pdf",
                    "size_bytes": 100,
                },
            ),
            ("GET", f"/api/v1/documents/{doc_a.id}/download-url", None),
            ("POST", f"/api/v1/documents/{doc_a.id}/archive", None),
            # Dashboard scoped by foreign property_id
            ("GET", f"/api/v1/dashboard/summary?property_id={prop_a['id']}", None),
            ("GET", f"/api/v1/dashboard/overdue?property_id={prop_a['id']}", None),
            ("GET", f"/api/v1/dashboard/who-owes?property_id={prop_a['id']}", None),
            (
                "GET",
                f"/api/v1/dashboard/recent-payments?property_id={prop_a['id']}",
                None,
            ),
            (
                "GET",
                f"/api/v1/dashboard/upcoming-dues?property_id={prop_a['id']}",
                None,
            ),
            ("GET", f"/api/v1/dashboard/vacant-units?property_id={prop_a['id']}", None),
        ]

        for method, path, body in matrix:
            resp = await async_client.request(
                method, path, json=body, headers=second_owner_headers
            )
            assert resp.status_code == 404, (
                f"Expected 404 for cross-owner {method} {path}, "
                f"got {resp.status_code}: {resp.text}"
            )
            assert resp.json()["error"]["code"] == "not_found"

            # Unauthenticated check on every route must return 401
            unauth = await async_client.request(method, path, json=body)
            assert unauth.status_code == 401, (
                f"Expected 401 for unauthenticated {method} {path}, "
                f"got {unauth.status_code}"
            )

        # Manual allocation against foreign charge_id is rejected (422)
        foreign_alloc = await async_client.post(
            "/api/v1/payments",
            headers=second_owner_headers,
            json={
                "tenancy_id": tenancy_b["id"],
                "amount_paise": 50_000,
                "paid_on": "2026-04-10",
                "mode": "upi",
                "allocations": [{"charge_id": charge_a["id"], "amount_paise": 50_000}],
            },
        )
        assert foreign_alloc.status_code == 422
        assert foreign_alloc.json()["error"]["code"] == "allocation_invalid"

        # List endpoints must never leak Owner A entities to Owner B
        for list_path in (
            "/api/v1/properties",
            "/api/v1/units",
            f"/api/v1/units?property_id={prop_a['id']}",
            "/api/v1/tenants",
            "/api/v1/tenancies",
            "/api/v1/charges",
            f"/api/v1/charges?tenancy_id={tenancy_a['id']}",
            "/api/v1/payments",
            f"/api/v1/payments?tenancy_id={tenancy_a['id']}",
            "/api/v1/bills",
            f"/api/v1/bills?property_id={prop_a['id']}",
            "/api/v1/documents",
            f"/api/v1/documents?ref_kind=tenant&ref_id={tenant_a['id']}",
            "/api/v1/audit-logs",
            f"/api/v1/audit-logs?entity_id={prop_a['id']}",
        ):
            r_list = await async_client.get(list_path, headers=second_owner_headers)
            assert r_list.status_code == 200, (list_path, r_list.text)
            items = r_list.json()["items"]
            for it in items:
                assert it.get("owner_id") != str(owner.id)
                assert it.get("id") not in {
                    prop_a["id"],
                    unit_a["id"],
                    tenant_a["id"],
                    tenancy_a["id"],
                    charge_a["id"],
                    payment_a["id"],
                    bill_a["id"],
                    str(doc_a.id),
                }


# ---------------------------------------------------------------------------
# 2. Mass-assignment rejection (extra="forbid")
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_mass_assignment_rejected_across_all_write_schemas(
    async_client: AsyncClient,
    owner: User,
    auth_headers: dict[str, str],
    freeze_date: Any,
) -> None:
    """Injecting internal/forbidden fields must yield 422 validation_error."""
    assert owner.id is not None
    with freeze_date("2026-04-10"):
        prop = await factories.create_property(
            owner.id, client=async_client, headers=auth_headers
        )
        unit = await factories.create_unit(
            owner.id, prop["id"], client=async_client, headers=auth_headers
        )
        tenant = await factories.create_tenant(
            owner.id, client=async_client, headers=auth_headers
        )
        tenancy = await factories.create_tenancy(
            owner.id,
            unit["id"],
            tenant["id"],
            start_date="2026-04-01",
            client=async_client,
            headers=auth_headers,
        )
        charge = await factories.create_charge(
            owner.id,
            tenancy["id"],
            due_date="2026-04-10",
            client=async_client,
            headers=auth_headers,
        )
        payment = await factories.create_payment(
            owner.id,
            tenancy["id"],
            paid_on="2026-04-10",
            client=async_client,
            headers=auth_headers,
        )
        bill = await factories.create_bill(
            owner.id,
            prop["id"],
            scope="property",
            split_mode="owner_pays",
            period_start="2026-04-01",
            period_end="2026-04-30",
            client=async_client,
            headers=auth_headers,
        )

        cases: list[tuple[str, str, dict[str, Any]]] = [
            (
                "POST",
                "/api/v1/auth/register",
                {
                    "email": "mass@example.com",
                    "password": "StrongPassword123!",
                    "name": "Mass",
                    "roles": ["admin", "superowner"],
                    "is_active": False,
                },
            ),
            (
                "PATCH",
                "/api/v1/me",
                {"name": "Owner", "roles": ["admin"], "is_active": False},
            ),
            (
                "POST",
                "/api/v1/properties",
                {
                    "name": "Mass Prop",
                    "type": "villa",
                    "address_line": "1 St",
                    "city": "BLR",
                    "state": "KA",
                    "pincode": "560001",
                    "owner_id": str(PydanticObjectId()),
                },
            ),
            (
                "PATCH",
                f"/api/v1/properties/{prop['id']}",
                {"name": "New", "archived_at": "2026-04-01T00:00:00Z"},
            ),
            (
                "POST",
                f"/api/v1/properties/{prop['id']}/units",
                {
                    "name": "U-Extra",
                    "listed_rent_paise": 1_000_000,
                    "owner_id": str(owner.id),
                },
            ),
            (
                "POST",
                f"/api/v1/properties/{prop['id']}/units/bulk",
                {
                    "names": ["U-B1"],
                    "listed_rent_paise": 1_000_000,
                    "archived_at": "2026-04-01T00:00:00Z",
                },
            ),
            (
                "POST",
                "/api/v1/tenants",
                {
                    "full_name": "T Extra",
                    "phone": "+919999988888",
                    "user_id": str(owner.id),
                },
            ),
            (
                "PATCH",
                f"/api/v1/tenants/{tenant['id']}",
                {"full_name": "T2", "owner_id": str(owner.id)},
            ),
            (
                "POST",
                "/api/v1/tenancies",
                {
                    "unit_id": unit["id"],
                    "tenant_id": tenant["id"],
                    "start_date": "2026-05-01",
                    "agreed_rent_paise": 1_000_000,
                    "billing_day": 1,
                    "status": "ended",
                },
            ),
            (
                "PATCH",
                f"/api/v1/tenancies/{tenancy['id']}",
                {"grace_days": 5, "status": "ended"},
            ),
            (
                "POST",
                f"/api/v1/tenancies/{tenancy['id']}/rent-revisions",
                {
                    "effective_from": "2026-05-01",
                    "amount_paise": 1_200_000,
                    "created_at": "2026-01-01T00:00:00Z",
                },
            ),
            (
                "POST",
                "/api/v1/charges",
                {
                    "tenancy_id": tenancy["id"],
                    "type": "other",
                    "label": "Extra",
                    "amount_paise": 10_000,
                    "due_date": "2026-04-10",
                    "source": "system",
                },
            ),
            (
                "PATCH",
                f"/api/v1/charges/{charge['id']}",
                {"label": "Edit", "is_edited": False},
            ),
            (
                "POST",
                "/api/v1/payments",
                {
                    "tenancy_id": tenancy["id"],
                    "amount_paise": 10_000,
                    "paid_on": "2026-04-10",
                    "mode": "upi",
                    "status": "pending_confirmation",
                },
            ),
            (
                "PATCH",
                f"/api/v1/payments/{payment['id']}",
                {"notes": "Edit", "cancelled_at": "2026-04-10T00:00:00Z"},
            ),
            (
                "POST",
                "/api/v1/bills",
                {
                    "scope": "property",
                    "property_id": prop["id"],
                    "type": "water",
                    "amount_paise": 50_000,
                    "split_mode": "owner_pays",
                    "owner_absorbed_paise": 0,
                },
            ),
            (
                "PATCH",
                f"/api/v1/bills/{bill['id']}",
                {"notes": "Edit", "owner_id": str(owner.id)},
            ),
            (
                "PUT",
                f"/api/v1/tenancies/{tenancy['id']}/deposit",
                {"amount_paise": 1_000_000, "status": "settled"},
            ),
            (
                "POST",
                f"/api/v1/tenancies/{tenancy['id']}/settlement",
                {
                    "end_date": "2026-04-10",
                    "last_period_mode": "full",
                    "settled_at": "2026-04-10T00:00:00Z",
                },
            ),
            (
                "POST",
                "/api/v1/documents/upload-url",
                {
                    "ref": {"kind": "tenant", "id": tenant["id"]},
                    "category": "aadhaar",
                    "file_name": "a.pdf",
                    "content_type": "application/pdf",
                    "size_bytes": 100,
                    "uploaded_by": str(owner.id),
                },
            ),
        ]

        for method, path, payload in cases:
            resp = await async_client.request(
                method, path, json=payload, headers=auth_headers
            )
            assert resp.status_code == 422, (
                f"Expected 422 mass-assignment rejection on {method} {path}, "
                f"got {resp.status_code}: {resp.text}"
            )
            assert resp.json()["error"]["code"] == "validation_error"


# ---------------------------------------------------------------------------
# 3. NoSQL $-operator injection (bodies, query params, and pagination cursors)
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_nosql_operator_injection_rejected(
    async_client: AsyncClient,
    owner: User,
    auth_headers: dict[str, str],
) -> None:
    """Reject `$`-operators in JSON bodies, query params, and base64 cursors."""
    assert owner.id is not None
    prop = await factories.create_property(
        owner.id, name="Safe Towers", client=async_client, headers=auth_headers
    )
    unit = await factories.create_unit(
        owner.id, prop["id"], name="101", client=async_client, headers=auth_headers
    )
    tenant = await factories.create_tenant(
        owner.id, full_name="Safe Tenant", client=async_client, headers=auth_headers
    )

    # JSON bodies with Mongo operator keys (top-level, nested, inside lists)
    body_attacks: list[tuple[str, str, dict[str, Any]]] = [
        ("POST", "/api/v1/auth/login", {"email": {"$ne": ""}, "password": {"$gt": ""}}),
        (
            "POST",
            "/api/v1/properties",
            {
                "name": {"$gt": ""},
                "type": "villa",
                "address_line": "1 Rd",
                "city": "BLR",
                "state": "KA",
                "pincode": "560001",
            },
        ),
        (
            "POST",
            "/api/v1/properties",
            {
                "name": "Ok",
                "type": "villa",
                "address_line": "1 Rd",
                "city": "BLR",
                "state": "KA",
                "pincode": "560001",
                "utility_connections": [{"$where": "sleep(100)"}],
            },
        ),
        (
            "PATCH",
            f"/api/v1/tenants/{tenant['id']}",
            {"emergency_contact": {"$ne": None}},
        ),
    ]
    for method, path, payload in body_attacks:
        res = await async_client.request(
            method, path, json=payload, headers=auth_headers
        )
        assert res.status_code == 422, (method, path, res.text)
        assert res.json()["error"]["code"] == "validation_error"

    # Crafted base64 pagination cursors across all paginated endpoints
    crafted_cursors: list[str] = []
    for raw_obj in (
        [{"$gt": ""}, {"$gt": ""}],
        [{"$ne": None}, {"$ne": None}],
        [{"$where": "true"}, {"$gt": ""}],
        {"$gt": ""},
        ["only-one"],
    ):
        raw_bytes = json.dumps(raw_obj).encode("utf-8")
        crafted_cursors.append(
            base64.urlsafe_b64encode(raw_bytes).decode("ascii").rstrip("=")
        )
    crafted_cursors.extend(["not-valid-base64!!!", "A" * 1025])

    paginated_paths = (
        "/api/v1/properties",
        "/api/v1/units",
        f"/api/v1/properties/{prop['id']}/units",
        "/api/v1/tenants",
        "/api/v1/tenancies",
        f"/api/v1/units/{unit['id']}/tenancies",
        f"/api/v1/tenants/{tenant['id']}/tenancies",
        "/api/v1/charges",
        "/api/v1/payments",
        "/api/v1/bills",
        "/api/v1/documents",
        "/api/v1/audit-logs",
        "/api/v1/dashboard/overdue",
        "/api/v1/dashboard/who-owes",
    )
    for bad_cursor in crafted_cursors:
        for path in paginated_paths:
            res = await async_client.get(
                path, params={"cursor": bad_cursor}, headers=auth_headers
            )
            assert res.status_code == 422, (
                f"Expected 422 for crafted cursor on {path}, got {res.status_code}"
            )
            assert res.json()["error"]["code"] == "validation_error"

    # Query-param operator injection checks
    # Literal `$ne` in q is regex-escaped (matches 0 records, never acts as operator)
    for search_path in ("/api/v1/properties", "/api/v1/units", "/api/v1/tenants"):
        q_res = await async_client.get(
            search_path, params={"q": "$ne"}, headers=auth_headers
        )
        assert q_res.status_code == 200
        assert q_res.json()["items"] == []

    # Operator-like ObjectId/period params must fail 422 validation
    for path, params in (
        ("/api/v1/units", {"property_id": '{"$ne":null}'}),
        ("/api/v1/tenancies", {"unit_id": '{"$gt":""}'}),
        ("/api/v1/charges", {"tenancy_id": '{"$ne":null}'}),
        ("/api/v1/charges", {"period": '{"$gt":""}'}),
        ("/api/v1/payments", {"tenancy_id": '{"$ne":null}'}),
        ("/api/v1/bills", {"property_id": '{"$ne":null}'}),
        ("/api/v1/dashboard/summary", {"property_id": '{"$ne":null}'}),
    ):
        res = await async_client.get(path, params=params, headers=auth_headers)
        assert res.status_code == 422, (path, params, res.text)
        assert res.json()["error"]["code"] == "validation_error"


# ---------------------------------------------------------------------------
# 4. Input bounds (BSON int64 overflow, floats/bools, oversized strings/limits)
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_input_bounds_and_type_strictness(
    async_client: AsyncClient,
    owner: User,
    auth_headers: dict[str, str],
) -> None:
    """Reject BSON int64 overflows, float/bool paise, and oversized inputs."""
    assert owner.id is not None
    prop = await factories.create_property(
        owner.id, client=async_client, headers=auth_headers
    )
    unit = await factories.create_unit(
        owner.id, prop["id"], client=async_client, headers=auth_headers
    )
    tenant = await factories.create_tenant(
        owner.id, client=async_client, headers=auth_headers
    )
    tenancy = await factories.create_tenancy(
        owner.id,
        unit["id"],
        tenant["id"],
        start_date="2026-04-01",
        client=async_client,
        headers=auth_headers,
    )

    bad_amounts: list[Any] = [
        9_000_000_000_000_000_001,
        2**63,
        0,
        -100,
        12.5,
        True,
    ]
    for bad_amt in bad_amounts:
        r_charge = await async_client.post(
            "/api/v1/charges",
            headers=auth_headers,
            json={
                "tenancy_id": tenancy["id"],
                "type": "other",
                "label": "Bounds",
                "amount_paise": bad_amt,
                "due_date": "2026-04-10",
            },
        )
        assert r_charge.status_code == 422, (bad_amt, r_charge.text)

        r_pay = await async_client.post(
            "/api/v1/payments",
            headers=auth_headers,
            json={
                "tenancy_id": tenancy["id"],
                "amount_paise": bad_amt,
                "paid_on": "2026-04-10",
                "mode": "upi",
            },
        )
        assert r_pay.status_code == 422, (bad_amt, r_pay.text)

    # Oversized strings & invalid pagination bounds
    assert (
        await async_client.post(
            "/api/v1/properties",
            headers=auth_headers,
            json={
                "name": "X" * 121,
                "type": "villa",
                "address_line": "1 Rd",
                "city": "BLR",
                "state": "KA",
                "pincode": "560001",
            },
        )
    ).status_code == 422

    assert (
        await async_client.get(
            "/api/v1/properties", params={"q": "x" * 201}, headers=auth_headers
        )
    ).status_code == 422
    assert (
        await async_client.get(
            "/api/v1/properties", params={"limit": 0}, headers=auth_headers
        )
    ).status_code == 422
    assert (
        await async_client.get(
            "/api/v1/properties", params={"limit": 101}, headers=auth_headers
        )
    ).status_code == 422
    assert (
        await async_client.post(
            "/api/v1/payments",
            headers={**auth_headers, "Idempotency-Key": "k" * 257},
            json={
                "tenancy_id": tenancy["id"],
                "amount_paise": 1000,
                "paid_on": "2026-04-10",
                "mode": "upi",
            },
        )
    ).status_code == 422


# ---------------------------------------------------------------------------
# 5. JWT tamper, iss/aud/exp, refresh reuse, cookie vs JSON, job secret, headers
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_jwt_tampering_refresh_reuse_transport_and_headers(
    async_client: AsyncClient,
    owner: User,
) -> None:
    """Validate JWT signature/claims, refresh family revocation, transport, and headers."""
    assert owner.id is not None
    settings = get_settings()
    now = datetime.now(tz=UTC)

    base_claims: dict[str, Any] = {
        "sub": str(owner.id),
        "iss": settings.jwt_issuer,
        "aud": settings.jwt_audience,
        "jti": uuid.uuid4().hex,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=15)).timestamp()),
        "roles": ["owner"],
    }

    bad_tokens = [
        # Wrong signature secret
        jwt.encode(
            base_claims, "wrong-secret-key-at-least-32-bytes!!", algorithm="HS256"
        ),
        # Wrong issuer
        jwt.encode(
            {**base_claims, "iss": "evil-issuer"},
            settings.jwt_secret,
            algorithm="HS256",
        ),
        # Wrong audience
        jwt.encode(
            {**base_claims, "aud": "wrong-aud"}, settings.jwt_secret, algorithm="HS256"
        ),
        # Expired token
        jwt.encode(
            {
                **base_claims,
                "iat": int((now - timedelta(minutes=30)).timestamp()),
                "exp": int((now - timedelta(minutes=5)).timestamp()),
            },
            settings.jwt_secret,
            algorithm="HS256",
        ),
        # Missing jti
        jwt.encode(
            {k: v for k, v in base_claims.items() if k != "jti"},
            settings.jwt_secret,
            algorithm="HS256",
        ),
        # alg=none unsigned tamper
        (
            base64.urlsafe_b64encode(b'{"alg":"none","typ":"JWT"}').decode().rstrip("=")
            + "."
            + base64.urlsafe_b64encode(json.dumps(base_claims).encode())
            .decode()
            .rstrip("=")
            + "."
        ),
    ]

    for tok in bad_tokens:
        r = await async_client.get(
            "/api/v1/me", headers={"Authorization": f"Bearer {tok}"}
        )
        assert r.status_code == 401
        assert r.json()["error"]["code"] == "unauthorized"

    # Security headers present on responses
    health = await async_client.get("/api/v1/health")
    assert health.headers["x-content-type-options"] == "nosniff"
    assert health.headers["x-frame-options"] == "DENY"
    assert health.headers["referrer-policy"] == "strict-origin-when-cross-origin"
    assert "permissions-policy" in health.headers
    assert "x-request-id" in health.headers

    # Internal job endpoints require valid X-Job-Secret
    for job_path in (
        "/api/v1/internal/jobs/generate-rent",
        "/api/v1/internal/jobs/run-daily",
    ):
        assert (await async_client.post(job_path)).status_code == 401
        assert (
            await async_client.post(job_path, headers={"X-Job-Secret": "wrong-secret"})
        ).status_code == 401

    # Refresh rotation & reuse revocation (JSON transport vs web cookie transport)
    reg_json = await async_client.post(
        "/api/v1/auth/register",
        json={
            "email": "transport.json@example.com",
            "password": "StrongPassword123!",
            "name": "JSON Owner",
        },
    )
    assert reg_json.status_code == 201
    r1 = reg_json.json()["refresh_token"]
    assert r1 is not None
    assert "refresh_token" not in reg_json.cookies

    rot = await async_client.post("/api/v1/auth/refresh", json={"refresh_token": r1})
    assert rot.status_code == 200
    r2 = rot.json()["refresh_token"]
    assert r2 and r2 != r1

    # Replaying r1 revokes entire family -> r2 also fails
    reuse_r1 = await async_client.post(
        "/api/v1/auth/refresh", json={"refresh_token": r1}
    )
    assert reuse_r1.status_code == 401
    assert reuse_r1.json()["error"]["code"] == "token_reused"

    reuse_r2 = await async_client.post(
        "/api/v1/auth/refresh", json={"refresh_token": r2}
    )
    assert reuse_r2.status_code == 401
    assert reuse_r2.json()["error"]["code"] == "token_reused"

    # Web cookie transport sets HttpOnly + SameSite=lax and hides refresh_token from JSON
    reg_web = await async_client.post(
        "/api/v1/auth/register",
        headers={"X-Client-Type": "web"},
        json={
            "email": "transport.web@example.com",
            "password": "StrongPassword123!",
            "name": "Web Owner",
        },
    )
    assert reg_web.status_code == 201
    assert reg_web.json()["refresh_token"] is None
    assert "refresh_token" in reg_web.cookies
    set_cookie = reg_web.headers.get("set-cookie", "")
    assert "HttpOnly" in set_cookie
    assert "SameSite=lax" in set_cookie


# ---------------------------------------------------------------------------
# 6. Auth rate limiting (429 rate_limited)
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_auth_rate_limiting_429(async_client: AsyncClient) -> None:
    """Auth endpoints enforce rate limits and return 429 rate_limited + Retry-After."""
    rate_limiter.clear()
    email = "ratelimit@example.com"
    await factories.create_owner(email=email, password="StrongPassword123!")

    # Login limit (default 5)
    for _ in range(5):
        r = await async_client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": "WrongPassword!"},
        )
        assert r.status_code == 401
    limited_login = await async_client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "WrongPassword!"},
    )
    assert limited_login.status_code == 429
    assert limited_login.json()["error"]["code"] == "rate_limited"
    assert "retry-after" in limited_login.headers

    # Forgot-password limit (default 5)
    rate_limiter.clear()
    for _ in range(5):
        r = await async_client.post(
            "/api/v1/auth/forgot-password", json={"email": email}
        )
        assert r.status_code == 202
    limited_forgot = await async_client.post(
        "/api/v1/auth/forgot-password", json={"email": email}
    )
    assert limited_forgot.status_code == 429
    assert limited_forgot.json()["error"]["code"] == "rate_limited"

    # Reset-password limit (default 5)
    rate_limiter.clear()
    for _ in range(5):
        r = await async_client.post(
            "/api/v1/auth/reset-password",
            json={"token": "invalid-tok", "new_password": "StrongPassword123!"},
        )
        assert r.status_code == 401
    limited_reset = await async_client.post(
        "/api/v1/auth/reset-password",
        json={"token": "invalid-tok", "new_password": "StrongPassword123!"},
    )
    assert limited_reset.status_code == 429
    assert limited_reset.json()["error"]["code"] == "rate_limited"


# ---------------------------------------------------------------------------
# 7. Document upload abuse (MinIO real checks)
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_document_upload_abuse_and_private_storage(
    async_client: AsyncClient,
    owner: User,
    second_owner: User,
    auth_headers: dict[str, str],
    second_owner_headers: dict[str, str],
) -> None:
    """Reject spoofed content-type, oversized objects, tampered keys, and anonymous GET."""
    assert owner.id is not None and second_owner.id is not None
    _ensure_minio_env_and_bucket()

    tenant_a = await factories.create_tenant(
        owner.id, client=async_client, headers=auth_headers
    )
    tenant_b = await factories.create_tenant(
        second_owner.id, client=async_client, headers=second_owner_headers
    )

    try:
        # Disallowed MIME types rejected at upload-url
        for bad_ct, fname in (
            ("application/javascript", "evil.js"),
            ("image/svg+xml", "xss.svg"),
            ("text/html", "phish.html"),
        ):
            r = await async_client.post(
                "/api/v1/documents/upload-url",
                headers=auth_headers,
                json={
                    "ref": {"kind": "tenant", "id": tenant_a["id"]},
                    "category": "other",
                    "file_name": fname,
                    "content_type": bad_ct,
                    "size_bytes": 128,
                },
            )
            assert r.status_code == 422
            assert r.json()["error"]["code"] == "file_type_not_allowed"

        # Oversized declared upload rejected
        r_big = await async_client.post(
            "/api/v1/documents/upload-url",
            headers=auth_headers,
            json={
                "ref": {"kind": "tenant", "id": tenant_a["id"]},
                "category": "agreement",
                "file_name": "huge.pdf",
                "content_type": "application/pdf",
                "size_bytes": MAX_DOCUMENT_BYTES + 1,
            },
        )
        assert r_big.status_code == 422
        assert r_big.json()["error"]["code"] == "file_too_large"

        # Spoofed content-type uploaded directly to MinIO rejected at confirm
        storage = get_storage_backend()
        assert isinstance(storage, S3StorageBackend)
        spoof_key = f"owners/{owner.id}/tenant/{tenant_a['id']}/{uuid.uuid4().hex}.jpg"
        spoof_put = await storage.presign_put(spoof_key, "text/plain")
        async with httpx.AsyncClient(timeout=10.0) as s3_http:
            put_r = await s3_http.put(
                spoof_put.url,
                content=b"<script>alert(1)</script>",
                headers=spoof_put.headers,
            )
            assert put_r.status_code in (200, 204)

            # Anonymous MinIO GET must be 403
            settings = get_settings()
            anon = await s3_http.get(
                f"{settings.s3_endpoint}/{settings.s3_bucket}/{spoof_key}"
            )
            assert anon.status_code == 403

        spoof_confirm = await async_client.post(
            "/api/v1/documents",
            headers=auth_headers,
            json={
                "storage_key": spoof_key,
                "ref": {"kind": "tenant", "id": tenant_a["id"]},
                "category": "photo",
                "file_name": "avatar.jpg",
                "content_type": "image/jpeg",
                "size_bytes": 25,
            },
        )
        assert spoof_confirm.status_code == 422
        assert spoof_confirm.json()["error"]["code"] == "file_type_not_allowed"

        # Actual oversized file in MinIO (>5 MB) rejected even if size_bytes lies
        over_key = f"owners/{owner.id}/tenant/{tenant_a['id']}/{uuid.uuid4().hex}.pdf"
        over_put = await storage.presign_put(over_key, "application/pdf")
        async with httpx.AsyncClient(timeout=20.0) as s3_http:
            put_over = await s3_http.put(
                over_put.url,
                content=b"%PDF-1.4\n" + b"Z" * (MAX_DOCUMENT_BYTES + 64),
                headers=over_put.headers,
            )
            assert put_over.status_code in (200, 204)

        over_confirm = await async_client.post(
            "/api/v1/documents",
            headers=auth_headers,
            json={
                "storage_key": over_key,
                "ref": {"kind": "tenant", "id": tenant_a["id"]},
                "category": "agreement",
                "file_name": "big.pdf",
                "content_type": "application/pdf",
                "size_bytes": 100,
            },
        )
        assert over_confirm.status_code == 422
        assert over_confirm.json()["error"]["code"] == "file_too_large"

        # Tampered storage_key (traversal & cross-owner)
        traversal = await async_client.post(
            "/api/v1/documents",
            headers=auth_headers,
            json={
                "storage_key": f"owners/{owner.id}/tenant/{tenant_a['id']}/../x.pdf",
                "ref": {"kind": "tenant", "id": tenant_a["id"]},
                "category": "aadhaar",
                "file_name": "x.pdf",
                "content_type": "application/pdf",
                "size_bytes": 100,
            },
        )
        assert traversal.status_code == 422

        cross_owner_key = await async_client.post(
            "/api/v1/documents",
            headers=second_owner_headers,
            json={
                "storage_key": spoof_key,
                "ref": {"kind": "tenant", "id": tenant_b["id"]},
                "category": "aadhaar",
                "file_name": "x.jpg",
                "content_type": "image/jpeg",
                "size_bytes": 25,
            },
        )
        assert cross_owner_key.status_code == 404

        # Valid upload never exposes storage_key in list or confirm responses
        ok_up = await async_client.post(
            "/api/v1/documents/upload-url",
            headers=auth_headers,
            json={
                "ref": {"kind": "tenant", "id": tenant_a["id"]},
                "category": "pan",
                "file_name": "pan.png",
                "content_type": "image/png",
                "size_bytes": 24,
            },
        )
        assert ok_up.status_code == 200
        ok_data = ok_up.json()
        async with httpx.AsyncClient(timeout=10.0) as s3_http:
            put_ok = await s3_http.put(
                ok_data["upload_url"],
                content=b"\x89PNG\r\n\x1a\n" + b"0" * 16,
                headers=ok_data["headers"],
            )
            assert put_ok.status_code in (200, 204)
        ok_conf = await async_client.post(
            "/api/v1/documents",
            headers=auth_headers,
            json={
                "storage_key": ok_data["storage_key"],
                "ref": {"kind": "tenant", "id": tenant_a["id"]},
                "category": "pan",
                "file_name": "pan.png",
                "content_type": "image/png",
                "size_bytes": 24,
            },
        )
        assert ok_conf.status_code == 201
        assert "storage_key" not in ok_conf.json()

        listed = await async_client.get("/api/v1/documents", headers=auth_headers)
        assert listed.status_code == 200
        assert len(listed.json()["items"]) == 1
        assert "storage_key" not in listed.json()["items"][0]
    finally:
        await _cleanup_minio_prefix(f"owners/{owner.id}/")
        await _cleanup_minio_prefix(f"owners/{second_owner.id}/")
        reset_storage_backend()


# ---------------------------------------------------------------------------
# 8. PII redaction check in structured JSON logs and audit_logs
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_pii_redaction_in_json_logs_and_audit_logs(
    async_client: AsyncClient,
    owner: User,
    auth_headers: dict[str, str],
) -> None:
    """id_number, password_hash, and refresh_token must never appear in logs or audit_logs."""
    assert owner.id is not None
    secret_password = "UltraSecretPassword#99!"
    secret_aadhaar = "887766554433"
    secret_refresh = "refresh-tok-very-secret-xyz"

    # Capture structured JSON log output while exercising auth + tenant PII flows
    log_stream = io.StringIO()
    stream_handler = logging.StreamHandler(log_stream)
    stream_handler.setFormatter(JsonFormatter())
    root_logger = logging.getLogger()
    root_logger.addHandler(stream_handler)

    try:
        reg = await async_client.post(
            "/api/v1/auth/register",
            json={
                "email": "pii.check@example.com",
                "password": secret_password,
                "name": "PII Owner",
            },
        )
        assert reg.status_code == 201
        reg_headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}
        reg_refresh = reg.json()["refresh_token"]

        t_res = await async_client.post(
            "/api/v1/tenants",
            headers=reg_headers,
            json={
                "full_name": "PII Tenant",
                "phone": "+919876512345",
                "id_proof_type": "aadhaar",
                "id_number": secret_aadhaar,
            },
        )
        assert t_res.status_code == 201
        tenant_id = t_res.json()["id"]

        await async_client.patch(
            f"/api/v1/tenants/{tenant_id}",
            headers=reg_headers,
            json={"notes": "Updated notes"},
        )
        await async_client.post(
            "/api/v1/auth/change-password",
            headers=reg_headers,
            json={
                "current_password": secret_password,
                "new_password": "NewUltraSecretPassword#99!",
            },
        )

        # Explicitly log sensitive dict/strings through app logger to verify formatter
        app_logger = logging.getLogger("app.security_probe")
        app_logger.info(
            "Probe log Authorization: Bearer %s id_number=%s",
            reg.json()["access_token"],
            secret_aadhaar,
            extra={
                "password_hash": "$argon2id$fakehash",
                "refresh_token": secret_refresh,
                "id_number": secret_aadhaar,
            },
        )
    finally:
        root_logger.removeHandler(stream_handler)

    raw_logs = log_stream.getvalue()
    assert raw_logs.strip()
    for line in raw_logs.splitlines():
        parsed = json.loads(line)
        assert "request_id" in parsed
    for forbidden in (
        secret_password,
        "NewUltraSecretPassword#99!",
        secret_aadhaar,
        secret_refresh,
        reg_refresh,
        "$argon2id$fakehash",
        reg.json()["access_token"],
    ):
        assert forbidden not in raw_logs, f"PII leaked in logs: {forbidden}"

    # Verify audit_logs never store plaintext id_number, password_hash, or refresh_token
    pii_owner_id = PydanticObjectId(reg.json()["user"]["id"])
    audits = await AuditLog.find(AuditLog.owner_id == pii_owner_id).to_list()
    assert len(audits) >= 3
    audit_dump = json.dumps([a.model_dump(mode="json") for a in audits])
    assert secret_aadhaar not in audit_dump
    assert "password_hash" not in audit_dump
    assert "refresh_token" not in audit_dump
    assert '"id_number": "[REDACTED]"' in audit_dump
