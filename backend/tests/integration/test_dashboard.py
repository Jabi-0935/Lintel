"""Integration, consistency (Hypothesis), isolation, and performance tests for Dashboard (P8-BE-01..06)."""

from __future__ import annotations

import math
import random
import statistics
import time
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from app.core.db import get_database
from app.domain.periods import FirstPeriodMode
from app.modules.billing import service as billing_service
from app.modules.billing.models import ChargeSource, ChargeType, PaymentMode
from app.modules.bills import service as bills_service
from app.modules.deposits import service as deposits_service
from app.modules.properties.schemas import PropertyType
from app.modules.tenancies.models import TenancyStatus
from beanie import PydanticObjectId
from httpx import AsyncClient
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st
from tests.factories import (
    auth_headers_for,
    create_bill,
    create_charge,
    create_owner,
    create_payment,
    create_property,
    create_tenancy,
    create_tenant,
    create_unit,
)


async def _collect_all_pages(
    client: AsyncClient,
    url: str,
    headers: dict[str, str],
    *,
    params: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    cursor: str | None = None
    while True:
        req_params = dict(params or {})
        if cursor is not None:
            req_params["cursor"] = cursor
        res = await client.get(url, params=req_params, headers=headers)
        assert res.status_code == 200, res.text
        body = res.json()
        items.extend(body["items"])
        cursor = body["next_cursor"]
        if cursor is None:
            break
    return items


@pytest.mark.asyncio
async def test_dashboard_empty_account_and_validation(
    async_client: AsyncClient,
    auth_headers: dict[str, str],
    freeze_date: Any,
) -> None:
    with freeze_date("2026-03-15"):
        res_sum = await async_client.get(
            "/api/v1/dashboard/summary", headers=auth_headers
        )
        assert res_sum.status_code == 200
        assert res_sum.json() == {
            "month": "2026-03",
            "property_id": None,
            "expected_paise": 0,
            "collected_paise": 0,
            "pending_paise": 0,
            "overdue_paise": 0,
            "credit_paise": 0,
            "occupancy": {
                "total": 0,
                "occupied": 0,
                "vacant": 0,
                "maintenance": 0,
            },
            "deposits_held_paise": 0,
            "owner_absorbed_paise": 0,
        }

        for endpoint in (
            "/api/v1/dashboard/overdue",
            "/api/v1/dashboard/who-owes",
            "/api/v1/dashboard/recent-payments",
            "/api/v1/dashboard/upcoming-dues",
            "/api/v1/dashboard/vacant-units",
        ):
            r = await async_client.get(endpoint, headers=auth_headers)
            assert r.status_code == 200, endpoint
            assert r.json()["items"] == []

        # Validation errors -> 422
        assert (
            await async_client.get(
                "/api/v1/dashboard/summary",
                params={"month": "2026-13"},
                headers=auth_headers,
            )
        ).status_code == 422
        assert (
            await async_client.get(
                "/api/v1/dashboard/summary",
                params={"property_id": "not-an-oid"},
                headers=auth_headers,
            )
        ).status_code == 422
        assert (
            await async_client.get(
                "/api/v1/dashboard/recent-payments",
                params={"limit": 51},
                headers=auth_headers,
            )
        ).status_code == 422
        assert (
            await async_client.get(
                "/api/v1/dashboard/upcoming-dues",
                params={"days": 0},
                headers=auth_headers,
            )
        ).status_code == 422
        assert (
            await async_client.get(
                "/api/v1/dashboard/overdue",
                params={"cursor": "invalid-cursor"},
                headers=auth_headers,
            )
        ).status_code == 422
        assert (
            await async_client.get(
                "/api/v1/dashboard/who-owes",
                params={"cursor": "invalid-cursor"},
                headers=auth_headers,
            )
        ).status_code == 422


@pytest.mark.asyncio
async def test_dashboard_golden_ledger_summary_occupancy_bills_deposits_and_lists(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    freeze_date: Any,
) -> None:
    assert owner.id is not None
    with freeze_date("2026-03-15"):
        # Property A: 4 units (occupied overdue, occupied credit, vacant ended, maintenance)
        prop_a = await create_property(
            owner.id, name="Sunrise Towers", client=async_client, headers=auth_headers
        )
        u_a1 = await create_unit(
            owner.id,
            prop_a["id"],
            name="A101",
            listed_rent_paise=1_000_000,
            client=async_client,
            headers=auth_headers,
        )
        u_a2 = await create_unit(
            owner.id,
            prop_a["id"],
            name="A102",
            listed_rent_paise=1_200_000,
            client=async_client,
            headers=auth_headers,
        )
        u_a3 = await create_unit(
            owner.id,
            prop_a["id"],
            name="A103",
            listed_rent_paise=1_100_000,
            client=async_client,
            headers=auth_headers,
        )
        await create_unit(
            owner.id,
            prop_a["id"],
            name="A104",
            listed_rent_paise=900_000,
            under_maintenance=True,
            client=async_client,
            headers=auth_headers,
        )
        # Archived unit in Prop A (excluded from occupancy & vacant-units)
        u_a_arch = await create_unit(
            owner.id,
            prop_a["id"],
            name="A999",
            listed_rent_paise=500_000,
            client=async_client,
            headers=auth_headers,
        )
        await async_client.post(
            f"/api/v1/units/{u_a_arch['id']}/archive", headers=auth_headers
        )

        # Property B: 2 units (occupied upcoming due, vacant never leased)
        prop_b = await create_property(
            owner.id, name="Banyan Villa", client=async_client, headers=auth_headers
        )
        u_b1 = await create_unit(
            owner.id,
            prop_b["id"],
            name="B201",
            listed_rent_paise=2_000_000,
            client=async_client,
            headers=auth_headers,
        )
        u_b2 = await create_unit(
            owner.id,
            prop_b["id"],
            name="B202",
            listed_rent_paise=1_800_000,
            client=async_client,
            headers=auth_headers,
        )

        # Archived property with a unit (excluded from occupancy & vacant-units)
        prop_arch = await create_property(
            owner.id, name="Old Shed", client=async_client, headers=auth_headers
        )
        await create_unit(
            owner.id,
            prop_arch["id"],
            name="S1",
            listed_rent_paise=300_000,
            client=async_client,
            headers=auth_headers,
        )
        await async_client.post(
            f"/api/v1/properties/{prop_arch['id']}/archive", headers=auth_headers
        )

        # Tenants
        t1 = await create_tenant(
            owner.id,
            full_name="Aarav Mehta",
            phone="+919800000001",
            client=async_client,
            headers=auth_headers,
        )
        t2 = await create_tenant(
            owner.id,
            full_name="Bhavna Nair",
            phone="+919800000002",
            client=async_client,
            headers=auth_headers,
        )
        t3 = await create_tenant(
            owner.id,
            full_name="Chetan Rao",
            phone="+919800000003",
            client=async_client,
            headers=auth_headers,
        )
        t_prev = await create_tenant(
            owner.id,
            full_name="Divya Sen",
            phone="+919800000004",
            client=async_client,
            headers=auth_headers,
        )

        # A103 had an ended tenancy that ended on 2026-02-15 (vacant_since)
        with freeze_date("2026-02-15"):
            ten_prev = await create_tenancy(
                owner.id,
                u_a3["id"],
                t_prev["id"],
                start_date="2026-01-01",
                agreed_rent_paise=1_100_000,
                billing_day=1,
                grace_days=0,
                client=async_client,
                headers=auth_headers,
            )
            # Pay Jan + Feb rent for ten_prev and end it on 2026-02-15
            await create_payment(
                owner.id,
                ten_prev["id"],
                amount_paise=2_200_000,
                paid_on="2026-02-01",
                mode="upi",
                client=async_client,
                headers=auth_headers,
            )
            end_res = await async_client.post(
                f"/api/v1/tenancies/{ten_prev['id']}/end",
                json={"end_date": "2026-02-15", "last_period_mode": "full"},
                headers=auth_headers,
            )
            assert end_res.status_code == 200, end_res.text

        # Tenancy 1 (A101): started 2026-01-01, billing_day=1, grace_days=3, rent=1,000,000
        # Generates Jan, Feb, Mar rent = 3 * 1,000,000 = 3,000,000
        ten1 = await create_tenancy(
            owner.id,
            u_a1["id"],
            t1["id"],
            start_date="2026-01-01",
            agreed_rent_paise=1_000_000,
            billing_day=1,
            grace_days=3,
            client=async_client,
            headers=auth_headers,
        )
        # Received deposit on ten1: 2,000,000
        await async_client.put(
            f"/api/v1/tenancies/{ten1['id']}/deposit",
            json={
                "amount_paise": 2_000_000,
                "received_on": "2026-01-01",
                "mode": "bank_transfer",
            },
            headers=auth_headers,
        )
        # Payment on ten1: 1,500,000 on 2026-02-05 -> pays Jan (1,000,000) + half of Feb (500,000)
        # Remaining on ten1: Feb (500,000 overdue since Feb 1 + 3d < Mar 15) + Mar (1,000,000 overdue since Mar 1 + 3d < Mar 15)
        await create_payment(
            owner.id,
            ten1["id"],
            amount_paise=1_500_000,
            paid_on="2026-02-05",
            mode="upi",
            reference="UTR-101",
            client=async_client,
            headers=auth_headers,
        )
        # Cancelled payment on ten1 (must NOT count in collected or recent-payments)
        cancelled_pay = await create_payment(
            owner.id,
            ten1["id"],
            amount_paise=999_000,
            paid_on="2026-03-14",
            mode="cash",
            client=async_client,
            headers=auth_headers,
        )
        await async_client.post(
            f"/api/v1/payments/{cancelled_pay['id']}/cancel",
            json={"reason": "Bounced"},
            headers=auth_headers,
        )

        # Tenancy 2 (A102): started 2026-03-01, billing_day=1, grace_days=0, rent=1,200,000
        # Overpays by 300,000 -> credit = 300,000!
        ten2 = await create_tenancy(
            owner.id,
            u_a2["id"],
            t2["id"],
            start_date="2026-03-01",
            agreed_rent_paise=1_200_000,
            billing_day=1,
            grace_days=0,
            client=async_client,
            headers=auth_headers,
        )
        # Expected deposit only (received_on=None -> NOT counted in deposits_held_paise)
        await async_client.put(
            f"/api/v1/tenancies/{ten2['id']}/deposit",
            json={"amount_paise": 2_400_000},
            headers=auth_headers,
        )
        await create_payment(
            owner.id,
            ten2["id"],
            amount_paise=1_500_000,
            paid_on="2026-03-05",
            mode="bank_transfer",
            reference="NEFT-202",
            client=async_client,
            headers=auth_headers,
        )

        # Tenancy 3 (B201): started 2026-02-18, billing_day=18, grace_days=5, rent=2,000,000
        # Charges: Feb 18 (2,000,000, overdue since Feb 18 + 5d = Feb 23 < Mar 15)
        # Next billing period starts Mar 18 (future -> not generated yet)
        ten3 = await create_tenancy(
            owner.id,
            u_b1["id"],
            t3["id"],
            start_date="2026-02-18",
            agreed_rent_paise=2_000_000,
            billing_day=18,
            grace_days=5,
            client=async_client,
            headers=auth_headers,
        )
        # Received deposit on ten3: 4,000,000
        await async_client.put(
            f"/api/v1/tenancies/{ten3['id']}/deposit",
            json={
                "amount_paise": 4_000_000,
                "received_on": "2026-02-18",
                "mode": "upi",
            },
            headers=auth_headers,
        )
        # Manual charge on ten3 due in 3 days (2026-03-18 -> NOT overdue, IS upcoming, IS due in Mar)
        await create_charge(
            owner.id,
            ten3["id"],
            charge_type="other",
            label="Parking pass Mar",
            amount_paise=150_000,
            due_date="2026-03-18",
            client=async_client,
            headers=auth_headers,
        )
        # Manual charge on ten3 due in 10 days (2026-03-25 -> outside 7d window, inside 14d window, due in Mar)
        await create_charge(
            owner.id,
            ten3["id"],
            charge_type="other",
            label="Clubhouse fee Mar",
            amount_paise=50_000,
            due_date="2026-03-25",
            client=async_client,
            headers=auth_headers,
        )
        # Cancelled charge in Mar (must be ignored)
        c_cancel = await create_charge(
            owner.id,
            ten3["id"],
            charge_type="late_fee",
            label="Mistake fee",
            amount_paise=90_000,
            due_date="2026-03-10",
            client=async_client,
            headers=auth_headers,
        )
        await async_client.post(
            f"/api/v1/charges/{c_cancel['id']}/cancel",
            json={"reason": "Waived"},
            headers=auth_headers,
        )

        # Utility bills in March 2026:
        # 1. Prop A owner_pays water bill = 250,000 (owner_absorbed = 250,000)
        await create_bill(
            owner.id,
            prop_a["id"],
            scope="property",
            utility_type="water",
            period_start="2026-03-01",
            period_end="2026-03-31",
            amount_paise=250_000,
            split_mode="owner_pays",
            client=async_client,
            headers=auth_headers,
        )
        # 2. Prop B unit B202 (vacant) bill = 80,000 -> owner_absorbed = 80,000
        await create_bill(
            owner.id,
            prop_b["id"],
            scope="unit",
            unit_id=u_b2["id"],
            utility_type="electricity",
            period_start="2026-03-01",
            period_end="2026-03-31",
            amount_paise=80_000,
            charge_tenant=True,
            client=async_client,
            headers=auth_headers,
        )
        # 3. Prop A owner_pays bill in Feb 2026 = 100,000
        await create_bill(
            owner.id,
            prop_a["id"],
            scope="property",
            utility_type="municipal",
            period_start="2026-02-01",
            period_end="2026-02-28",
            amount_paise=100_000,
            split_mode="owner_pays",
            client=async_client,
            headers=auth_headers,
        )

        # --- Check Summary (all properties, March 2026) ---
        # March expected charges:
        # - ten1 Mar rent: 1,000,000 (due 2026-03-01)
        # - ten2 Mar rent: 1,200,000 (due 2026-03-01, paid)
        # - ten3 Parking: 150,000 (due 2026-03-18)
        # - ten3 Clubhouse: 50,000 (due 2026-03-25)
        # Total expected = 2,400,000
        # March collected: ten2 payment 1,500,000 (paid 2026-03-05)
        # March pending: ten1 Mar rent (1,000,000) + ten3 Parking (150,000) + ten3 Clubhouse (50,000) = 1,200,000
        # Overdue total:
        # - ten1 Feb rent (500,000) + ten1 Mar rent (1,000,000) = 1,500,000
        # - ten3 Feb rent (2,000,000)
        # Total overdue = 3,500,000
        # Credit total: ten2 = 300,000
        # Occupancy: total 6 (A101, A102, A103, A104, B201, B202), occupied=3 (A101, A102, B201), vacant=2 (A103, B202), maintenance=1 (A104)
        # Deposits held: ten1 (2,000,000) + ten3 (4,000,000) = 6,000,000
        # Owner absorbed Mar: 250,000 + 80,000 = 330,000
        res_sum = await async_client.get(
            "/api/v1/dashboard/summary", headers=auth_headers
        )
        assert res_sum.status_code == 200, res_sum.text
        sum_data = res_sum.json()
        assert sum_data == {
            "month": "2026-03",
            "property_id": None,
            "expected_paise": 2_400_000,
            "collected_paise": 1_500_000,
            "pending_paise": 1_200_000,
            "overdue_paise": 3_500_000,
            "credit_paise": 300_000,
            "occupancy": {
                "total": 6,
                "occupied": 3,
                "vacant": 2,
                "maintenance": 1,
            },
            "deposits_held_paise": 6_000_000,
            "owner_absorbed_paise": 330_000,
        }

        # Matches billing.service.dues_summary + deposits + bills
        dues_sum = await billing_service.dues_summary(owner.id, month="2026-03")
        assert sum_data["expected_paise"] == dues_sum.expected_paise
        assert sum_data["collected_paise"] == dues_sum.collected_paise
        assert sum_data["pending_paise"] == dues_sum.pending_paise
        assert sum_data["overdue_paise"] == dues_sum.overdue_paise
        assert sum_data["credit_paise"] == dues_sum.credit_paise
        assert sum_data[
            "deposits_held_paise"
        ] == await deposits_service.deposits_held_total(owner.id)
        assert sum_data[
            "owner_absorbed_paise"
        ] == await bills_service.owner_absorbed_total(owner.id, month="2026-03")

        # --- Month Filter: February 2026 ---
        res_feb = await async_client.get(
            "/api/v1/dashboard/summary",
            params={"month": "2026-02"},
            headers=auth_headers,
        )
        assert res_feb.status_code == 200
        feb_data = res_feb.json()
        # Feb expected: ten_prev (1,100,000) + ten1 (1,000,000) + ten3 (2,000,000) = 4,100,000
        # Feb collected: ten_prev (2,200,000) + ten1 (1,500,000) = 3,700,000
        # Feb pending: ten1 (500,000) + ten3 (2,000,000) = 2,500,000
        assert feb_data["month"] == "2026-02"
        assert feb_data["expected_paise"] == 4_100_000
        assert feb_data["collected_paise"] == 3_700_000
        assert feb_data["pending_paise"] == 2_500_000
        assert feb_data["owner_absorbed_paise"] == 100_000
        assert feb_data["overdue_paise"] == 3_500_000

        # --- Property Filter: Property A ---
        res_pa = await async_client.get(
            "/api/v1/dashboard/summary",
            params={"property_id": prop_a["id"], "month": "2026-03"},
            headers=auth_headers,
        )
        assert res_pa.status_code == 200
        assert res_pa.json() == {
            "month": "2026-03",
            "property_id": prop_a["id"],
            "expected_paise": 2_200_000,
            "collected_paise": 1_500_000,
            "pending_paise": 1_000_000,
            "overdue_paise": 1_500_000,
            "credit_paise": 300_000,
            "occupancy": {"total": 4, "occupied": 2, "vacant": 1, "maintenance": 1},
            "deposits_held_paise": 2_000_000,
            "owner_absorbed_paise": 250_000,
        }

        # --- Overdue list & cursor pagination ---
        overdue_p1 = await async_client.get(
            "/api/v1/dashboard/overdue",
            params={"limit": 1},
            headers=auth_headers,
        )
        assert overdue_p1.status_code == 200
        p1_body = overdue_p1.json()
        assert len(p1_body["items"]) == 1
        assert p1_body["next_cursor"] is not None
        # Highest overdue first -> ten3 (2,000,000)
        assert p1_body["items"][0]["tenancy_id"] == ten3["id"]
        assert p1_body["items"][0]["overdue_paise"] == 2_000_000
        assert p1_body["items"][0]["outstanding_paise"] == 2_200_000
        assert p1_body["items"][0]["oldest_overdue_date"] == "2026-02-18"
        assert p1_body["items"][0]["days_overdue"] == 25
        assert p1_body["items"][0]["last_payment_date"] is None
        assert p1_body["items"][0]["tenant_phone"] == "+919800000003"
        assert p1_body["items"][0]["unit_name"] == "B201"
        assert p1_body["items"][0]["property_name"] == "Banyan Villa"

        overdue_p2 = await async_client.get(
            "/api/v1/dashboard/overdue",
            params={"limit": 1, "cursor": p1_body["next_cursor"]},
            headers=auth_headers,
        )
        assert overdue_p2.status_code == 200
        p2_body = overdue_p2.json()
        assert len(p2_body["items"]) == 1
        assert p2_body["next_cursor"] is None
        assert p2_body["items"][0]["tenancy_id"] == ten1["id"]
        assert p2_body["items"][0]["overdue_paise"] == 1_500_000
        assert p2_body["items"][0]["oldest_overdue_date"] == "2026-02-01"
        assert p2_body["items"][0]["days_overdue"] == 42
        assert p2_body["items"][0]["last_payment_date"] == "2026-02-05"

        # Oldest sort puts ten1 (2026-02-01) before ten3 (2026-02-18)
        overdue_oldest = await _collect_all_pages(
            async_client,
            "/api/v1/dashboard/overdue",
            auth_headers,
            params={"sort": "oldest_asc", "limit": 1},
        )
        assert [it["tenancy_id"] for it in overdue_oldest] == [ten1["id"], ten3["id"]]

        # --- Who-owes list & sorts ---
        who_owes_desc = await _collect_all_pages(
            async_client,
            "/api/v1/dashboard/who-owes",
            auth_headers,
            params={"sort": "outstanding_desc", "limit": 1},
        )
        assert [it["tenancy_id"] for it in who_owes_desc] == [ten3["id"], ten1["id"]]
        who_owes_asc = await _collect_all_pages(
            async_client,
            "/api/v1/dashboard/who-owes",
            auth_headers,
            params={"sort": "outstanding_asc", "limit": 1},
        )
        assert [it["tenancy_id"] for it in who_owes_asc] == [ten1["id"], ten3["id"]]
        who_owes_tenant = await _collect_all_pages(
            async_client,
            "/api/v1/dashboard/who-owes",
            auth_headers,
            params={"sort": "tenant_asc", "limit": 1},
        )
        assert [it["tenant_name"] for it in who_owes_tenant] == [
            "Aarav Mehta",
            "Chetan Rao",
        ]

        # --- Recent payments ---
        res_recent = await async_client.get(
            "/api/v1/dashboard/recent-payments",
            params={"limit": 10},
            headers=auth_headers,
        )
        assert res_recent.status_code == 200
        recent_items = res_recent.json()["items"]
        assert len(recent_items) == 3  # excludes cancelled payment
        assert recent_items[0]["tenancy_id"] == ten2["id"]
        assert recent_items[0]["paid_on"] == "2026-03-05"
        assert recent_items[0]["allocated_paise"] == 1_200_000
        assert recent_items[0]["unallocated_paise"] == 300_000
        assert recent_items[0]["tenant_name"] == "Bhavna Nair"
        assert recent_items[0]["unit_name"] == "A102"
        assert recent_items[0]["property_name"] == "Sunrise Towers"
        assert recent_items[1]["tenancy_id"] == ten1["id"]
        assert recent_items[2]["tenancy_id"] == ten_prev["id"]

        # --- Upcoming dues (7 days vs 14 days) ---
        res_up7 = await async_client.get(
            "/api/v1/dashboard/upcoming-dues",
            params={"days": 7},
            headers=auth_headers,
        )
        assert res_up7.status_code == 200
        up7 = res_up7.json()
        assert up7["days"] == 7
        assert up7["total_outstanding_paise"] == 150_000
        assert len(up7["items"]) == 1
        assert up7["items"][0]["label"] == "Parking pass Mar"
        assert up7["items"][0]["days_until_due"] == 3

        res_up14 = await async_client.get(
            "/api/v1/dashboard/upcoming-dues",
            params={"days": 14},
            headers=auth_headers,
        )
        assert res_up14.status_code == 200
        assert res_up14.json()["total_outstanding_paise"] == 200_000
        assert len(res_up14.json()["items"]) == 2

        # --- Vacant units ---
        res_vac = await async_client.get(
            "/api/v1/dashboard/vacant-units", headers=auth_headers
        )
        assert res_vac.status_code == 200
        vac_items = res_vac.json()["items"]
        assert len(vac_items) == 2
        assert vac_items[0]["unit_id"] == u_a3["id"]
        assert vac_items[0]["vacant_since"] == "2026-02-15"
        assert vac_items[0]["days_vacant"] == 28
        assert vac_items[0]["listed_rent_paise"] == 1_100_000
        assert vac_items[1]["unit_id"] == u_b2["id"]
        assert vac_items[1]["vacant_since"] is None
        assert vac_items[1]["days_vacant"] is None


@pytest.mark.asyncio
async def test_dashboard_cross_owner_404_and_isolation(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    second_owner_headers: dict[str, str],
    freeze_date: Any,
) -> None:
    assert owner.id is not None
    with freeze_date("2026-03-15"):
        prop = await create_property(
            owner.id, name="Private Building", client=async_client, headers=auth_headers
        )
        unit = await create_unit(
            owner.id, prop["id"], name="101", client=async_client, headers=auth_headers
        )
        vacant_unit = await create_unit(
            owner.id, prop["id"], name="102", client=async_client, headers=auth_headers
        )
        assert vacant_unit["id"]
        tenant = await create_tenant(
            owner.id, client=async_client, headers=auth_headers
        )
        tenancy = await create_tenancy(
            owner.id,
            unit["id"],
            tenant["id"],
            start_date="2026-01-01",
            agreed_rent_paise=1_000_000,
            client=async_client,
            headers=auth_headers,
        )
        await create_payment(
            owner.id,
            tenancy["id"],
            amount_paise=1_500_000,
            paid_on="2026-03-10",
            client=async_client,
            headers=auth_headers,
        )
        await create_charge(
            owner.id,
            tenancy["id"],
            charge_type="other",
            label="Upcoming test",
            amount_paise=20_000,
            due_date="2026-03-18",
            client=async_client,
            headers=auth_headers,
        )

        # Second owner sees zero of first owner's data
        r_sum = await async_client.get(
            "/api/v1/dashboard/summary", headers=second_owner_headers
        )
        assert r_sum.status_code == 200
        assert r_sum.json()["expected_paise"] == 0
        assert r_sum.json()["collected_paise"] == 0
        assert r_sum.json()["overdue_paise"] == 0
        assert r_sum.json()["occupancy"]["total"] == 0

        for path in (
            "/api/v1/dashboard/overdue",
            "/api/v1/dashboard/who-owes",
            "/api/v1/dashboard/recent-payments",
            "/api/v1/dashboard/upcoming-dues",
            "/api/v1/dashboard/vacant-units",
        ):
            r_empty = await async_client.get(path, headers=second_owner_headers)
            assert r_empty.status_code == 200, path
            assert r_empty.json()["items"] == []

        # Passing first owner's property_id as second owner -> 404 on every endpoint
        foreign_id = prop["id"]
        nonexistent_id = str(PydanticObjectId())
        for pid in (foreign_id, nonexistent_id):
            for path in (
                "/api/v1/dashboard/summary",
                "/api/v1/dashboard/overdue",
                "/api/v1/dashboard/who-owes",
                "/api/v1/dashboard/recent-payments",
                "/api/v1/dashboard/upcoming-dues",
                "/api/v1/dashboard/vacant-units",
            ):
                r_404 = await async_client.get(
                    path, params={"property_id": pid}, headers=second_owner_headers
                )
                assert r_404.status_code == 404, (path, pid, r_404.text)
                assert r_404.json()["error"]["code"] == "not_found"


@st.composite
def _ledger_scenario_strategy(draw: st.DrawFn) -> dict[str, Any]:
    today_date = date(2026, 4, 10)
    num_props = draw(st.integers(min_value=1, max_value=2))
    props: list[dict[str, Any]] = []
    for p_idx in range(num_props):
        num_units = draw(st.integers(min_value=1, max_value=3))
        units: list[dict[str, Any]] = []
        for u_idx in range(num_units):
            has_tenancy = draw(st.booleans())
            if not has_tenancy:
                units.append({"has_tenancy": False})
                continue
            start_offset_months = draw(st.integers(min_value=1, max_value=3))
            start_month = 4 - start_offset_months
            start_day = draw(st.sampled_from([1, 5, 15, 25]))
            start_dt = date(2026, start_month, start_day)
            grace_days = draw(st.integers(min_value=0, max_value=10))
            rent_paise = draw(st.integers(min_value=500_000, max_value=2_500_000))

            extra_charges: list[dict[str, Any]] = []
            for _ in range(draw(st.integers(min_value=0, max_value=2))):
                due_delta = draw(st.integers(min_value=-45, max_value=15))
                extra_charges.append(
                    {
                        "amount_paise": draw(
                            st.integers(min_value=10_000, max_value=300_000)
                        ),
                        "due_date": today_date + timedelta(days=due_delta),
                        "cancel": draw(st.booleans()),
                    }
                )

            payments: list[dict[str, Any]] = []
            for _ in range(draw(st.integers(min_value=0, max_value=3))):
                paid_delta = draw(st.integers(min_value=-60, max_value=0))
                payments.append(
                    {
                        "amount_paise": draw(
                            st.integers(min_value=100_000, max_value=3_500_000)
                        ),
                        "paid_on": today_date + timedelta(days=paid_delta),
                        "cancel": draw(st.booleans()),
                    }
                )

            units.append(
                {
                    "has_tenancy": True,
                    "start_date": start_dt,
                    "billing_day": start_day,
                    "grace_days": grace_days,
                    "rent_paise": rent_paise,
                    "extra_charges": extra_charges,
                    "payments": payments,
                    "key": f"p{p_idx}u{u_idx}",
                }
            )
        props.append({"units": units})
    return {"today": today_date, "props": props}


@pytest.mark.asyncio
@given(scenario=_ledger_scenario_strategy())
@settings(
    max_examples=8,
    deadline=None,
    suppress_health_check=[HealthCheck.function_scoped_fixture],
)
async def test_dashboard_consistency_property_based(
    async_client: AsyncClient,
    clean_db: Any,
    freeze_date: Any,
    scenario: dict[str, Any],
) -> None:
    """Verify dashboard summary, overdue, and who-owes match per-tenancy balances."""
    test_owner = await create_owner()
    assert test_owner.id is not None
    headers = auth_headers_for(test_owner)
    today_dt: date = scenario["today"]

    with freeze_date(today_dt):
        tenancy_ids_by_prop: dict[str, list[str]] = {}
        all_tenancy_ids: list[str] = []

        for p_idx, prop_spec in enumerate(scenario["props"]):
            prop = await create_property(
                test_owner.id,
                name=f"Prop {p_idx}",
                client=async_client,
                headers=headers,
            )
            prop_id = prop["id"]
            tenancy_ids_by_prop[prop_id] = []

            for u_idx, unit_spec in enumerate(prop_spec["units"]):
                unit = await create_unit(
                    test_owner.id,
                    prop_id,
                    name=f"U{p_idx}{u_idx}",
                    client=async_client,
                    headers=headers,
                )
                if not unit_spec["has_tenancy"]:
                    continue

                tenant = await create_tenant(
                    test_owner.id,
                    full_name=f"Tenant {p_idx}-{u_idx}",
                    client=async_client,
                    headers=headers,
                )
                ten = await create_tenancy(
                    test_owner.id,
                    unit["id"],
                    tenant["id"],
                    start_date=unit_spec["start_date"],
                    agreed_rent_paise=unit_spec["rent_paise"],
                    billing_day=unit_spec["billing_day"],
                    grace_days=unit_spec["grace_days"],
                    client=async_client,
                    headers=headers,
                )
                tid = ten["id"]
                tenancy_ids_by_prop[prop_id].append(tid)
                all_tenancy_ids.append(tid)

                for c_idx, ch_spec in enumerate(unit_spec["extra_charges"]):
                    ch = await create_charge(
                        test_owner.id,
                        tid,
                        charge_type="other",
                        label=f"Extra {c_idx}",
                        amount_paise=ch_spec["amount_paise"],
                        due_date=ch_spec["due_date"],
                        client=async_client,
                        headers=headers,
                    )
                    if ch_spec["cancel"]:
                        await async_client.post(
                            f"/api/v1/charges/{ch['id']}/cancel",
                            json={"reason": "Property test cancel"},
                            headers=headers,
                        )

                for p_spec in unit_spec["payments"]:
                    pay = await create_payment(
                        test_owner.id,
                        tid,
                        amount_paise=p_spec["amount_paise"],
                        paid_on=p_spec["paid_on"],
                        mode="upi",
                        client=async_client,
                        headers=headers,
                    )
                    if p_spec["cancel"]:
                        await async_client.post(
                            f"/api/v1/payments/{pay['id']}/cancel",
                            json={"reason": "Property test cancel"},
                            headers=headers,
                        )

        # Compute ground-truth per-tenancy balances using billing.service.tenancy_balance
        balances: dict[str, Any] = {}
        for tid in all_tenancy_ids:
            balances[tid] = await billing_service.tenancy_balance(
                test_owner.id, tid, as_of=today_dt
            )

        expected_overdue_total = sum(b.overdue_paise for b in balances.values())
        expected_outstanding_total = sum(b.outstanding for b in balances.values())
        expected_credit_total = sum(b.credit for b in balances.values())

        # Check overall summary + overdue + who-owes
        r_sum = await async_client.get("/api/v1/dashboard/summary", headers=headers)
        assert r_sum.status_code == 200
        summary = r_sum.json()
        assert summary["overdue_paise"] == expected_overdue_total
        assert summary["credit_paise"] == expected_credit_total

        dues_sum = await billing_service.dues_summary(
            test_owner.id, month=today_dt.strftime("%Y-%m"), as_of=today_dt
        )
        assert summary["expected_paise"] == dues_sum.expected_paise
        assert summary["collected_paise"] == dues_sum.collected_paise
        assert summary["pending_paise"] == dues_sum.pending_paise
        assert summary["overdue_paise"] == dues_sum.overdue_paise
        assert summary["credit_paise"] == dues_sum.credit_paise

        overdue_items = await _collect_all_pages(
            async_client, "/api/v1/dashboard/overdue", headers, params={"limit": 2}
        )
        assert (
            sum(it["overdue_paise"] for it in overdue_items) == expected_overdue_total
        )

        who_owes_items = await _collect_all_pages(
            async_client, "/api/v1/dashboard/who-owes", headers, params={"limit": 2}
        )
        assert (
            sum(it["outstanding_paise"] for it in who_owes_items)
            == expected_outstanding_total
        )
        assert (
            sum(it["overdue_paise"] for it in who_owes_items) == expected_overdue_total
        )

        # Check property-scoped consistency as well
        for pid, prop_tids in tenancy_ids_by_prop.items():
            p_overdue = sum(balances[tid].overdue_paise for tid in prop_tids)
            p_outstanding = sum(balances[tid].outstanding for tid in prop_tids)
            p_credit = sum(balances[tid].credit for tid in prop_tids)

            rp_sum = await async_client.get(
                "/api/v1/dashboard/summary",
                params={"property_id": pid},
                headers=headers,
            )
            assert rp_sum.status_code == 200
            assert rp_sum.json()["overdue_paise"] == p_overdue
            assert rp_sum.json()["credit_paise"] == p_credit

            rp_who = await _collect_all_pages(
                async_client,
                "/api/v1/dashboard/who-owes",
                headers,
                params={"property_id": pid},
            )
            assert sum(it["outstanding_paise"] for it in rp_who) == p_outstanding


@pytest.mark.asyncio
async def test_dashboard_performance_30_flats_36_months(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    freeze_date: Any,
) -> None:
    """Seed 30 flats x 36 months directly in MongoDB and verify p95 < 200 ms."""
    assert owner.id is not None
    db = get_database()
    today_dt = date(2026, 3, 15)
    now_ts = datetime(2026, 3, 15, 12, 0, 0, tzinfo=UTC)
    rng = random.Random(42)

    with freeze_date(today_dt):
        # 3 properties x 10 units = 30 flats
        prop_docs: list[dict[str, Any]] = []
        for p_idx in range(3):
            prop_docs.append(
                {
                    "_id": PydanticObjectId(),
                    "owner_id": owner.id,
                    "name": f"Perf Towers {p_idx + 1}",
                    "type": PropertyType.APARTMENT_BUILDING.value,
                    "address_line": f"{10 + p_idx} Main Rd",
                    "city": "Bengaluru",
                    "state": "Karnataka",
                    "pincode": "560001",
                    "utility_connections": [],
                    "archived_at": None,
                    "created_at": now_ts,
                    "updated_at": now_ts,
                }
            )
        await db["properties"].insert_many(prop_docs)

        unit_docs: list[dict[str, Any]] = []
        tenant_docs: list[dict[str, Any]] = []
        tenancy_docs: list[dict[str, Any]] = []

        # 27 occupied active tenancies, 2 vacant (1 with ended tenancy), 1 maintenance
        for u_global in range(30):
            prop = prop_docs[u_global // 10]
            uid = PydanticObjectId()
            is_maint = u_global == 29
            is_vacant = u_global in (27, 28)
            rent_paise = 1_500_000 + (u_global % 5) * 200_000
            unit_docs.append(
                {
                    "_id": uid,
                    "owner_id": owner.id,
                    "property_id": prop["_id"],
                    "name": f"{(u_global % 10) + 101}",
                    "floor": str((u_global % 5) + 1),
                    "bhk": "2BHK",
                    "area_sqft": 1050.0,
                    "listed_rent_paise": rent_paise,
                    "under_maintenance": is_maint,
                    "utility_connections": [],
                    "archived_at": None,
                    "created_at": now_ts,
                    "updated_at": now_ts,
                }
            )

            if is_maint or u_global == 28:
                continue

            tn_id = PydanticObjectId()
            tenant_docs.append(
                {
                    "_id": tn_id,
                    "owner_id": owner.id,
                    "full_name": f"Perf Tenant {u_global + 1:02d}",
                    "phone": f"+919810000{u_global:03d}",
                    "archived_at": None,
                    "created_at": now_ts,
                    "updated_at": now_ts,
                }
            )

            start_dt = datetime(2023, 4, 1, 0, 0, 0, tzinfo=UTC)
            if is_vacant:
                # Ended tenancy on flat 27
                tenancy_docs.append(
                    {
                        "_id": PydanticObjectId(),
                        "owner_id": owner.id,
                        "unit_id": uid,
                        "tenant_id": tn_id,
                        "status": TenancyStatus.ENDED.value,
                        "start_date": start_dt,
                        "end_date": datetime(2026, 2, 20, 0, 0, 0, tzinfo=UTC),
                        "billing_day": 1,
                        "grace_days": 3,
                        "first_period_mode": FirstPeriodMode.FULL.value,
                        "rent_revisions": [
                            {
                                "effective_from": start_dt,
                                "amount_paise": rent_paise,
                                "reason": "Initial",
                                "created_at": now_ts,
                            }
                        ],
                        "is_edited": False,
                        "archived_at": None,
                        "created_at": now_ts,
                        "updated_at": now_ts,
                    }
                )
            else:
                tenancy_docs.append(
                    {
                        "_id": PydanticObjectId(),
                        "owner_id": owner.id,
                        "unit_id": uid,
                        "tenant_id": tn_id,
                        "status": TenancyStatus.ACTIVE.value,
                        "start_date": start_dt,
                        "end_date": None,
                        "billing_day": 1,
                        "grace_days": 3,
                        "first_period_mode": FirstPeriodMode.FULL.value,
                        "rent_revisions": [
                            {
                                "effective_from": start_dt,
                                "amount_paise": rent_paise,
                                "reason": "Initial",
                                "created_at": now_ts,
                            }
                        ],
                        "deposit": {
                            "amount_paise": rent_paise * 2,
                            "received_on": start_dt,
                            "mode": PaymentMode.BANK_TRANSFER.value,
                        },
                        "is_edited": False,
                        "archived_at": None,
                        "created_at": now_ts,
                        "updated_at": now_ts,
                    }
                )

        await db["units"].insert_many(unit_docs)
        await db["tenants"].insert_many(tenant_docs)
        await db["tenancies"].insert_many(tenancy_docs)

        # Generate 36 months (Apr 2023 .. Mar 2026) of charges + payments + allocations
        charge_docs: list[dict[str, Any]] = []
        payment_docs: list[dict[str, Any]] = []
        alloc_docs: list[dict[str, Any]] = []

        unit_by_id = {u["_id"]: u for u in unit_docs}
        for idx, t in enumerate(tenancy_docs):
            tid = t["_id"]
            uid = t["unit_id"]
            tn_id = t["tenant_id"]
            rent = unit_by_id[uid]["listed_rent_paise"]
            is_overdue_tenant = idx < 6
            is_credit_tenant = 6 <= idx < 9

            for m_offset in range(36):
                year = 2023 + (3 + m_offset) // 12
                month = ((3 + m_offset) % 12) + 1
                due_dt = datetime(year, month, 1, 0, 0, 0, tzinfo=UTC)
                cid = PydanticObjectId()
                charge_docs.append(
                    {
                        "_id": cid,
                        "owner_id": owner.id,
                        "tenancy_id": tid,
                        "unit_id": uid,
                        "tenant_id": tn_id,
                        "type": ChargeType.RENT.value,
                        "label": f"Rent {year}-{month:02d}",
                        "period_start": due_dt,
                        "period_end": due_dt + timedelta(days=27),
                        "amount_paise": rent,
                        "due_date": due_dt,
                        "source": ChargeSource.SYSTEM.value,
                        "cancelled_at": None,
                        "created_at": now_ts,
                        "updated_at": now_ts,
                    }
                )

                # Leave last 2 months unpaid for overdue tenants; pay everything else
                if is_overdue_tenant and m_offset >= 34:
                    continue
                if t["status"] == TenancyStatus.ENDED.value and m_offset >= 35:
                    continue

                pay_amt = rent + (
                    200_000 if (is_credit_tenant and m_offset == 35) else 0
                )
                pid = PydanticObjectId()
                paid_dt = due_dt + timedelta(days=rng.randint(0, 4))
                payment_docs.append(
                    {
                        "_id": pid,
                        "owner_id": owner.id,
                        "tenancy_id": tid,
                        "tenant_id": tn_id,
                        "amount_paise": pay_amt,
                        "paid_on": paid_dt,
                        "mode": PaymentMode.UPI.value,
                        "status": "confirmed",
                        "cancelled_at": None,
                        "created_at": now_ts,
                        "updated_at": now_ts,
                    }
                )
                alloc_docs.append(
                    {
                        "_id": PydanticObjectId(),
                        "owner_id": owner.id,
                        "payment_id": pid,
                        "charge_id": cid,
                        "tenancy_id": tid,
                        "amount_paise": rent,
                        "created_at": now_ts,
                        "updated_at": now_ts,
                    }
                )

            # Add an upcoming due charge for 5 tenancies
            if idx < 5:
                charge_docs.append(
                    {
                        "_id": PydanticObjectId(),
                        "owner_id": owner.id,
                        "tenancy_id": tid,
                        "unit_id": uid,
                        "tenant_id": tn_id,
                        "type": ChargeType.WATER.value,
                        "label": "Water Bill Mar",
                        "amount_paise": 45_000,
                        "due_date": datetime(2026, 3, 18, 0, 0, 0, tzinfo=UTC),
                        "source": ChargeSource.BILL.value,
                        "cancelled_at": None,
                        "created_at": now_ts,
                        "updated_at": now_ts,
                    }
                )

        await db["charges"].insert_many(charge_docs)
        await db["payments"].insert_many(payment_docs)
        await db["allocations"].insert_many(alloc_docs)

        # Warm up
        for ep in (
            "/api/v1/dashboard/summary",
            "/api/v1/dashboard/overdue",
            "/api/v1/dashboard/who-owes",
            "/api/v1/dashboard/recent-payments",
            "/api/v1/dashboard/upcoming-dues",
            "/api/v1/dashboard/vacant-units",
        ):
            warm = await async_client.get(ep, headers=auth_headers)
            assert warm.status_code == 200, (ep, warm.text)

        # Benchmark 20 requests per endpoint and check p95 < 200 ms
        iterations = 20
        timings_ms: dict[str, list[float]] = {}
        for ep in (
            "/api/v1/dashboard/summary",
            "/api/v1/dashboard/overdue",
            "/api/v1/dashboard/who-owes",
            "/api/v1/dashboard/recent-payments",
            "/api/v1/dashboard/upcoming-dues",
            "/api/v1/dashboard/vacant-units",
        ):
            samples: list[float] = []
            for _ in range(iterations):
                t0 = time.perf_counter()
                r = await async_client.get(ep, headers=auth_headers)
                dt_ms = (time.perf_counter() - t0) * 1000.0
                assert r.status_code == 200
                samples.append(dt_ms)
            samples.sort()
            p95_idx = min(len(samples) - 1, math.ceil(0.95 * len(samples)) - 1)
            p95_ms = samples[p95_idx]
            timings_ms[ep] = samples
            print(
                f"[perf] {ep}: median={statistics.median(samples):.2f}ms "
                f"p95={p95_ms:.2f}ms max={max(samples):.2f}ms"
            )
            assert p95_ms < 200.0, (
                f"{ep} p95={p95_ms:.2f}ms exceeded 200ms "
                f"(median={statistics.median(samples):.2f}ms, max={max(samples):.2f}ms)"
            )

        # Sanity-check values on the 30x36 benchmark dataset
        r_sum = await async_client.get(
            "/api/v1/dashboard/summary", headers=auth_headers
        )
        s_body = r_sum.json()
        assert s_body["occupancy"] == {
            "total": 30,
            "occupied": 27,
            "vacant": 2,
            "maintenance": 1,
        }
        assert s_body["credit_paise"] == 600_000
        assert s_body["overdue_paise"] > 0
