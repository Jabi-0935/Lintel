"""Wave 2 integration tests for Properties and Units modules (P2-BE-01..04)."""

from __future__ import annotations

import os
import sys
from collections.abc import AsyncIterator, Sequence
from pathlib import Path

import pytest
import pytest_asyncio
from beanie import PydanticObjectId
from httpx import ASGITransport, AsyncClient

BACKEND_DIR = Path(__file__).resolve().parents[2]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("MONGODB_URI", "mongodb://localhost:27017/?replicaSet=rs0")
os.environ.setdefault("MONGODB_DB", "house_test_m2be")
os.environ.setdefault("JWT_SECRET", "test-jwt-secret-key-with-more-than-32-characters")
os.environ.setdefault(
    "ID_ENCRYPTION_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
)
os.environ.setdefault("EMAIL_PROVIDER", "console")
os.environ.setdefault("INTERNAL_JOB_SECRET", "test-internal-job-secret-1234")

from app.core.config import get_settings  # noqa: E402
from app.core.db import close_db, init_db, register_document_models  # noqa: E402
from app.core.security import rate_limiter  # noqa: E402
from app.main import DOCUMENT_MODELS, create_app  # noqa: E402
from app.modules.units import service as units_service  # noqa: E402
from app.modules.units.schemas import CurrentTenancySummary  # noqa: E402


@pytest_asyncio.fixture
async def app_client() -> AsyncIterator[AsyncClient]:
    """Initialize Beanie against real Mongo RS, yield AsyncClient, and clean DB."""
    get_settings.cache_clear()
    settings = get_settings()
    rate_limiter.clear()
    units_service.register_occupancy_provider(None)
    units_service.register_unit_in_use_checker(None)
    units_service.register_active_tenancy_checker(None)

    register_document_models(DOCUMENT_MODELS)
    db = await init_db(
        models=DOCUMENT_MODELS,
        mongodb_uri=settings.mongodb_uri,
        mongodb_db=settings.mongodb_db,
    )
    for col in await db.list_collection_names():
        await db[col].delete_many({})

    test_app = create_app()
    transport = ASGITransport(app=test_app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        yield client

    for col in await db.list_collection_names():
        await db[col].delete_many({})
    units_service.register_occupancy_provider(None)
    units_service.register_unit_in_use_checker(None)
    units_service.register_active_tenancy_checker(None)
    rate_limiter.clear()
    await close_db()


async def _auth_headers(client: AsyncClient, email: str, name: str) -> dict[str, str]:
    res = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "StrongPassword123!",
            "name": name,
        },
    )
    assert res.status_code == 201, res.text
    token = res.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def _sample_property_payload(name: str = "Green Park Residency") -> dict[str, object]:
    return {
        "name": name,
        "type": "apartment_building",
        "address_line": "42 MG Road",
        "city": "Bengaluru",
        "state": "Karnataka",
        "pincode": "560001",
        "notes": "Corner plot",
        "utility_connections": [
            {
                "type": "electricity",
                "consumer_number": "BESCOM-100",
                "meter_number": "MTR-01",
                "provider": "BESCOM",
            },
            {
                "type": "water",
                "consumer_number": "BWSSB-200",
                "provider": "BWSSB",
            },
        ],
    }


