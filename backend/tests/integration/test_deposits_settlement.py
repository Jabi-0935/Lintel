"""Wave 4 integration tests for Deposits & Move-out Settlement (P6-BE-01..05)."""

from __future__ import annotations

from collections.abc import Callable
from contextlib import AbstractContextManager
from datetime import date
from typing import Any

import pytest
from app.core.idempotency import IdempotencyRecord
from app.modules.audit.models import AuditLog
from app.modules.billing.models import Allocation, Charge, Payment
from app.modules.deposits import service as deposits_service
from app.modules.tenancies import service as tenancies_service
from app.modules.tenancies.models import Tenancy, TenancyStatus
from beanie import PydanticObjectId
from httpx import AsyncClient
from tests.factories import create_property, create_tenancy, create_tenant, create_unit


async def _setup_tenancy(
    client: AsyncClient,
    headers: dict[str, str],
    *,
    owner_id: PydanticObjectId,
    start_date: str = "2026-01-01",
    billing_day: int = 1,
    grace_days: int = 3,
    agreed_rent_paise: int = 1_000_000,
    deposit_amount_paise: int | None = None,
) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    prop = await create_property(owner_id, client=client, headers=headers)
    unit = await create_unit(
        owner_id,
        prop["id"],
        listed_rent_paise=agreed_rent_paise,
        client=client,
        headers=headers,
    )
    tenant = await create_tenant(owner_id, client=client, headers=headers)
    tenancy = await create_tenancy(
        owner_id,
        unit["id"],
        tenant["id"],
        start_date=start_date,
        agreed_rent_paise=agreed_rent_paise,
        billing_day=billing_day,
        grace_days=grace_days,
        first_period_mode="full",
        deposit_amount_paise=deposit_amount_paise,
        client=client,
        headers=headers,
    )
    return prop, unit, tenancy


@pytest.mark.asyncio
async def test_deposit_put_expected_received_audit_held_total_and_basic_end_guard(
    async_client: AsyncClient,
    owner: Any,
    second_owner: Any,
    auth_headers: dict[str, str],
    freeze_date: Callable[[date | str], AbstractContextManager[None]],
) -> None:
    assert owner.id is not None
    assert second_owner.id is not None

    with freeze_date("2026-02-01"):
        prop1, _, tenancy1 = await _setup_tenancy(
            async_client, auth_headers, owner_id=owner.id
        )
        prop2, _, tenancy2 = await _setup_tenancy(
            async_client, auth_headers, owner_id=owner.id
        )
        tid1 = tenancy1["id"]
        tid2 = tenancy2["id"]

        # 1. Set expected deposit (not yet received)
        put_expected = await async_client.put(
            f"/api/v1/tenancies/{tid1}/deposit",
            json={"amount_paise": 2_500_000, "notes": "2.5 months security"},
            headers=auth_headers,
        )
        assert put_expected.status_code == 200, put_expected.text
        dep1 = put_expected.json()
        assert dep1["status"] == "expected"
        assert dep1["amount_paise"] == 2_500_000
        assert dep1["received_on"] is None
        assert dep1["is_edited"] is True

        # Expected-only deposit is NOT counted in deposits_held_total
        assert await deposits_service.deposits_held_total(owner.id) == 0

        # Validation: received_on with 0 paise fails; extra field & $ key fail
        bad_zero_rec = await async_client.put(
            f"/api/v1/tenancies/{tid1}/deposit",
            json={"amount_paise": 0, "received_on": "2026-01-02"},
            headers=auth_headers,
        )
        assert bad_zero_rec.status_code == 422

        bad_extra = await async_client.put(
            f"/api/v1/tenancies/{tid1}/deposit",
            json={"amount_paise": 2_500_000, "extra_field": 1},
            headers=auth_headers,
        )
        assert bad_extra.status_code == 422

        # 2. Mark deposit received
        put_received = await async_client.put(
            f"/api/v1/tenancies/{tid1}/deposit",
            json={
                "amount_paise": 2_500_000,
                "received_on": "2026-01-02",
                "mode": "upi",
                "notes": "Received via GPay",
            },
            headers=auth_headers,
        )
        assert put_received.status_code == 200
        dep_rec = put_received.json()
        assert dep_rec["status"] == "received"
        assert dep_rec["received_on"] == "2026-01-02"
        assert dep_rec["mode"] == "upi"

        # Mark second tenancy deposit received on prop2
        await async_client.put(
            f"/api/v1/tenancies/{tid2}/deposit",
            json={
                "amount_paise": 1_500_000,
                "received_on": "2026-01-05",
                "mode": "bank_transfer",
            },
            headers=auth_headers,
        )

        # Verify deposits_held_total overall, per-property, and owner-isolated
        assert await deposits_service.deposits_held_total(owner.id) == 4_000_000
        assert (
            await deposits_service.deposits_held_total(
                owner.id, property_id=prop1["id"]
            )
            == 2_500_000
        )
        assert (
            await deposits_service.deposits_held_total(
                owner.id, property_id=prop2["id"]
            )
            == 1_500_000
        )
        assert await deposits_service.deposits_held_total(second_owner.id) == 0

        # GET /tenancies/{id} reflects deposit
        t_detail = await async_client.get(
            f"/api/v1/tenancies/{tid1}", headers=auth_headers
        )
        assert t_detail.status_code == 200
        assert t_detail.json()["deposit"] == {
            "amount_paise": 2_500_000,
            "received_on": "2026-01-02",
            "mode": "upi",
            "notes": "Received via GPay",
        }

        # Basic /end is blocked for tenancy with received deposit
        end_blocked = await async_client.post(
            f"/api/v1/tenancies/{tid1}/end",
            json={"end_date": "2026-02-01", "last_period_mode": "prorated"},
            headers=auth_headers,
        )
        assert end_blocked.status_code == 409
        assert end_blocked.json()["error"]["code"] == "settlement_invalid"

        # Audit logs recorded for deposit updates
        audits = await AuditLog.find(
            AuditLog.owner_id == owner.id,
            AuditLog.entity_type == "tenancy",
            AuditLog.entity_id == tid1,
            AuditLog.action == "update",
        ).to_list()
        assert len(audits) >= 2


