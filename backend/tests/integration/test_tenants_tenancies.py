"""Wave 3 integration tests for Tenants, Tenancies, Occupancy Hooks, and Status Job."""

from __future__ import annotations

import logging
from collections.abc import Callable
from contextlib import AbstractContextManager
from datetime import date
from typing import Any

import pytest
from app.core.db import transaction
from app.core.storage import (
    InMemoryStorageBackend,
    reset_storage_backend,
    set_storage_backend,
)
from app.domain.rent import LastPeriodMode
from app.jobs import scheduler, status_job
from app.modules.tenancies import service as tenancies_service
from app.modules.tenancies.models import SettlementDeduction, Tenancy, TenancyStatus
from app.modules.tenants.models import Tenant
from beanie import PydanticObjectId
from httpx import AsyncClient
from motor.motor_asyncio import AsyncIOMotorClientSession
from tests.factories import create_property, create_tenant, create_unit


@pytest.mark.asyncio
async def test_tenants_crud_encryption_masking_search_archive_delete_audit(
    async_client: AsyncClient,
    auth_headers: dict[str, str],
    caplog: pytest.LogCaptureFixture,
) -> None:
    secret_aadhaar = "432198765432"

    with caplog.at_level(logging.DEBUG):
        # Create tenant with sensitive id_number
        create_res = await async_client.post(
            "/api/v1/tenants",
            json={
                "full_name": "Aarav Sharma",
                "phone": "+919876500001",
                "alt_phone": "+919876500002",
                "email": "Aarav.Sharma@Example.com",
                "permanent_address": "14 Indiranagar, Bengaluru",
                "occupation": "Product Designer",
                "emergency_contact": {
                    "name": "Meera Sharma",
                    "phone": "+919876500099",
                    "relation": "Sister",
                },
                "id_proof_type": "aadhaar",
                "id_number": secret_aadhaar,
                "notes": "Quiet tenant",
            },
            headers=auth_headers,
        )
        assert create_res.status_code == 201, create_res.text
        t1 = create_res.json()
        t1_id = t1["id"]
        assert t1["email"] == "aarav.sharma@example.com"
        assert t1["id_number"] == secret_aadhaar
        assert t1["emergency_contact"]["relation"] == "Sister"

        # Verify raw DB document encrypts id_number at rest
        db_tenant = await Tenant.get(PydanticObjectId(t1_id))
        assert db_tenant is not None
        assert db_tenant.id_number_encrypted is not None
        assert db_tenant.id_number_encrypted.startswith("enc:v1:")
        assert secret_aadhaar not in db_tenant.id_number_encrypted

        # Create two more tenants for search + cursor pagination
        t2_res = await async_client.post(
            "/api/v1/tenants",
            json={
                "full_name": "Bhavna Iyer",
                "phone": "+919811122233",
                "id_proof_type": "pan",
                "id_number": "ABCDE1234F",
            },
            headers=auth_headers,
        )
        assert t2_res.status_code == 201
        t2_id = t2_res.json()["id"]

        t3_res = await async_client.post(
            "/api/v1/tenants",
            json={
                "full_name": "Chetan Rao",
                "phone": "+919899988877",
            },
            headers=auth_headers,
        )
        assert t3_res.status_code == 201
        t3_id = t3_res.json()["id"]

        # List masks id_number (••••5432) and supports cursor pagination
        page1 = await async_client.get("/api/v1/tenants?limit=2", headers=auth_headers)
        assert page1.status_code == 200
        items1 = page1.json()["items"]
        assert [i["full_name"] for i in items1] == ["Aarav Sharma", "Bhavna Iyer"]
        assert items1[0]["id_number"] == "••••••••5432"
        assert items1[1]["id_number"] == "••••••234F"
        assert page1.json()["next_cursor"] is not None

        page2 = await async_client.get(
            f"/api/v1/tenants?limit=2&cursor={page1.json()['next_cursor']}",
            headers=auth_headers,
        )
        assert page2.status_code == 200
        assert [i["full_name"] for i in page2.json()["items"]] == ["Chetan Rao"]
        assert page2.json()["items"][0]["id_number"] is None
        assert page2.json()["next_cursor"] is None

        # Detail decrypts id_number for owner
        detail = await async_client.get(
            f"/api/v1/tenants/{t1_id}", headers=auth_headers
        )
        assert detail.status_code == 200
        assert detail.json()["id_number"] == secret_aadhaar

        # Search q on name and phone
        by_name = await async_client.get(
            "/api/v1/tenants?q=bhavna", headers=auth_headers
        )
        assert [i["id"] for i in by_name.json()["items"]] == [t2_id]

        by_phone = await async_client.get(
            "/api/v1/tenants?q=9899988877", headers=auth_headers
        )
        assert [i["id"] for i in by_phone.json()["items"]] == [t3_id]

        # Reject extra field, $ operator, and null required fields
        assert (
            await async_client.post(
                "/api/v1/tenants",
                json={"full_name": "Bad", "phone": "+911234", "extra": 1},
                headers=auth_headers,
            )
        ).status_code == 422
        assert (
            await async_client.post(
                "/api/v1/tenants",
                json={"full_name": "Bad", "phone": "+911234", "$ne": 1},
                headers=auth_headers,
            )
        ).status_code == 422
        assert (
            await async_client.patch(
                f"/api/v1/tenants/{t1_id}",
                json={"full_name": None},
                headers=auth_headers,
            )
        ).status_code == 422

        # PATCH tenant updates fields and re-encrypts changed id_number
        patch_res = await async_client.patch(
            f"/api/v1/tenants/{t1_id}",
            json={"occupation": "Staff Designer", "notes": None},
            headers=auth_headers,
        )
        assert patch_res.status_code == 200
        assert patch_res.json()["occupation"] == "Staff Designer"
        assert patch_res.json()["notes"] is None
        assert patch_res.json()["id_number"] == secret_aadhaar

        # Archive & unarchive
        arch_res = await async_client.post(
            f"/api/v1/tenants/{t2_id}/archive", headers=auth_headers
        )
        assert arch_res.status_code == 200
        assert arch_res.json()["archived_at"] is not None

        active_list = await async_client.get("/api/v1/tenants", headers=auth_headers)
        assert {i["id"] for i in active_list.json()["items"]} == {t1_id, t3_id}

        all_list = await async_client.get(
            "/api/v1/tenants?include_archived=true", headers=auth_headers
        )
        assert {i["id"] for i in all_list.json()["items"]} == {t1_id, t2_id, t3_id}

        unarch_res = await async_client.post(
            f"/api/v1/tenants/{t2_id}/unarchive", headers=auth_headers
        )
        assert unarch_res.status_code == 200
        assert unarch_res.json()["archived_at"] is None

        # Delete unused tenant
        del_res = await async_client.delete(
            f"/api/v1/tenants/{t3_id}", headers=auth_headers
        )
        assert del_res.status_code == 200
        assert del_res.json() == {"ok": True}
        assert (
            await async_client.get(f"/api/v1/tenants/{t3_id}", headers=auth_headers)
        ).status_code == 404

        # Audit logs exist and never expose raw secret_aadhaar
        logs_t1 = await async_client.get(
            f"/api/v1/audit-logs?entity_type=tenant&entity_id={t1_id}",
            headers=auth_headers,
        )
        assert logs_t1.status_code == 200
        log_items = logs_t1.json()["items"]
        assert {e["action"] for e in log_items} == {"create", "update"}
        assert secret_aadhaar not in logs_t1.text

        logs_t3 = await async_client.get(
            f"/api/v1/audit-logs?entity_type=tenant&entity_id={t3_id}",
            headers=auth_headers,
        )
        assert "delete" in [e["action"] for e in logs_t3.json()["items"]]

    # Verify raw id_number was never logged anywhere
    assert secret_aadhaar not in caplog.text