@pytest.mark.asyncio
async def test_properties_crud_validation_archive_delete_and_audit(
    app_client: AsyncClient,
) -> None:
    headers = await _auth_headers(app_client, "owner1@example.com", "Owner One")

    # Duplicate utility connection types -> 422 validation_error
    bad_util = _sample_property_payload("Bad Util Building")
    bad_util["utility_connections"] = [
        {"type": "electricity", "consumer_number": "E1"},
        {"type": "electricity", "consumer_number": "E2"},
    ]
    res_bad = await app_client.post(
        "/api/v1/properties", json=bad_util, headers=headers
    )
    assert res_bad.status_code == 422
    assert res_bad.json()["error"]["code"] == "validation_error"

    # Extra field & $ operator rejected -> 422
    res_extra = await app_client.post(
        "/api/v1/properties",
        json={**_sample_property_payload("Extra"), "evil": "x"},
        headers=headers,
    )
    assert res_extra.status_code == 422

    # Create properties for search + cursor pagination
    p1 = await app_client.post(
        "/api/v1/properties",
        json=_sample_property_payload("Alpha Towers"),
        headers=headers,
    )
    assert p1.status_code == 201
    p1_data = p1.json()
    assert p1_data["unit_count"] == 0
    assert p1_data["occupied_count"] == 0
    assert len(p1_data["utility_connections"]) == 2

    p2 = await app_client.post(
        "/api/v1/properties",
        json={
            **_sample_property_payload("Beta Villa"),
            "type": "villa",
            "city": "Mysuru",
            "utility_connections": [],
        },
        headers=headers,
    )
    assert p2.status_code == 201

    p3 = await app_client.post(
        "/api/v1/properties",
        json={
            **_sample_property_payload("Gamma House"),
            "type": "independent_house",
        },
        headers=headers,
    )
    assert p3.status_code == 201

    # Duplicate active property name -> 409 property_name_taken
    dup = await app_client.post(
        "/api/v1/properties",
        json=_sample_property_payload("Alpha Towers"),
        headers=headers,
    )
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "property_name_taken"

    # List with cursor pagination (sorted by name asc)
    page1 = await app_client.get("/api/v1/properties?limit=2", headers=headers)
    assert page1.status_code == 200
    assert [item["name"] for item in page1.json()["items"]] == [
        "Alpha Towers",
        "Beta Villa",
    ]
    assert page1.json()["next_cursor"] is not None

    page2 = await app_client.get(
        f"/api/v1/properties?limit=2&cursor={page1.json()['next_cursor']}",
        headers=headers,
    )
    assert page2.status_code == 200
    assert [item["name"] for item in page2.json()["items"]] == ["Gamma House"]
    assert page2.json()["next_cursor"] is None

    # Search q
    search = await app_client.get("/api/v1/properties?q=mysuru", headers=headers)
    assert search.status_code == 200
    assert [item["name"] for item in search.json()["items"]] == ["Beta Villa"]

    # GET detail + PATCH (including clearing notes, rejecting null required field)
    p1_id = p1_data["id"]
    detail = await app_client.get(f"/api/v1/properties/{p1_id}", headers=headers)
    assert detail.status_code == 200
    assert detail.json()["name"] == "Alpha Towers"

    bad_patch = await app_client.patch(
        f"/api/v1/properties/{p1_id}",
        json={"name": None},
        headers=headers,
    )
    assert bad_patch.status_code == 422

    # Renaming property to another active property's name -> 409 property_name_taken
    dup_patch = await app_client.patch(
        f"/api/v1/properties/{p1_id}",
        json={"name": "Beta Villa"},
        headers=headers,
    )
    assert dup_patch.status_code == 409
    assert dup_patch.json()["error"]["code"] == "property_name_taken"

    patched = await app_client.patch(
        f"/api/v1/properties/{p1_id}",
        json={"name": "Alpha Towers Renamed", "notes": None},
        headers=headers,
    )
    assert patched.status_code == 200
    assert patched.json()["name"] == "Alpha Towers Renamed"
    assert patched.json()["notes"] is None

    # Archive property -> hidden from default list, shown with include_archived=true
    archived = await app_client.post(
        f"/api/v1/properties/{p1_id}/archive", headers=headers
    )
    assert archived.status_code == 200
    assert archived.json()["archived_at"] is not None

    active_list = await app_client.get("/api/v1/properties", headers=headers)
    assert len(active_list.json()["items"]) == 2

    all_list = await app_client.get(
        "/api/v1/properties?include_archived=true", headers=headers
    )
    assert len(all_list.json()["items"]) == 3

    # Creating a new active property with archived name succeeds; unarchiving old one then conflicts!
    reuse_name = await app_client.post(
        "/api/v1/properties",
        json=_sample_property_payload("Alpha Towers Renamed"),
        headers=headers,
    )
    assert reuse_name.status_code == 201

    unarchive_conflict = await app_client.post(
        f"/api/v1/properties/{p1_id}/unarchive", headers=headers
    )
    assert unarchive_conflict.status_code == 409
    assert unarchive_conflict.json()["error"]["code"] == "property_name_taken"

    # Unarchive Beta Villa after archiving it
    b_id = p2.json()["id"]
    await app_client.post(f"/api/v1/properties/{b_id}/archive", headers=headers)
    unarchived = await app_client.post(
        f"/api/v1/properties/{b_id}/unarchive", headers=headers
    )
    assert unarchived.status_code == 200
    assert unarchived.json()["archived_at"] is None

    # Delete unused property succeeds; fetching afterward returns 404
    g_id = p3.json()["id"]
    deleted = await app_client.delete(f"/api/v1/properties/{g_id}", headers=headers)
    assert deleted.status_code == 200
    assert deleted.json() == {"ok": True}

    after_del = await app_client.get(f"/api/v1/properties/{g_id}", headers=headers)
    assert after_del.status_code == 404

    # Audit logs recorded for create, update, archive, delete
    logs_p1 = await app_client.get(
        f"/api/v1/audit-logs?entity_type=property&entity_id={p1_id}",
        headers=headers,
    )
    assert logs_p1.status_code == 200
    actions_p1 = [entry["action"] for entry in logs_p1.json()["items"]]
    assert set(actions_p1) == {"create", "update", "archive"}

    logs_g = await app_client.get(
        f"/api/v1/audit-logs?entity_type=property&entity_id={g_id}",
        headers=headers,
    )
    assert logs_g.status_code == 200
    actions_g = [entry["action"] for entry in logs_g.json()["items"]]
    assert "delete" in actions_g