@pytest.mark.asyncio
async def test_settlement_deposit_greater_than_dues_preview_commit_summary_and_idempotency(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    freeze_date: Callable[[date | str], AbstractContextManager[None]],
) -> None:
    assert owner.id is not None

    with freeze_date("2026-02-14"):
        prop, unit, tenancy = await _setup_tenancy(
            async_client,
            auth_headers,
            owner_id=owner.id,
            start_date="2026-01-01",
            billing_day=1,
            agreed_rent_paise=1_000_000,
        )
        tid = tenancy["id"]

        # Record ₹25,000 deposit
        await async_client.put(
            f"/api/v1/tenancies/{tid}/deposit",
            json={
                "amount_paise": 2_500_000,
                "received_on": "2026-01-01",
                "mode": "bank_transfer",
            },
            headers=auth_headers,
        )

        # Pay Jan rent (₹10,000) in full; Feb rent (₹10,000) remains unpaid
        pay_jan = await async_client.post(
            "/api/v1/payments",
            json={
                "tenancy_id": tid,
                "amount_paise": 1_000_000,
                "paid_on": "2026-01-02",
                "mode": "upi",
            },
            headers=auth_headers,
        )
        assert pay_jan.status_code == 201

        # GET preview: move-out 2026-02-14 prorated (14/28 * 1,000,000 = 500,000)
        get_prev = await async_client.get(
            f"/api/v1/tenancies/{tid}/settlement/preview",
            params={
                "end_date": "2026-02-14",
                "last_period_mode": "prorated",
                "deductions_paise": 300_000,
                "apply_dues_from_deposit": "true",
            },
            headers=auth_headers,
        )
        assert get_prev.status_code == 200, get_prev.text
        gp = get_prev.json()
        assert gp["last_period_adjustment"]["original_amount_paise"] == 1_000_000
        assert gp["last_period_adjustment"]["adjusted_amount_paise"] == 500_000
        assert gp["last_period_adjustment"]["delta_paise"] == -500_000
        assert gp["last_period_adjustment"]["will_cancel"] is False
        assert gp["outstanding_before_adjustment_paise"] == 1_000_000
        assert gp["outstanding_paise"] == 500_000
        assert gp["credit_paise"] == 0
        assert gp["deposit_received_paise"] == 2_500_000
        assert gp["deductions_total_paise"] == 300_000
        assert gp["applied_to_dues_paise"] == 500_000
        assert gp["suggested_refund_paise"] == 1_700_000
        assert gp["remaining_dues_paise"] == 0

        # POST preview with itemized deductions matches GET preview exactly
        post_prev = await async_client.post(
            f"/api/v1/tenancies/{tid}/settlement/preview",
            json={
                "end_date": "2026-02-14",
                "last_period_mode": "prorated",
                "deductions": [
                    {"reason": "Painting", "amount_paise": 200_000},
                    {"reason": "Deep cleaning", "amount_paise": 100_000},
                ],
                "apply_dues_from_deposit": True,
            },
            headers=auth_headers,
        )
        assert post_prev.status_code == 200
        pp = post_prev.json()
        assert pp["suggested_refund_paise"] == 1_700_000
        assert pp["applied_to_dues_paise"] == 500_000
        assert pp["remaining_dues_paise"] == 0

        # Commit settlement with Idempotency-Key
        commit_payload = {
            "end_date": "2026-02-14",
            "last_period_mode": "prorated",
            "deductions": [
                {"reason": "Painting", "amount_paise": 200_000},
                {"reason": "Deep cleaning", "amount_paise": 100_000},
            ],
            "apply_dues_from_deposit": True,
            "refunded_on": "2026-02-14",
            "mode": "bank_transfer",
            "notes": "Full move-out settled",
        }
        commit_res = await async_client.post(
            f"/api/v1/tenancies/{tid}/settlement",
            json=commit_payload,
            headers={**auth_headers, "Idempotency-Key": "settle-key-1"},
        )
        assert commit_res.status_code == 200, commit_res.text
        summary = commit_res.json()
        assert summary["tenancy_id"] == tid
        assert summary["property_id"] == prop["id"]
        assert summary["unit_id"] == unit["id"]
        assert summary["status"] == "ended"
        assert summary["end_date"] == "2026-02-14"
        assert summary["deposit_received_paise"] == 2_500_000
        assert summary["deductions_total_paise"] == 300_000
        assert summary["applied_to_dues_paise"] == 500_000
        assert summary["refund_paise"] == 1_700_000
        assert summary["remaining_dues_paise"] == 0
        assert summary["credit_paise"] == 0
        assert summary["adjustment_payment_id"] is not None

        # Idempotency replay with same key & payload returns exact stored response
        replay_res = await async_client.post(
            f"/api/v1/tenancies/{tid}/settlement",
            json=commit_payload,
            headers={**auth_headers, "Idempotency-Key": "settle-key-1"},
        )
        assert replay_res.status_code == 200
        assert replay_res.json() == summary

        # Reusing same key with different payload -> 409 idempotency_key_reused
        diff_payload = {**commit_payload, "notes": "Tampered"}
        reuse_conflict = await async_client.post(
            f"/api/v1/tenancies/{tid}/settlement",
            json=diff_payload,
            headers={**auth_headers, "Idempotency-Key": "settle-key-1"},
        )
        assert reuse_conflict.status_code == 409
        assert reuse_conflict.json()["error"]["code"] == "idempotency_key_reused"

        # Double settle with new key -> 409 deposit_already_settled
        double_settle = await async_client.post(
            f"/api/v1/tenancies/{tid}/settlement",
            json=commit_payload,
            headers={**auth_headers, "Idempotency-Key": "settle-key-2"},
        )
        assert double_settle.status_code == 409
        assert double_settle.json()["error"]["code"] == "deposit_already_settled"

        # Preview and deposit PUT blocked after settlement -> 409 deposit_already_settled
        assert (
            await async_client.get(
                f"/api/v1/tenancies/{tid}/settlement/preview",
                params={"end_date": "2026-02-14"},
                headers=auth_headers,
            )
        ).status_code == 409
        dep_after = await async_client.put(
            f"/api/v1/tenancies/{tid}/deposit",
            json={"amount_paise": 3_000_000},
            headers=auth_headers,
        )
        assert dep_after.status_code == 409
        assert dep_after.json()["error"]["code"] == "deposit_already_settled"

        # GET /tenancies/{id}/settlement returns exact summary forever
        get_summary = await async_client.get(
            f"/api/v1/tenancies/{tid}/settlement", headers=auth_headers
        )
        assert get_summary.status_code == 200
        assert get_summary.json()["refund_paise"] == 1_700_000
        assert (
            get_summary.json()["adjustment_payment_id"]
            == summary["adjustment_payment_id"]
        )

        # Tenancy ended, unit vacant, balance zero, deposits_held_total == 0
        tenancy_after = await async_client.get(
            f"/api/v1/tenancies/{tid}", headers=auth_headers
        )
        assert tenancy_after.json()["status"] == "ended"
        assert tenancy_after.json()["settlement"]["refund_paise"] == 1_700_000

        unit_after = await async_client.get(
            f"/api/v1/units/{unit['id']}", headers=auth_headers
        )
        assert unit_after.json()["occupancy"] == "vacant"
        assert unit_after.json()["current_tenancy"] is None

        bal_after = await async_client.get(
            f"/api/v1/tenancies/{tid}/balance", headers=auth_headers
        )
        assert bal_after.json()["outstanding"] == 0
        assert bal_after.json()["credit"] == 0

        ledger_after = await async_client.get(
            f"/api/v1/tenancies/{tid}/ledger", headers=auth_headers
        )
        adj_payments = [
            p
            for p in ledger_after.json()["payments"]
            if p["id"] == summary["adjustment_payment_id"]
        ]
        assert len(adj_payments) == 1
        assert adj_payments[0]["mode"] == "other"
        assert adj_payments[0]["reference"] == "Deposit adjustment"
        assert adj_payments[0]["amount_paise"] == 500_000

        assert await deposits_service.deposits_held_total(owner.id) == 0

        # Audit trail includes settle action
        settle_audits = await AuditLog.find(
            AuditLog.owner_id == owner.id,
            AuditLog.entity_type == "tenancy",
            AuditLog.entity_id == tid,
            AuditLog.action == "settle",
        ).to_list()
        assert len(settle_audits) == 1