@pytest.mark.asyncio
async def test_tenancy_preview_create_overlap_multi_unit_and_guards(
    async_client: AsyncClient,
    auth_headers: dict[str, str],
    owner: Any,
    freeze_date: Callable[[date | str], AbstractContextManager[None]],
) -> None:
    freeze_date(date(2026, 2, 15))

    prop = await create_property(
        owner.id, name="Palm Grove", client=async_client, headers=auth_headers
    )
    u1 = await create_unit(
        owner.id,
        prop["id"],
        name="101",
        listed_rent_paise=2_000_000,
        client=async_client,
        headers=auth_headers,
    )
    u2 = await create_unit(
        owner.id,
        prop["id"],
        name="102",
        listed_rent_paise=2_200_000,
        client=async_client,
        headers=auth_headers,
    )
    u_maint = await create_unit(
        owner.id,
        prop["id"],
        name="103",
        under_maintenance=True,
        client=async_client,
        headers=auth_headers,
    )
    u_arch = await create_unit(
        owner.id,
        prop["id"],
        name="104",
        client=async_client,
        headers=auth_headers,
    )
    await async_client.post(
        f"/api/v1/units/{u_arch['id']}/archive", headers=auth_headers
    )

    t1 = await create_tenant(
        owner.id, full_name="Kiran Nair", client=async_client, headers=auth_headers
    )
    t_arch = await create_tenant(
        owner.id, full_name="Archived Person", client=async_client, headers=auth_headers
    )
    await async_client.post(
        f"/api/v1/tenants/{t_arch['id']}/archive", headers=auth_headers
    )

    # Preview periods (billing_day=3, start=2026-01-10 -> stub 2026-01-10..2026-02-02 = 24 days / 31 days)
    prev_prorated = await async_client.post(
        "/api/v1/tenancies/preview",
        json={
            "start_date": "2026-01-10",
            "billing_day": 3,
            "first_period_mode": "prorated",
            "rent_paise": 3_100_000,
        },
        headers=auth_headers,
    )
    assert prev_prorated.status_code == 200, prev_prorated.text
    pv = prev_prorated.json()
    assert pv["first_period"] == {
        "start": "2026-01-10",
        "end": "2026-02-02",
        "days": 24,
        "is_stub": True,
    }
    assert pv["first_charge_paise"] == 2_400_000
    assert len(pv["next_periods"]) == 3
    assert pv["next_periods"][0]["start"] == "2026-02-03"
    assert pv["next_periods"][0]["end"] == "2026-03-02"

    prev_full = await async_client.post(
        "/api/v1/tenancies/preview",
        json={
            "start_date": "2026-01-10",
            "billing_day": 3,
            "first_period_mode": "full",
            "rent_paise": 3_100_000,
        },
        headers=auth_headers,
    )
    assert prev_full.status_code == 200
    assert prev_full.json()["first_charge_paise"] == 3_100_000

    # Blocked creates: maintenance unit, archived unit, archived tenant
    assert (
        await async_client.post(
            "/api/v1/tenancies",
            json={
                "unit_id": u_maint["id"],
                "tenant_id": t1["id"],
                "start_date": "2026-02-01",
                "agreed_rent_paise": 2_000_000,
                "billing_day": 1,
                "first_period_mode": "full",
            },
            headers=auth_headers,
        )
    ).status_code == 409
    assert (
        await async_client.post(
            "/api/v1/tenancies",
            json={
                "unit_id": u_arch["id"],
                "tenant_id": t1["id"],
                "start_date": "2026-02-01",
                "agreed_rent_paise": 2_000_000,
                "billing_day": 1,
                "first_period_mode": "full",
            },
            headers=auth_headers,
        )
    ).status_code == 409
    assert (
        await async_client.post(
            "/api/v1/tenancies",
            json={
                "unit_id": u1["id"],
                "tenant_id": t_arch["id"],
                "start_date": "2026-02-01",
                "agreed_rent_paise": 2_000_000,
                "billing_day": 1,
                "first_period_mode": "full",
            },
            headers=auth_headers,
        )
    ).status_code == 409

    # Hook spy for on_tenancy_created
    created_hook_ids: list[str] = []

    async def _on_created(
        tenancy: Tenancy, _session: AsyncIOMotorClientSession | None
    ) -> None:
        created_hook_ids.append(str(tenancy.id))

    tenancies_service.register_on_tenancy_created(_on_created)
    try:
        # Create active tenancy on u1 for t1
        ten1_res = await async_client.post(
            "/api/v1/tenancies",
            json={
                "unit_id": u1["id"],
                "tenant_id": t1["id"],
                "start_date": "2026-01-01",
                "agreed_rent_paise": 2_000_000,
                "billing_day": 1,
                "grace_days": 5,
                "first_period_mode": "full",
                "deposit_amount_paise": 4_000_000,
            },
            headers=auth_headers,
        )
        assert ten1_res.status_code == 201, ten1_res.text
        ten1 = ten1_res.json()
        assert ten1["status"] == "active"
        assert ten1["current_rent_paise"] == 2_000_000
        assert ten1["deposit"]["amount_paise"] == 4_000_000
        assert created_hook_ids == [ten1["id"]]

        # Same tenant CAN hold a second active tenancy on u2!
        ten2_res = await async_client.post(
            "/api/v1/tenancies",
            json={
                "unit_id": u2["id"],
                "tenant_id": t1["id"],
                "start_date": "2026-02-01",
                "agreed_rent_paise": 2_200_000,
                "billing_day": 5,
                "first_period_mode": "prorated",
            },
            headers=auth_headers,
        )
        assert ten2_res.status_code == 201
        assert ten2_res.json()["status"] == "active"

        # Second active tenancy on u1 -> 409 unit_has_active_tenancy
        t_other = await create_tenant(
            owner.id,
            full_name="Other Tenant",
            client=async_client,
            headers=auth_headers,
        )
        dup_active = await async_client.post(
            "/api/v1/tenancies",
            json={
                "unit_id": u1["id"],
                "tenant_id": t_other["id"],
                "start_date": "2026-02-10",
                "agreed_rent_paise": 2_100_000,
                "billing_day": 10,
                "first_period_mode": "full",
            },
            headers=auth_headers,
        )
        assert dup_active.status_code == 409
        assert dup_active.json()["error"]["code"] == "unit_has_active_tenancy"

        # Upcoming tenancy on open-ended active u1 -> 409 tenancy_dates_overlap
        overlap_upcoming = await async_client.post(
            "/api/v1/tenancies",
            json={
                "unit_id": u1["id"],
                "tenant_id": t_other["id"],
                "start_date": "2026-03-01",
                "agreed_rent_paise": 2_100_000,
                "billing_day": 1,
                "first_period_mode": "full",
            },
            headers=auth_headers,
        )
        assert overlap_upcoming.status_code == 409
        assert overlap_upcoming.json()["error"]["code"] == "tenancy_dates_overlap"

        # End ten1 on 2026-01-31 -> overlaps? Wait: end_date <= today (2026-02-15)
        end_res = await async_client.post(
            f"/api/v1/tenancies/{ten1['id']}/end",
            json={"end_date": "2026-01-31", "last_period_mode": "full"},
            headers=auth_headers,
        )
        assert end_res.status_code == 200
        assert end_res.json()["status"] == "ended"

        # Overlapping ended tenancy [2026-01-01..2026-01-31] -> 409 tenancy_dates_overlap
        overlap_ended = await async_client.post(
            "/api/v1/tenancies",
            json={
                "unit_id": u1["id"],
                "tenant_id": t_other["id"],
                "start_date": "2026-01-20",
                "agreed_rent_paise": 2_100_000,
                "billing_day": 1,
                "first_period_mode": "full",
            },
            headers=auth_headers,
        )
        assert overlap_ended.status_code == 409
        assert overlap_ended.json()["error"]["code"] == "tenancy_dates_overlap"

        # Non-overlapping start 2026-02-01 succeeds!
        non_overlap = await async_client.post(
            "/api/v1/tenancies",
            json={
                "unit_id": u1["id"],
                "tenant_id": t_other["id"],
                "start_date": "2026-02-01",
                "agreed_rent_paise": 2_100_000,
                "billing_day": 1,
                "first_period_mode": "full",
            },
            headers=auth_headers,
        )
        assert non_overlap.status_code == 201
        assert non_overlap.json()["status"] == "active"

        # Delete tenant/unit with tenancy history -> 409 entity_in_use
        assert (
            await async_client.delete(
                f"/api/v1/tenants/{t1['id']}", headers=auth_headers
            )
        ).status_code == 409
        assert (
            await async_client.delete(f"/api/v1/units/{u1['id']}", headers=auth_headers)
        ).status_code == 409
    finally:
        tenancies_service.register_on_tenancy_created(None)