@pytest.mark.asyncio
async def test_units_crud_bulk_filters_occupancy_hooks_and_guards(
    app_client: AsyncClient,
) -> None:
    headers = await _auth_headers(app_client, "units.owner@example.com", "Units Owner")

    prop_res = await app_client.post(
        "/api/v1/properties",
        json=_sample_property_payload("Sunrise Apartments"),
        headers=headers,
    )
    assert prop_res.status_code == 201
    prop_id = prop_res.json()["id"]

    # Reject non-int rent and duplicate utility types (422)
    bad_rent = await app_client.post(
        f"/api/v1/properties/{prop_id}/units",
        json={"name": "101", "listed_rent_paise": 12500.5},
        headers=headers,
    )
    assert bad_rent.status_code == 422

    bad_util = await app_client.post(
        f"/api/v1/properties/{prop_id}/units",
        json={
            "name": "101",
            "listed_rent_paise": 1500000,
            "utility_connections": [
                {"type": "water", "meter_number": "W1"},
                {"type": "water", "meter_number": "W2"},
            ],
        },
        headers=headers,
    )
    assert bad_util.status_code == 422
    assert bad_util.json()["error"]["code"] == "validation_error"

    # Create single unit
    u1_res = await app_client.post(
        f"/api/v1/properties/{prop_id}/units",
        json={
            "name": "1A",
            "floor": "1",
            "bhk": "2BHK",
            "area_sqft": 1050,
            "listed_rent_paise": 1800000,
            "under_maintenance": False,
            "utility_connections": [
                {"type": "electricity", "meter_number": "E-1A", "provider": "BESCOM"}
            ],
        },
        headers=headers,
    )
    assert u1_res.status_code == 201
    u1 = u1_res.json()
    assert u1["occupancy"] == "vacant"
    assert u1["current_tenancy"] is None

    # Duplicate unit name in same property -> 409 unit_name_taken
    dup_u = await app_client.post(
        f"/api/v1/properties/{prop_id}/units",
        json={"name": "1A", "listed_rent_paise": 1800000},
        headers=headers,
    )
    assert dup_u.status_code == 409
    assert dup_u.json()["error"]["code"] == "unit_name_taken"

    # Bulk create atomic rollback if one name collides with existing "1A"
    bulk_conflict = await app_client.post(
        f"/api/v1/properties/{prop_id}/units/bulk",
        json={
            "names": ["1B", "1A"],
            "floor": "1",
            "bhk": "2BHK",
            "listed_rent_paise": 1800000,
        },
        headers=headers,
    )
    assert bulk_conflict.status_code == 409
    assert bulk_conflict.json()["error"]["code"] == "unit_name_taken"

    # Verify "1B" was rolled back completely
    list_after_rb = await app_client.get(
        f"/api/v1/properties/{prop_id}/units", headers=headers
    )
    assert [u["name"] for u in list_after_rb.json()["items"]] == ["1A"]

    # Bulk create valid units (under_maintenance=True for maintenance test)
    bulk_ok = await app_client.post(
        f"/api/v1/properties/{prop_id}/units/bulk",
        json={
            "names": ["2A", "2B", "3A"],
            "floor": "2",
            "bhk": "3BHK",
            "listed_rent_paise": 2500000,
            "under_maintenance": True,
        },
        headers=headers,
    )
    assert bulk_ok.status_code == 201
    created_bulk = bulk_ok.json()["items"]
    assert [u["name"] for u in created_bulk] == ["2A", "2B", "3A"]
    assert all(u["occupancy"] == "maintenance" for u in created_bulk)

    u2a_id = created_bulk[0]["id"]
    u2b_id = created_bulk[1]["id"]
    u3a_id = created_bulk[2]["id"]

    # Clear under_maintenance on 3A so we have vacant (1A, 3A) & maintenance (2A, 2B)
    patch_3a = await app_client.patch(
        f"/api/v1/units/{u3a_id}",
        json={"under_maintenance": False, "listed_rent_paise": 2600000},
        headers=headers,
    )
    assert patch_3a.status_code == 200
    assert patch_3a.json()["occupancy"] == "vacant"
    assert patch_3a.json()["listed_rent_paise"] == 2600000

    # Renaming unit to existing active unit name -> 409 unit_name_taken
    dup_patch_u = await app_client.patch(
        f"/api/v1/units/{u3a_id}",
        json={"name": "1A"},
        headers=headers,
    )
    assert dup_patch_u.status_code == 409
    assert dup_patch_u.json()["error"]["code"] == "unit_name_taken"

    # Register Wave 3 style tenancy hooks in memory for unit 2A (occupied)
    occupied_oid = PydanticObjectId(u2a_id)
    tenancy_oid = str(PydanticObjectId())

    async def _fake_occupancy_provider(
        _owner_id: PydanticObjectId,
        unit_ids: Sequence[PydanticObjectId],
    ) -> dict[PydanticObjectId, CurrentTenancySummary]:
        if occupied_oid in unit_ids:
            return {
                occupied_oid: CurrentTenancySummary(
                    tenancy_id=tenancy_oid,
                    tenant_name="Ravi Kumar",
                    agreed_rent_paise=2500000,
                )
            }
        return {}

    async def _fake_active_checker(
        _owner_id: PydanticObjectId,
        unit_ids: Sequence[PydanticObjectId],
    ) -> bool:
        return occupied_oid in unit_ids

    async def _fake_in_use_checker(
        _owner_id: PydanticObjectId,
        unit_id: PydanticObjectId,
    ) -> bool:
        return unit_id == occupied_oid

    units_service.register_occupancy_provider(_fake_occupancy_provider)
    units_service.register_active_tenancy_checker(_fake_active_checker)
    units_service.register_unit_in_use_checker(_fake_in_use_checker)

    # Property counts reflect 4 units, 1 occupied
    prop_detail = await app_client.get(f"/api/v1/properties/{prop_id}", headers=headers)
    assert prop_detail.status_code == 200
    assert prop_detail.json()["unit_count"] == 4
    assert prop_detail.json()["occupied_count"] == 1

    # Derived occupancy on unit detail (occupied overrides under_maintenance!)
    u2a_detail = await app_client.get(f"/api/v1/units/{u2a_id}", headers=headers)
    assert u2a_detail.status_code == 200
    assert u2a_detail.json()["occupancy"] == "occupied"
    assert u2a_detail.json()["current_tenancy"]["tenant_name"] == "Ravi Kumar"
    assert u2a_detail.json()["current_tenancy"]["agreed_rent_paise"] == 2500000

    # Filter /units by occupancy & cursor pagination
    occ_list = await app_client.get("/api/v1/units?occupancy=occupied", headers=headers)
    assert occ_list.status_code == 200
    assert [u["name"] for u in occ_list.json()["items"]] == ["2A"]

    maint_list = await app_client.get(
        "/api/v1/units?occupancy=maintenance", headers=headers
    )
    assert maint_list.status_code == 200
    assert [u["name"] for u in maint_list.json()["items"]] == ["2B"]

    vac_p1 = await app_client.get(
        "/api/v1/units?occupancy=vacant&limit=1", headers=headers
    )
    assert vac_p1.status_code == 200
    assert [u["name"] for u in vac_p1.json()["items"]] == ["1A"]
    assert vac_p1.json()["next_cursor"] is not None

    vac_p2 = await app_client.get(
        f"/api/v1/units?occupancy=vacant&limit=1&cursor={vac_p1.json()['next_cursor']}",
        headers=headers,
    )
    assert vac_p2.status_code == 200
    assert [u["name"] for u in vac_p2.json()["items"]] == ["3A"]
    assert vac_p2.json()["next_cursor"] is None

    # Search q on /units
    q_list = await app_client.get("/api/v1/units?q=2bhk", headers=headers)
    assert [u["name"] for u in q_list.json()["items"]] == ["1A"]

    # Archiving unit with active tenancy -> 409 unit_has_active_tenancy
    arch_occ_unit = await app_client.post(
        f"/api/v1/units/{u2a_id}/archive", headers=headers
    )
    assert arch_occ_unit.status_code == 409
    assert arch_occ_unit.json()["error"]["code"] == "unit_has_active_tenancy"

    # Archiving property while any unit has active tenancy -> 409 unit_has_active_tenancy
    arch_prop_blocked = await app_client.post(
        f"/api/v1/properties/{prop_id}/archive", headers=headers
    )
    assert arch_prop_blocked.status_code == 409
    assert arch_prop_blocked.json()["error"]["code"] == "unit_has_active_tenancy"

    # Deleting unit in use -> 409 entity_in_use
    del_in_use_unit = await app_client.delete(
        f"/api/v1/units/{u2a_id}", headers=headers
    )
    assert del_in_use_unit.status_code == 409
    assert del_in_use_unit.json()["error"]["code"] == "entity_in_use"

    # Deleting property with units (even if archived) -> 409 entity_in_use
    del_prop_in_use = await app_client.delete(
        f"/api/v1/properties/{prop_id}", headers=headers
    )
    assert del_prop_in_use.status_code == 409
    assert del_prop_in_use.json()["error"]["code"] == "entity_in_use"

    # Archive & unarchive unused unit (2B)
    arch_2b = await app_client.post(f"/api/v1/units/{u2b_id}/archive", headers=headers)
    assert arch_2b.status_code == 200
    assert arch_2b.json()["archived_at"] is not None

    unarch_2b = await app_client.post(
        f"/api/v1/units/{u2b_id}/unarchive", headers=headers
    )
    assert unarch_2b.status_code == 200
    assert unarch_2b.json()["archived_at"] is None

    # Archive 2B again, create another active "2B", then unarchive -> 409 unit_name_taken
    await app_client.post(f"/api/v1/units/{u2b_id}/archive", headers=headers)
    recreated_2b = await app_client.post(
        f"/api/v1/properties/{prop_id}/units",
        json={"name": "2B", "listed_rent_paise": 2500000},
        headers=headers,
    )
    assert recreated_2b.status_code == 201
    unarch_2b_conflict = await app_client.post(
        f"/api/v1/units/{u2b_id}/unarchive", headers=headers
    )
    assert unarch_2b_conflict.status_code == 409
    assert unarch_2b_conflict.json()["error"]["code"] == "unit_name_taken"
    await app_client.delete(
        f"/api/v1/units/{recreated_2b.json()['id']}", headers=headers
    )
    await app_client.post(f"/api/v1/units/{u2b_id}/unarchive", headers=headers)

    # Delete unused unit (3A) succeeds
    del_3a = await app_client.delete(f"/api/v1/units/{u3a_id}", headers=headers)
    assert del_3a.status_code == 200
    assert del_3a.json() == {"ok": True}

    # Clear active tenancy hook (simulating tenancy ended) -> property archive succeeds & hides units!
    units_service.register_active_tenancy_checker(None)
    units_service.register_occupancy_provider(None)

    arch_prop_ok = await app_client.post(
        f"/api/v1/properties/{prop_id}/archive", headers=headers
    )
    assert arch_prop_ok.status_code == 200
    assert arch_prop_ok.json()["archived_at"] is not None

    # Units hidden from default /units and /properties/{id}/units without mutating unit.archived_at
    hidden_all = await app_client.get("/api/v1/units", headers=headers)
    assert hidden_all.status_code == 200
    assert hidden_all.json()["items"] == []

    hidden_prop = await app_client.get(
        f"/api/v1/properties/{prop_id}/units", headers=headers
    )
    assert hidden_prop.status_code == 200
    assert hidden_prop.json()["items"] == []

    # Shown when include_archived=true, with property_archived=True and unit.archived_at=None
    shown_all = await app_client.get(
        "/api/v1/units?include_archived=true", headers=headers
    )
    assert len(shown_all.json()["items"]) == 3
    assert all(u["property_archived"] is True for u in shown_all.json()["items"])
    assert all(u["archived_at"] is None for u in shown_all.json()["items"])

    # Cannot add new unit to archived property -> 409 conflict
    add_to_arch = await app_client.post(
        f"/api/v1/properties/{prop_id}/units",
        json={"name": "4A", "listed_rent_paise": 1500000},
        headers=headers,
    )
    assert add_to_arch.status_code == 409

    # Audit logs exist for unit mutations
    logs_unit = await app_client.get(
        f"/api/v1/audit-logs?entity_type=unit&entity_id={u2b_id}",
        headers=headers,
    )
    assert logs_unit.status_code == 200
    assert {e["action"] for e in logs_unit.json()["items"]} == {
        "create",
        "archive",
        "update",
    }