@pytest.mark.asyncio
async def test_settlement_deposit_less_than_dues_leaves_remaining_dues_outstanding(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    freeze_date: Callable[[date | str], AbstractContextManager[None]],
) -> None:
    assert owner.id is not None

    with freeze_date("2026-02-28"):
        _, unit, tenancy = await _setup_tenancy(
            async_client,
            auth_headers,
            owner_id=owner.id,
            start_date="2026-01-01",
            billing_day=1,
            agreed_rent_paise=1_000_000,
        )
        tid = tenancy["id"]

        # Deposit = ₹10,000; Jan + Feb unpaid = ₹20,000
        await async_client.put(
            f"/api/v1/tenancies/{tid}/deposit",
            json={
                "amount_paise": 1_000_000,
                "received_on": "2026-01-01",
                "mode": "cash",
            },
            headers=auth_headers,
        )

        # Deductions = ₹2,000 -> available = ₹8,000 -> applied = ₹8,000, remaining dues = ₹12,000
        preview = await async_client.post(
            f"/api/v1/tenancies/{tid}/settlement/preview",
            json={
                "end_date": "2026-02-28",
                "last_period_mode": "full",
                "deductions": [{"reason": "Broken lock", "amount_paise": 200_000}],
                "apply_dues_from_deposit": True,
            },
            headers=auth_headers,
        )
        assert preview.status_code == 200
        pv = preview.json()
        assert pv["outstanding_paise"] == 2_000_000
        assert pv["applied_to_dues_paise"] == 800_000
        assert pv["suggested_refund_paise"] == 0
        assert pv["remaining_dues_paise"] == 1_200_000
        assert "remaining_dues_outstanding" in pv["warnings"]

        commit = await async_client.post(
            f"/api/v1/tenancies/{tid}/settlement",
            json={
                "end_date": "2026-02-28",
                "last_period_mode": "full",
                "deductions": [{"reason": "Broken lock", "amount_paise": 200_000}],
                "apply_dues_from_deposit": True,
            },
            headers=auth_headers,
        )
        assert commit.status_code == 200
        res = commit.json()
        assert res["refund_paise"] == 0
        assert res["applied_to_dues_paise"] == 800_000
        assert res["remaining_dues_paise"] == 1_200_000
        assert "remaining_dues_outstanding" in res["warnings"]
        assert res["status"] == "ended"

        # Balance still reflects 1,200,000 outstanding; flat is vacant
        bal = await async_client.get(
            f"/api/v1/tenancies/{tid}/balance", headers=auth_headers
        )
        assert bal.json()["outstanding"] == 1_200_000
        u = await async_client.get(f"/api/v1/units/{unit['id']}", headers=auth_headers)
        assert u.json()["occupancy"] == "vacant"