@pytest.mark.asyncio
async def test_rent_revisions_patch_billing_day_lock_and_occupancy_integration(
    async_client: AsyncClient,
    auth_headers: dict[str, str],
    owner: Any,
    freeze_date: Callable[[date | str], AbstractContextManager[None]],
) -> None:
    freeze_date(date(2026, 2, 10))

    prop = await create_property(
        owner.id, name="Maple Heights", client=async_client, headers=auth_headers
    )
    unit = await create_unit(
        owner.id,
        prop["id"],
        name="3A",
        listed_rent_paise=2_500_000,
        client=async_client,
        headers=auth_headers,
    )
    tenant = await create_tenant(
        owner.id, full_name="Neha Verma", client=async_client, headers=auth_headers
    )
    tenancy = await async_client.post(
        "/api/v1/tenancies",
        json={
            "unit_id": unit["id"],
            "tenant_id": tenant["id"],
            "start_date": "2026-01-01",
            "agreed_rent_paise": 2_500_000,
            "billing_day": 1,
            "grace_days": 3,
            "first_period_mode": "full",
        },
        headers=auth_headers,
    )
    assert tenancy.status_code == 201
    tid = tenancy.json()["id"]

    # Unit & Property reflect live occupancy from tenancies!
    unit_read = await async_client.get(
        f"/api/v1/units/{unit['id']}", headers=auth_headers
    )
    assert unit_read.status_code == 200
    assert unit_read.json()["occupancy"] == "occupied"
    assert unit_read.json()["current_tenancy"] == {
        "tenancy_id": tid,
        "tenant_name": "Neha Verma",
        "agreed_rent_paise": 2_500_000,
    }
    prop_read = await async_client.get(
        f"/api/v1/properties/{prop['id']}", headers=auth_headers
    )
    assert prop_read.json()["unit_count"] == 1
    assert prop_read.json()["occupied_count"] == 1

    # Archiving occupied unit or property is blocked -> 409 unit_has_active_tenancy
    assert (
        await async_client.post(
            f"/api/v1/units/{unit['id']}/archive", headers=auth_headers
        )
    ).status_code == 409
    assert (
        await async_client.post(
            f"/api/v1/properties/{prop['id']}/archive", headers=auth_headers
        )
    ).status_code == 409

    # Create a second unit + upcoming tenancy (no charges generated yet) -> billing_day editable!
    unit_upcoming = await create_unit(
        owner.id,
        prop["id"],
        name="3B",
        listed_rent_paise=2_000_000,
        client=async_client,
        headers=auth_headers,
    )
    upcoming_tenancy = await async_client.post(
        "/api/v1/tenancies",
        json={
            "unit_id": unit_upcoming["id"],
            "tenant_id": tenant["id"],
            "start_date": "2026-03-01",
            "agreed_rent_paise": 2_000_000,
            "billing_day": 1,
            "grace_days": 3,
            "first_period_mode": "full",
        },
        headers=auth_headers,
    )
    assert upcoming_tenancy.status_code == 201
    assert upcoming_tenancy.json()["status"] == "upcoming"
    upcoming_tid = upcoming_tenancy.json()["id"]

    # Before charges exist on upcoming tenancy, billing_day CAN be changed
    patch_bday = await async_client.patch(
        f"/api/v1/tenancies/{upcoming_tid}",
        json={"billing_day": 5, "grace_days": 4, "notes": "Updated terms"},
        headers=auth_headers,
    )
    assert patch_bday.status_code == 200
    assert patch_bday.json()["billing_day"] == 5
    assert patch_bday.json()["grace_days"] == 4
    assert patch_bday.json()["is_edited"] is True

    # On active tenancy (Jan + Feb rent charges generated on creation through 2026-02-28):
    # changing billing_day -> 409 billing_day_locked
    locked_res = await async_client.patch(
        f"/api/v1/tenancies/{tid}",
        json={"billing_day": 10},
        headers=auth_headers,
    )
    assert locked_res.status_code == 409
    assert locked_res.json()["error"]["code"] == "billing_day_locked"

    # Other fields still editable
    ok_patch = await async_client.patch(
        f"/api/v1/tenancies/{tid}",
        json={"grace_days": 6, "agreement_end_date": "2026-12-31"},
        headers=auth_headers,
    )
    assert ok_patch.status_code == 200
    assert ok_patch.json()["grace_days"] == 6
    assert ok_patch.json()["agreement_end_date"] == "2026-12-31"

    # Rent revision validations
    before_start = await async_client.post(
        f"/api/v1/tenancies/{tid}/rent-revisions",
        json={"effective_from": "2025-12-15", "amount_paise": 2_600_000},
        headers=auth_headers,
    )
    assert before_start.status_code == 422
    assert before_start.json()["error"]["code"] == "rent_revision_invalid"

    not_increasing = await async_client.post(
        f"/api/v1/tenancies/{tid}/rent-revisions",
        json={"effective_from": "2026-01-01", "amount_paise": 2_600_000},
        headers=auth_headers,
    )
    assert not_increasing.status_code == 422
    assert not_increasing.json()["error"]["code"] == "rent_revision_invalid"

    # Falls within generated period (<= 2026-02-28) without force -> 409
    needs_force = await async_client.post(
        f"/api/v1/tenancies/{tid}/rent-revisions",
        json={"effective_from": "2026-02-15", "amount_paise": 2_700_000},
        headers=auth_headers,
    )
    assert needs_force.status_code == 409
    assert needs_force.json()["error"]["code"] == "rent_revision_invalid"

    # With force=true -> allowed
    with_force = await async_client.post(
        f"/api/v1/tenancies/{tid}/rent-revisions",
        json={
            "effective_from": "2026-02-01",
            "amount_paise": 2_700_000,
            "reason": "Mid-term hike",
            "force": True,
        },
        headers=auth_headers,
    )
    assert with_force.status_code == 200
    assert with_force.json()["current_rent_paise"] == 2_700_000

    # Add future revision (2026-04-01 -> 3_000_000)
    future_rev = await async_client.post(
        f"/api/v1/tenancies/{tid}/rent-revisions",
        json={
            "effective_from": "2026-04-01",
            "amount_paise": 3_000_000,
            "reason": "Annual increment",
        },
        headers=auth_headers,
    )
    assert future_rev.status_code == 200
    assert future_rev.json()["current_rent_paise"] == 2_700_000
    assert future_rev.json()["next_revision"]["effective_from"] == "2026-04-01"
    assert future_rev.json()["next_revision"]["amount_paise"] == 3_000_000

    # Deleting index 0 or past index 1 fails; deleting future index 2 succeeds
    assert (
        await async_client.delete(
            f"/api/v1/tenancies/{tid}/rent-revisions/0", headers=auth_headers
        )
    ).status_code == 422
    assert (
        await async_client.delete(
            f"/api/v1/tenancies/{tid}/rent-revisions/1", headers=auth_headers
        )
    ).status_code == 422
    del_future = await async_client.delete(
        f"/api/v1/tenancies/{tid}/rent-revisions/2", headers=auth_headers
    )
    assert del_future.status_code == 200
    assert del_future.json()["next_revision"] is None

    # Re-add future revision and time-travel to 2026-04-05 -> unit & tenancy reflect 3_000_000!
    await async_client.post(
        f"/api/v1/tenancies/{tid}/rent-revisions",
        json={"effective_from": "2026-04-01", "amount_paise": 3_000_000},
        headers=auth_headers,
    )
    with freeze_date(date(2026, 4, 5)):
        t_apr = await async_client.get(f"/api/v1/tenancies/{tid}", headers=auth_headers)
        assert t_apr.json()["current_rent_paise"] == 3_000_000
        assert t_apr.json()["next_revision"] is None
        u_apr = await async_client.get(
            f"/api/v1/units/{unit['id']}", headers=auth_headers
        )
        assert u_apr.json()["current_tenancy"]["agreed_rent_paise"] == 3_000_000