@pytest.mark.asyncio
async def test_archive_rechecks_active_tenancy_inside_transaction(
    app_client: AsyncClient,
) -> None:
    headers = await _auth_headers(app_client, "toctou@example.com", "TOCTOU Owner")
    prop_res = await app_client.post(
        "/api/v1/properties",
        json=_sample_property_payload("TOCTOU Building"),
        headers=headers,
    )
    assert prop_res.status_code == 201
    prop_id = prop_res.json()["id"]

    unit_res = await app_client.post(
        f"/api/v1/properties/{prop_id}/units",
        json={"name": "T1", "listed_rent_paise": 1500000},
        headers=headers,
    )
    assert unit_res.status_code == 201
    unit_id = unit_res.json()["id"]

    # Simulate a race: first pre-check returns False, in-transaction re-check returns True
    unit_calls = 0

    async def _racy_checker(
        _owner_id: PydanticObjectId,
        _unit_ids: Sequence[PydanticObjectId],
    ) -> bool:
        nonlocal unit_calls
        unit_calls += 1
        return unit_calls >= 2

    units_service.register_active_tenancy_checker(_racy_checker)
    res_unit = await app_client.post(
        f"/api/v1/units/{unit_id}/archive", headers=headers
    )
    assert res_unit.status_code == 409
    assert res_unit.json()["error"]["code"] == "unit_has_active_tenancy"
    assert unit_calls == 2

    unit_detail = await app_client.get(f"/api/v1/units/{unit_id}", headers=headers)
    assert unit_detail.json()["archived_at"] is None

    prop_calls = 0

    async def _racy_prop_checker(
        _owner_id: PydanticObjectId,
        _unit_ids: Sequence[PydanticObjectId],
    ) -> bool:
        nonlocal prop_calls
        prop_calls += 1
        return prop_calls >= 2

    units_service.register_active_tenancy_checker(_racy_prop_checker)
    res_prop = await app_client.post(
        f"/api/v1/properties/{prop_id}/archive", headers=headers
    )
    assert res_prop.status_code == 409
    assert res_prop.json()["error"]["code"] == "unit_has_active_tenancy"
    assert prop_calls == 2

    prop_detail = await app_client.get(f"/api/v1/properties/{prop_id}", headers=headers)
    assert prop_detail.json()["archived_at"] is None