@pytest.mark.asyncio
async def test_settlement_no_deposit_and_skip_dues_toggle_and_validations(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    freeze_date: Callable[[date | str], AbstractContextManager[None]],
) -> None:
    assert owner.id is not None

    with freeze_date("2026-01-15"):
        _, unit1, t_no_dep = await _setup_tenancy(
            async_client,
            auth_headers,
            owner_id=owner.id,
            start_date="2026-01-01",
            agreed_rent_paise=1_000_000,
        )
        tid1 = t_no_dep["id"]

        # Validations: end_date < start_date -> 422 settlement_invalid
        bad_early = await async_client.post(
            f"/api/v1/tenancies/{tid1}/settlement",
            json={"end_date": "2025-12-31", "last_period_mode": "prorated"},
            headers=auth_headers,
        )
        assert bad_early.status_code == 422
        assert bad_early.json()["error"]["code"] == "settlement_invalid"

        # end_date > today + 30 days -> 422 settlement_invalid
        bad_late = await async_client.post(
            f"/api/v1/tenancies/{tid1}/settlement",
            json={"end_date": "2026-03-01", "last_period_mode": "prorated"},
            headers=auth_headers,
        )
        assert bad_late.status_code == 422
        assert bad_late.json()["error"]["code"] == "settlement_invalid"

        # Deductions exceed deposit (no deposit = 0) -> 422 settlement_invalid
        bad_ded = await async_client.post(
            f"/api/v1/tenancies/{tid1}/settlement",
            json={
                "end_date": "2026-01-15",
                "last_period_mode": "none",
                "deductions": [{"reason": "Fee", "amount_paise": 10_000}],
            },
            headers=auth_headers,
        )
        assert bad_ded.status_code == 422
        assert bad_ded.json()["error"]["code"] == "settlement_invalid"

        # Settle with no deposit and last_period_mode="none" (cancels Jan rent)
        prev_none = await async_client.post(
            f"/api/v1/tenancies/{tid1}/settlement/preview",
            json={
                "end_date": "2026-01-15",
                "last_period_mode": "none",
                "apply_dues_from_deposit": True,
            },
            headers=auth_headers,
        )
        assert prev_none.status_code == 200
        assert prev_none.json()["last_period_adjustment"]["will_cancel"] is True
        assert prev_none.json()["outstanding_paise"] == 0
        assert "no_deposit" in prev_none.json()["warnings"]

        settle_none = await async_client.post(
            f"/api/v1/tenancies/{tid1}/settlement",
            json={
                "end_date": "2026-01-15",
                "last_period_mode": "none",
                "apply_dues_from_deposit": True,
            },
            headers=auth_headers,
        )
        assert settle_none.status_code == 200
        assert settle_none.json()["refund_paise"] == 0
        assert settle_none.json()["remaining_dues_paise"] == 0
        assert settle_none.json()["adjustment_payment_id"] is None

        # Cancelled rent charge reflected in ledger
        ledger1 = await async_client.get(
            f"/api/v1/tenancies/{tid1}/ledger", headers=auth_headers
        )
        assert ledger1.json()["charges"][0]["status"] == "cancelled"
        assert (
            await async_client.get(f"/api/v1/units/{unit1['id']}", headers=auth_headers)
        ).json()["occupancy"] == "vacant"

        # Second tenancy: deposit held, apply_dues_from_deposit=False refunds full deposit
        _, _, t_skip = await _setup_tenancy(
            async_client,
            auth_headers,
            owner_id=owner.id,
            start_date="2026-01-01",
            agreed_rent_paise=1_000_000,
        )
        tid2 = t_skip["id"]
        await async_client.put(
            f"/api/v1/tenancies/{tid2}/deposit",
            json={"amount_paise": 2_000_000, "received_on": "2026-01-01"},
            headers=auth_headers,
        )
        res_skip = await async_client.post(
            f"/api/v1/tenancies/{tid2}/settlement",
            json={
                "end_date": "2026-01-15",
                "last_period_mode": "full",
                "apply_dues_from_deposit": False,
            },
            headers=auth_headers,
        )
        assert res_skip.status_code == 200
        assert res_skip.json()["applied_to_dues_paise"] == 0
        assert res_skip.json()["refund_paise"] == 2_000_000
        assert res_skip.json()["remaining_dues_paise"] == 1_000_000
        assert res_skip.json()["adjustment_payment_id"] is None