@pytest.mark.asyncio
async def test_status_job_time_travel_future_moveout_scheduler_order_and_history(
    async_client: AsyncClient,
    auth_headers: dict[str, str],
    owner: Any,
    freeze_date: Callable[[date | str], AbstractContextManager[None]],
) -> None:
    freeze_date(date(2026, 3, 1))

    prop = await create_property(
        owner.id, name="Cedar Residency", client=async_client, headers=auth_headers
    )
    unit = await create_unit(
        owner.id, prop["id"], name="B1", client=async_client, headers=auth_headers
    )
    t_old = await create_tenant(
        owner.id, full_name="Old Tenant", client=async_client, headers=auth_headers
    )
    t_future = await create_tenant(
        owner.id, full_name="Future Tenant", client=async_client, headers=auth_headers
    )

    # Create active tenancy on 2026-02-01
    active_res = await async_client.post(
        "/api/v1/tenancies",
        json={
            "unit_id": unit["id"],
            "tenant_id": t_old["id"],
            "start_date": "2026-02-01",
            "agreed_rent_paise": 1_800_000,
            "billing_day": 1,
            "first_period_mode": "full",
        },
        headers=auth_headers,
    )
    assert active_res.status_code == 201
    active_id = active_res.json()["id"]

    # End validations: < start_date and > today + 30 days fail
    assert (
        await async_client.post(
            f"/api/v1/tenancies/{active_id}/end",
            json={"end_date": "2026-01-31", "last_period_mode": "prorated"},
            headers=auth_headers,
        )
    ).status_code == 422
    assert (
        await async_client.post(
            f"/api/v1/tenancies/{active_id}/end",
            json={"end_date": "2026-04-05", "last_period_mode": "prorated"},
            headers=auth_headers,
        )
    ).status_code == 422

    # Schedule future move-out on 2026-03-15 (within 30 days)
    sched_end = await async_client.post(
        f"/api/v1/tenancies/{active_id}/end",
        json={"end_date": "2026-03-15", "last_period_mode": "prorated"},
        headers=auth_headers,
    )
    assert sched_end.status_code == 200
    assert sched_end.json()["status"] == "active"
    assert sched_end.json()["end_date"] == "2026-03-15"

    # Now create an upcoming tenancy starting 2026-03-20 (after scheduled move-out 2026-03-15!)
    up_res = await async_client.post(
        "/api/v1/tenancies",
        json={
            "unit_id": unit["id"],
            "tenant_id": t_future["id"],
            "start_date": "2026-03-20",
            "agreed_rent_paise": 2_000_000,
            "billing_day": 20,
            "first_period_mode": "full",
        },
        headers=auth_headers,
    )
    assert up_res.status_code == 201, up_res.text
    up_id = up_res.json()["id"]
    assert up_res.json()["status"] == "upcoming"

    ended_calls: list[tuple[str, LastPeriodMode]] = []

    async def _on_ended(
        tenancy: Tenancy,
        mode: LastPeriodMode,
        _session: AsyncIOMotorClientSession | None = None,
    ) -> None:
        ended_calls.append((str(tenancy.id), mode))

    tenancies_service.register_on_tenancy_ended(_on_ended)

    # Track daily job execution order: status_job MUST run before registered rent hook
    exec_order: list[str] = []

    async def _spy_post_status(as_of: date | None) -> dict[str, Any]:
        # Verify at the moment post-status hook runs on 2026-03-15, active_id is ALREADY ended!
        t_doc = await Tenancy.get(PydanticObjectId(active_id))
        assert t_doc is not None
        exec_order.append(f"post_status:{as_of}:{t_doc.status.value}")
        return {"ok": True}

    scheduler.register_daily_job("spy_rent", _spy_post_status, order=20)
    try:
        # 2026-03-10: neither transition fires
        with freeze_date(date(2026, 3, 10)):
            s1 = await status_job.run_status_transitions()
            assert s1.activated_count == 0
            assert s1.ended_count == 0

        # 2026-03-15: scheduled end transitions active_id -> ended BEFORE spy_rent runs
        with freeze_date(date(2026, 3, 15)):
            daily = await scheduler.run_daily_jobs()
            assert daily["status_transitions"]["ended_count"] == 1
            assert daily["status_transitions"]["ended_ids"] == [active_id]
            assert ended_calls == [(active_id, LastPeriodMode.PRORATED)]
            assert exec_order == ["post_status:2026-03-15:ended"]

            # Unit is now vacant!
            u_vac = await async_client.get(
                f"/api/v1/units/{unit['id']}", headers=auth_headers
            )
            assert u_vac.json()["occupancy"] == "vacant"

            # Re-running status_job is idempotent
            s_idem = await status_job.run_status_transitions()
            assert s_idem.ended_count == 0

        # 2026-03-20: upcoming tenancy promotes to active!
        with freeze_date(date(2026, 3, 20)):
            s2 = await status_job.run_status_transitions()
            assert s2.activated_count == 1
            assert s2.activated_ids == [up_id]

            u_occ = await async_client.get(
                f"/api/v1/units/{unit['id']}", headers=auth_headers
            )
            assert u_occ.json()["occupancy"] == "occupied"
            assert u_occ.json()["current_tenancy"]["tenancy_id"] == up_id
            assert u_occ.json()["current_tenancy"]["tenant_name"] == "Future Tenant"

        # History endpoints: /units/{id}/tenancies & /tenants/{id}/tenancies newest first
        unit_hist = await async_client.get(
            f"/api/v1/units/{unit['id']}/tenancies", headers=auth_headers
        )
        assert unit_hist.status_code == 200
        hist_items = unit_hist.json()["items"]
        assert [i["id"] for i in hist_items] == [up_id, active_id]
        assert hist_items[0]["unit_summary"]["property_name"] == "Cedar Residency"
        assert hist_items[0]["tenant_summary"]["full_name"] == "Future Tenant"

        tenant_hist = await async_client.get(
            f"/api/v1/tenants/{t_old['id']}/tenancies", headers=auth_headers
        )
        assert tenant_hist.status_code == 200
        assert [i["id"] for i in tenant_hist.json()["items"]] == [active_id]
    finally:
        tenancies_service.register_on_tenancy_ended(None)
        scheduler._daily_jobs.pop("spy_rent", None)  # noqa: SLF001