@pytest.mark.asyncio
async def test_cross_owner_isolation_returns_404(app_client: AsyncClient) -> None:
    headers_a = await _auth_headers(app_client, "ownera@example.com", "Owner A")
    headers_b = await _auth_headers(app_client, "ownerb@example.com", "Owner B")

    prop_a = await app_client.post(
        "/api/v1/properties",
        json=_sample_property_payload("Shared Name"),
        headers=headers_a,
    )
    assert prop_a.status_code == 201
    prop_a_id = prop_a.json()["id"]

    # Owner B CAN create a property with the same name
    prop_b = await app_client.post(
        "/api/v1/properties",
        json=_sample_property_payload("Shared Name"),
        headers=headers_b,
    )
    assert prop_b.status_code == 201

    unit_a = await app_client.post(
        f"/api/v1/properties/{prop_a_id}/units",
        json={"name": "101", "listed_rent_paise": 1200000},
        headers=headers_a,
    )
    assert unit_a.status_code == 201
    unit_a_id = unit_a.json()["id"]

    # Owner B gets 404 on every Owner A property endpoint
    assert (
        await app_client.get(f"/api/v1/properties/{prop_a_id}", headers=headers_b)
    ).status_code == 404
    assert (
        await app_client.patch(
            f"/api/v1/properties/{prop_a_id}",
            json={"name": "Hacked"},
            headers=headers_b,
        )
    ).status_code == 404
    assert (
        await app_client.post(
            f"/api/v1/properties/{prop_a_id}/archive", headers=headers_b
        )
    ).status_code == 404
    assert (
        await app_client.post(
            f"/api/v1/properties/{prop_a_id}/unarchive", headers=headers_b
        )
    ).status_code == 404
    assert (
        await app_client.delete(f"/api/v1/properties/{prop_a_id}", headers=headers_b)
    ).status_code == 404
    assert (
        await app_client.get(f"/api/v1/properties/{prop_a_id}/units", headers=headers_b)
    ).status_code == 404
    assert (
        await app_client.post(
            f"/api/v1/properties/{prop_a_id}/units",
            json={"name": "999", "listed_rent_paise": 100000},
            headers=headers_b,
        )
    ).status_code == 404
    assert (
        await app_client.post(
            f"/api/v1/properties/{prop_a_id}/units/bulk",
            json={"names": ["998"], "listed_rent_paise": 100000},
            headers=headers_b,
        )
    ).status_code == 404

    # Owner B gets 404 on every Owner A unit endpoint
    assert (
        await app_client.get(f"/api/v1/units/{unit_a_id}", headers=headers_b)
    ).status_code == 404
    assert (
        await app_client.patch(
            f"/api/v1/units/{unit_a_id}",
            json={"name": "Hacked"},
            headers=headers_b,
        )
    ).status_code == 404
    assert (
        await app_client.post(f"/api/v1/units/{unit_a_id}/archive", headers=headers_b)
    ).status_code == 404
    assert (
        await app_client.post(f"/api/v1/units/{unit_a_id}/unarchive", headers=headers_b)
    ).status_code == 404
    assert (
        await app_client.delete(f"/api/v1/units/{unit_a_id}", headers=headers_b)
    ).status_code == 404

    # Owner B list endpoints never return Owner A's data
    list_b = await app_client.get("/api/v1/units", headers=headers_b)
    assert list_b.status_code == 200
    assert list_b.json()["items"] == []

    list_b_filter = await app_client.get(
        f"/api/v1/units?property_id={prop_a_id}", headers=headers_b
    )
    assert list_b_filter.status_code == 200
    assert list_b_filter.json()["items"] == []