@pytest.mark.asyncio
async def test_settlement_credit_balance_note_and_proration_refund_credit(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    freeze_date: Callable[[date | str], AbstractContextManager[None]],
) -> None:
    assert owner.id is not None

    with freeze_date("2026-01-15"):
        _, _, tenancy = await _setup_tenancy(
            async_client,
            auth_headers,
            owner_id=owner.id,
            start_date="2026-01-01",
            agreed_rent_paise=1_000_000,
        )
        tid = tenancy["id"]

        await async_client.put(
            f"/api/v1/tenancies/{tid}/deposit",
            json={"amount_paise": 2_000_000, "received_on": "2026-01-01"},
            headers=auth_headers,
        )

        # Tenant paid full Jan rent (₹10,000) + ₹2,000 advance = ₹12,000
        await async_client.post(
            "/api/v1/payments",
            json={
                "tenancy_id": tid,
                "amount_paise": 1_200_000,
                "paid_on": "2026-01-02",
                "mode": "upi",
            },
            headers=auth_headers,
        )

        # Move out 2026-01-15 prorated -> Jan rent becomes prorate(1_000_000, 15, 31) = 483_871
        # Credit becomes 1_200_000 - 483_871 = 716_129!
        prev = await async_client.get(
            f"/api/v1/tenancies/{tid}/settlement/preview",
            params={"end_date": "2026-01-15", "last_period_mode": "prorated"},
            headers=auth_headers,
        )
        assert prev.status_code == 200
        pv = prev.json()
        assert pv["last_period_adjustment"]["adjusted_amount_paise"] == 483_871
        assert pv["outstanding_paise"] == 0
        assert pv["credit_paise"] == 716_129
        assert pv["credit_note"] is not None
        assert "7,161.29" in pv["credit_note"]
        assert "credit_balance_present" in pv["warnings"]
        assert pv["suggested_refund_paise"] == 2_000_000

        commit = await async_client.post(
            f"/api/v1/tenancies/{tid}/settlement",
            json={"end_date": "2026-01-15", "last_period_mode": "prorated"},
            headers=auth_headers,
        )
        assert commit.status_code == 200
        sm = commit.json()
        assert sm["credit_paise"] == 716_129
        assert sm["credit_note"] is not None
        assert "credit_balance_present" in sm["warnings"]
        assert sm["refund_paise"] == 2_000_000

        fetched = await async_client.get(
            f"/api/v1/tenancies/{tid}/settlement", headers=auth_headers
        )
        assert fetched.status_code == 200
        assert fetched.json()["credit_paise"] == 716_129
        assert fetched.json()["credit_note"] == sm["credit_note"]