@pytest.mark.asyncio
async def test_deposit_end_guard_m6_helpers_documents_ref_and_cross_owner_404(
    async_client: AsyncClient,
    auth_headers: dict[str, str],
    second_owner_headers: dict[str, str],
    owner: Any,
    freeze_date: Callable[[date | str], AbstractContextManager[None]],
) -> None:
    freeze_date(date(2026, 2, 1))

    prop = await create_property(
        owner.id, name="Owner1 Prop", client=async_client, headers=auth_headers
    )
    unit = await create_unit(
        owner.id, prop["id"], name="1A", client=async_client, headers=auth_headers
    )
    tenant = await create_tenant(
        owner.id,
        full_name="Owner1 Tenant",
        id_number="998877665544",
        client=async_client,
        headers=auth_headers,
    )
    tenancy_res = await async_client.post(
        "/api/v1/tenancies",
        json={
            "unit_id": unit["id"],
            "tenant_id": tenant["id"],
            "start_date": "2026-01-01",
            "agreed_rent_paise": 1_500_000,
            "billing_day": 1,
            "first_period_mode": "full",
        },
        headers=auth_headers,
    )
    assert tenancy_res.status_code == 201
    tid = tenancy_res.json()["id"]

    # Document ref checkers accept owner's tenant & tenancy, reject second_owner with 404
    set_storage_backend(InMemoryStorageBackend())
    try:
        up_tenant_doc = await async_client.post(
            "/api/v1/documents/upload-url",
            json={
                "ref": {"kind": "tenant", "id": tenant["id"]},
                "category": "aadhaar",
                "file_name": "aadhaar.pdf",
                "content_type": "application/pdf",
                "size_bytes": 1024,
            },
            headers=auth_headers,
        )
        assert up_tenant_doc.status_code == 200
        up_tenancy_doc = await async_client.post(
            "/api/v1/documents/upload-url",
            json={
                "ref": {"kind": "tenancy", "id": tid},
                "category": "agreement",
                "file_name": "lease.pdf",
                "content_type": "application/pdf",
                "size_bytes": 1024,
            },
            headers=auth_headers,
        )
        assert up_tenancy_doc.status_code == 200
        assert (
            await async_client.post(
                "/api/v1/documents/upload-url",
                json={
                    "ref": {"kind": "tenant", "id": tenant["id"]},
                    "category": "aadhaar",
                    "file_name": "aadhaar.pdf",
                    "content_type": "application/pdf",
                    "size_bytes": 1024,
                },
                headers=second_owner_headers,
            )
        ).status_code == 404
        assert (
            await async_client.post(
                "/api/v1/documents/upload-url",
                json={
                    "ref": {"kind": "tenancy", "id": tid},
                    "category": "agreement",
                    "file_name": "lease.pdf",
                    "content_type": "application/pdf",
                    "size_bytes": 1024,
                },
                headers=second_owner_headers,
            )
        ).status_code == 404
    finally:
        reset_storage_backend()

    # Cross-owner 404 across all tenant & tenancy endpoints
    for method, url, body in [
        ("GET", f"/api/v1/tenants/{tenant['id']}", None),
        ("PATCH", f"/api/v1/tenants/{tenant['id']}", {"full_name": "Hack"}),
        ("POST", f"/api/v1/tenants/{tenant['id']}/archive", None),
        ("POST", f"/api/v1/tenants/{tenant['id']}/unarchive", None),
        ("DELETE", f"/api/v1/tenants/{tenant['id']}", None),
        ("GET", f"/api/v1/tenants/{tenant['id']}/tenancies", None),
        ("GET", f"/api/v1/tenancies/{tid}", None),
        ("PATCH", f"/api/v1/tenancies/{tid}", {"grace_days": 1}),
        (
            "POST",
            f"/api/v1/tenancies/{tid}/rent-revisions",
            {"effective_from": "2026-03-01", "amount_paise": 1_600_000},
        ),
        ("DELETE", f"/api/v1/tenancies/{tid}/rent-revisions/0", None),
        (
            "POST",
            f"/api/v1/tenancies/{tid}/end",
            {"end_date": "2026-02-01", "last_period_mode": "full"},
        ),
        ("GET", f"/api/v1/units/{unit['id']}/tenancies", None),
    ]:
        resp = await async_client.request(
            method, url, json=body, headers=second_owner_headers
        )
        assert resp.status_code == 404, f"{method} {url} returned {resp.status_code}"

    # Second owner cannot create tenancy referencing Owner1's unit or tenant
    assert (
        await async_client.post(
            "/api/v1/tenancies",
            json={
                "unit_id": unit["id"],
                "tenant_id": tenant["id"],
                "start_date": "2026-02-01",
                "agreed_rent_paise": 1_500_000,
                "billing_day": 1,
                "first_period_mode": "full",
            },
            headers=second_owner_headers,
        )
    ).status_code == 404

    # M6-BE helper: set_deposit with received_on blocks basic /end (409 settlement_invalid)
    await tenancies_service.set_deposit(
        owner.id,
        owner.id,
        tid,
        amount_paise=3_000_000,
        received_on=date(2026, 1, 2),
    )
    end_blocked = await async_client.post(
        f"/api/v1/tenancies/{tid}/end",
        json={"end_date": "2026-02-01", "last_period_mode": "prorated"},
        headers=auth_headers,
    )
    assert end_blocked.status_code == 409
    assert end_blocked.json()["error"]["code"] == "settlement_invalid"

    # M6-BE helper: set_settlement_and_end transitions tenancy to ENDED & records settlement
    settled = await tenancies_service.set_settlement_and_end(
        owner.id,
        owner.id,
        tid,
        end_date=date(2026, 2, 1),
        deductions=[SettlementDeduction(reason="Painting", amount_paise=300_000)],
        applied_to_dues_paise=0,
        refund_paise=2_700_000,
        refunded_on=date(2026, 2, 1),
    )
    assert settled.status == TenancyStatus.ENDED
    assert settled.settlement is not None
    assert settled.settlement.refund_paise == 2_700_000
    assert (
        await async_client.get(f"/api/v1/tenancies/{tid}", headers=auth_headers)
    ).json()["status"] == "ended"