@pytest.mark.asyncio
async def test_settlement_mid_transaction_failure_rolls_back_zero_partial_state(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    freeze_date: Callable[[date | str], AbstractContextManager[None]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert owner.id is not None

    with freeze_date("2026-02-14"):
        _, unit, tenancy = await _setup_tenancy(
            async_client,
            auth_headers,
            owner_id=owner.id,
            start_date="2026-01-01",
            agreed_rent_paise=1_000_000,
        )
        tid = tenancy["id"]
        t_oid = PydanticObjectId(tid)

        await async_client.put(
            f"/api/v1/tenancies/{tid}/deposit",
            json={"amount_paise": 2_000_000, "received_on": "2026-01-01"},
            headers=auth_headers,
        )

        # Snapshot pre-settlement DB counts
        pre_charges = await Charge.find_owned(
            owner.id, Charge.tenancy_id == t_oid
        ).to_list()
        pre_payments = await Payment.find_owned(
            owner.id, Payment.tenancy_id == t_oid
        ).to_list()
        pre_allocs = await Allocation.find_owned(
            owner.id, Allocation.tenancy_id == t_oid
        ).to_list()
        pre_audits = await AuditLog.find(AuditLog.owner_id == owner.id).to_list()

        # Simulate crash in step 3 AFTER step 1 (charge adj) & step 2 (payment) ran
        async def _boom(*_args: Any, **_kwargs: Any) -> Any:
            raise RuntimeError("Simulated mid-transaction crash")

        monkeypatch.setattr(tenancies_service, "set_settlement_and_end", _boom)

        with pytest.raises(RuntimeError, match="Simulated mid-transaction crash"):
            await async_client.post(
                f"/api/v1/tenancies/{tid}/settlement",
                json={
                    "end_date": "2026-02-14",
                    "last_period_mode": "prorated",
                    "deductions": [{"reason": "Paint", "amount_paise": 100_000}],
                    "apply_dues_from_deposit": True,
                },
                headers={**auth_headers, "Idempotency-Key": "crash-key-1"},
            )

        # Verify ZERO partial state in MongoDB!
        post_charges = await Charge.find_owned(
            owner.id, Charge.tenancy_id == t_oid
        ).to_list()
        post_payments = await Payment.find_owned(
            owner.id, Payment.tenancy_id == t_oid
        ).to_list()
        post_allocs = await Allocation.find_owned(
            owner.id, Allocation.tenancy_id == t_oid
        ).to_list()
        post_audits = await AuditLog.find(AuditLog.owner_id == owner.id).to_list()

        assert [c.amount_paise for c in post_charges] == [
            c.amount_paise for c in pre_charges
        ]
        assert len(post_payments) == len(pre_payments)
        assert len(post_allocs) == len(pre_allocs)
        assert len(post_audits) == len(pre_audits)

        t_doc = await Tenancy.get(t_oid)
        assert t_doc is not None
        assert t_doc.status == TenancyStatus.ACTIVE
        assert t_doc.settlement is None
        assert t_doc.end_date is None

        # Unit remains occupied
        u = await async_client.get(f"/api/v1/units/{unit['id']}", headers=auth_headers)
        assert u.json()["occupancy"] == "occupied"

        # In-flight idempotency key was released on error
        assert (
            await IdempotencyRecord.find(
                IdempotencyRecord.owner_id == owner.id,
                IdempotencyRecord.key == "crash-key-1",
            ).count()
            == 0
        )


@pytest.mark.asyncio
async def test_cross_owner_404_isolation_and_unsettled_get(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    second_owner_headers: dict[str, str],
    freeze_date: Callable[[date | str], AbstractContextManager[None]],
) -> None:
    assert owner.id is not None

    with freeze_date("2026-02-10"):
        _, _, tenancy = await _setup_tenancy(
            async_client,
            auth_headers,
            owner_id=owner.id,
            start_date="2026-01-01",
            agreed_rent_paise=1_000_000,
        )
        tid = tenancy["id"]

        # Unsettled tenancy GET /settlement -> 404
        assert (
            await async_client.get(
                f"/api/v1/tenancies/{tid}/settlement", headers=auth_headers
            )
        ).status_code == 404

        # Cross-owner 404 on every deposits/settlement endpoint
        for method, url, body in [
            ("PUT", f"/api/v1/tenancies/{tid}/deposit", {"amount_paise": 500_000}),
            ("GET", f"/api/v1/tenancies/{tid}/settlement/preview", None),
            (
                "POST",
                f"/api/v1/tenancies/{tid}/settlement/preview",
                {"end_date": "2026-02-10", "last_period_mode": "prorated"},
            ),
            (
                "POST",
                f"/api/v1/tenancies/{tid}/settlement",
                {"end_date": "2026-02-10", "last_period_mode": "prorated"},
            ),
            ("GET", f"/api/v1/tenancies/{tid}/settlement", None),
        ]:
            resp = await async_client.request(
                method, url, json=body, headers=second_owner_headers
            )
            assert resp.status_code == 404, f"{method} {url} gave {resp.status_code}"


@pytest.mark.asyncio
async def test_settlement_preview_query_bounds_and_unallocated_credit_full_mode(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    freeze_date: Callable[[date | str], AbstractContextManager[None]],
) -> None:
    assert owner.id is not None

    with freeze_date("2026-02-28"):
        _, _, tenancy = await _setup_tenancy(
            async_client,
            auth_headers,
            owner_id=owner.id,
            start_date="2026-01-01",
            billing_day=1,
            agreed_rent_paise=1_000_000,
        )
        tid = tenancy["id"]

        await async_client.put(
            f"/api/v1/tenancies/{tid}/deposit",
            json={
                "amount_paise": 2_000_000,
                "received_on": "2026-01-01",
                "mode": "upi",
            },
            headers=auth_headers,
        )

        # Overflowing deductions_paise query param -> 422 validation_error (never 500)
        overflow_res = await async_client.get(
            f"/api/v1/tenancies/{tid}/settlement/preview",
            params={"deductions_paise": "9223372036854775808"},
            headers=auth_headers,
        )
        assert overflow_res.status_code == 422
        assert overflow_res.json()["error"]["code"] == "validation_error"

        # Fetch Jan & Feb charges, pay 1,500,000 manually allocated ONLY to Jan (1,000,000)
        # leaving 500,000 unallocated credit alongside 1,000,000 open Feb dues.
        ledger = await async_client.get(
            f"/api/v1/tenancies/{tid}/ledger", headers=auth_headers
        )
        assert ledger.status_code == 200
        jan_charge = next(
            c for c in ledger.json()["charges"] if c["period_start"] == "2026-01-01"
        )
        pay_res = await async_client.post(
            "/api/v1/payments",
            json={
                "tenancy_id": tid,
                "amount_paise": 1_500_000,
                "paid_on": "2026-01-05",
                "mode": "upi",
                "allocations": [
                    {"charge_id": jan_charge["id"], "amount_paise": 1_000_000}
                ],
            },
            headers=auth_headers,
        )
        assert pay_res.status_code == 201
        assert pay_res.json()["unallocated_paise"] == 500_000

        # Preview with last_period_mode="full" must reallocate credit -> 500,000 due
        prev_res = await async_client.post(
            f"/api/v1/tenancies/{tid}/settlement/preview",
            json={
                "end_date": "2026-02-28",
                "last_period_mode": "full",
                "apply_dues_from_deposit": True,
            },
            headers=auth_headers,
        )
        assert prev_res.status_code == 200
        pv = prev_res.json()
        assert pv["outstanding_paise"] == 500_000
        assert pv["credit_paise"] == 0
        assert pv["applied_to_dues_paise"] == 500_000
        assert pv["suggested_refund_paise"] == 1_500_000
        assert pv["remaining_dues_paise"] == 0

        # Commit with last_period_mode="full" must match preview exactly
        commit_res = await async_client.post(
            f"/api/v1/tenancies/{tid}/settlement",
            json={
                "end_date": "2026-02-28",
                "last_period_mode": "full",
                "apply_dues_from_deposit": True,
            },
            headers=auth_headers,
        )
        assert commit_res.status_code == 200
        cm = commit_res.json()
        assert cm["applied_to_dues_paise"] == pv["applied_to_dues_paise"]
        assert cm["refund_paise"] == pv["suggested_refund_paise"]
        assert cm["remaining_dues_paise"] == pv["remaining_dues_paise"]
        assert cm["credit_paise"] == pv["credit_paise"]


@pytest.mark.asyncio
async def test_settlement_future_moveout_projects_unbilled_period_matching_commit(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    freeze_date: Callable[[date | str], AbstractContextManager[None]],
) -> None:
    assert owner.id is not None

    with freeze_date("2026-01-20"):
        _, unit, tenancy = await _setup_tenancy(
            async_client,
            auth_headers,
            owner_id=owner.id,
            start_date="2026-01-01",
            billing_day=1,
            agreed_rent_paise=1_000_000,
        )
        tid = tenancy["id"]

        await async_client.put(
            f"/api/v1/tenancies/{tid}/deposit",
            json={
                "amount_paise": 2_000_000,
                "received_on": "2026-01-01",
                "mode": "upi",
            },
            headers=auth_headers,
        )

        # Pay Jan rent in full; Feb rent is NOT billed yet on 2026-01-20
        await async_client.post(
            "/api/v1/payments",
            json={
                "tenancy_id": tid,
                "amount_paise": 1_000_000,
                "paid_on": "2026-01-02",
                "mode": "upi",
            },
            headers=auth_headers,
        )

        # Preview move-out on 2026-02-14 (within 30 days) -> prorates Feb (500,000)
        prev_res = await async_client.post(
            f"/api/v1/tenancies/{tid}/settlement/preview",
            json={
                "end_date": "2026-02-14",
                "last_period_mode": "prorated",
                "apply_dues_from_deposit": True,
            },
            headers=auth_headers,
        )
        assert prev_res.status_code == 200
        pv = prev_res.json()
        assert pv["last_period_adjustment"]["original_amount_paise"] == 1_000_000
        assert pv["last_period_adjustment"]["adjusted_amount_paise"] == 500_000
        assert pv["outstanding_paise"] == 500_000
        assert pv["applied_to_dues_paise"] == 500_000
        assert pv["suggested_refund_paise"] == 1_500_000
        assert "future_end_date" in pv["warnings"]

        # Commit must produce the exact same figures
        commit_res = await async_client.post(
            f"/api/v1/tenancies/{tid}/settlement",
            json={
                "end_date": "2026-02-14",
                "last_period_mode": "prorated",
                "apply_dues_from_deposit": True,
            },
            headers=auth_headers,
        )
        assert commit_res.status_code == 200
        cm = commit_res.json()
        assert cm["applied_to_dues_paise"] == pv["applied_to_dues_paise"]
        assert cm["refund_paise"] == pv["suggested_refund_paise"]
        assert cm["remaining_dues_paise"] == pv["remaining_dues_paise"]
        assert cm["credit_paise"] == pv["credit_paise"]
        assert (
            await async_client.get(f"/api/v1/units/{unit['id']}", headers=auth_headers)
        ).json()["occupancy"] == "vacant"