@pytest.mark.asyncio
async def test_status_job_catchup_back_to_back_and_detail_inside_transaction(
    async_client: AsyncClient,
    auth_headers: dict[str, str],
    owner: Any,
    freeze_date: Callable[[date | str], AbstractContextManager[None]],
) -> None:
    """Regression: active->ended must run before upcoming->active on catch-up,
    and get_tenancy_detail inside an active transaction must not share a session
    across concurrent asyncio.gather tasks.
    """
    freeze_date(date(2026, 3, 1))

    prop = await create_property(
        owner.id, name="Turnover Heights", client=async_client, headers=auth_headers
    )
    unit = await create_unit(
        owner.id, prop["id"], name="C1", client=async_client, headers=auth_headers
    )
    t_out = await create_tenant(
        owner.id, full_name="Outgoing Tenant", client=async_client, headers=auth_headers
    )
    t_in = await create_tenant(
        owner.id, full_name="Incoming Tenant", client=async_client, headers=auth_headers
    )

    out_res = await async_client.post(
        "/api/v1/tenancies",
        json={
            "unit_id": unit["id"],
            "tenant_id": t_out["id"],
            "start_date": "2026-02-01",
            "agreed_rent_paise": 1_800_000,
            "billing_day": 1,
            "first_period_mode": "full",
        },
        headers=auth_headers,
    )
    assert out_res.status_code == 201
    out_id = out_res.json()["id"]

    # Schedule move-out on 2026-03-15 and an upcoming tenancy starting 2026-03-16
    assert (
        await async_client.post(
            f"/api/v1/tenancies/{out_id}/end",
            json={"end_date": "2026-03-15", "last_period_mode": "prorated"},
            headers=auth_headers,
        )
    ).status_code == 200

    in_res = await async_client.post(
        "/api/v1/tenancies",
        json={
            "unit_id": unit["id"],
            "tenant_id": t_in["id"],
            "start_date": "2026-03-16",
            "agreed_rent_paise": 2_000_000,
            "billing_day": 16,
            "first_period_mode": "full",
        },
        headers=auth_headers,
    )
    assert in_res.status_code == 201
    in_id = in_res.json()["id"]
    assert in_res.json()["status"] == "upcoming"

    # Single catch-up run on 2026-03-20 when BOTH end_date and start_date are <= today
    with freeze_date(date(2026, 3, 20)):
        summary = await status_job.run_status_transitions()
        assert summary.ended_count == 1
        assert summary.ended_ids == [out_id]
        assert summary.activated_count == 1
        assert summary.activated_ids == [in_id]

        u_read = await async_client.get(
            f"/api/v1/units/{unit['id']}", headers=auth_headers
        )
        assert u_read.status_code == 200
        assert u_read.json()["occupancy"] == "occupied"
        assert u_read.json()["current_tenancy"]["tenancy_id"] == in_id
        assert u_read.json()["current_tenancy"]["tenant_name"] == "Incoming Tenant"

    # Calling get_tenancy_detail inside an active transaction must work cleanly
    async with transaction():
        detail = await tenancies_service.get_tenancy_detail(
            owner_id=owner.id,
            tenancy_id=in_id,
        )
        assert detail.id == in_id
        assert detail.unit_summary is not None
        assert detail.unit_summary.property_name == "Turnover Heights"
        assert detail.tenant_summary is not None
        assert detail.tenant_summary.full_name == "Incoming Tenant"
