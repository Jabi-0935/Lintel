"""Wave 4 integration tests for Billing API, idempotency, concurrency, hooks, jobs, and cross-owner 404."""

from __future__ import annotations

import asyncio
from datetime import date
from typing import Any

import pytest
from app.core.config import get_settings
from app.core.db import transaction
from app.core.idempotency import IdempotencyRecord, compute_request_hash
from app.core.storage import (
    InMemoryStorageBackend,
    reset_storage_backend,
    set_storage_backend,
)
from app.domain.rent import LastPeriodMode
from app.modules.audit.models import AuditLog
from app.modules.billing import service as billing_service
from app.modules.billing.models import (
    Allocation,
    Charge,
    ChargeSource,
    ChargeType,
    Payment,
)
from app.modules.billing.schemas import PaymentCreate
from app.modules.billing.service import BillChargeSpec
from app.modules.tenancies import service as tenancies_service
from beanie import PydanticObjectId
from httpx import AsyncClient
from pymongo.errors import DuplicateKeyError
from tests.factories import create_property, create_tenancy, create_tenant, create_unit


async def _setup_active_tenancy(
    async_client: AsyncClient,
    headers: dict[str, str],
    *,
    owner_id: PydanticObjectId,
    start_date: str = "2026-01-01",
    billing_day: int = 1,
    grace_days: int = 3,
    agreed_rent_paise: int = 1_000_000,
    first_period_mode: str = "full",
) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    prop = await create_property(owner_id, client=async_client, headers=headers)
    unit = await create_unit(
        owner_id,
        prop["id"],
        listed_rent_paise=agreed_rent_paise,
        client=async_client,
        headers=headers,
    )
    tenant = await create_tenant(owner_id, client=async_client, headers=headers)
    tenancy = await create_tenancy(
        owner_id,
        unit["id"],
        tenant["id"],
        start_date=start_date,
        agreed_rent_paise=agreed_rent_paise,
        billing_day=billing_day,
        grace_days=grace_days,
        first_period_mode=first_period_mode,
        client=async_client,
        headers=headers,
    )
    return prop, unit, tenancy


@pytest.mark.asyncio
async def test_partial_unique_rent_index_blocks_duplicate_active_rent(
    clean_db: Any,
    owner: Any,
) -> None:
    assert owner.id is not None
    t_id = PydanticObjectId()
    c1 = Charge(
        owner_id=owner.id,
        tenancy_id=t_id,
        type=ChargeType.RENT,
        label="Rent Jan",
        period_start=date(2026, 1, 1),
        period_end=date(2026, 1, 31),
        amount_paise=1_000_000,
        due_date=date(2026, 1, 1),
        source=ChargeSource.SYSTEM,
    )
    await c1.insert()

    dup = Charge(
        owner_id=owner.id,
        tenancy_id=t_id,
        type=ChargeType.RENT,
        label="Rent Jan dup",
        period_start=date(2026, 1, 1),
        period_end=date(2026, 1, 31),
        amount_paise=1_000_000,
        due_date=date(2026, 1, 1),
        source=ChargeSource.SYSTEM,
    )
    with pytest.raises(DuplicateKeyError):
        await dup.insert()

    # Cancelling c1 allows inserting a replacement rent charge for the same period_start
    c1.cancelled_at = c1.created_at
    c1.cancel_reason = "Replaced"
    await c1.replace()

    replacement = Charge(
        owner_id=owner.id,
        tenancy_id=t_id,
        type=ChargeType.RENT,
        label="Rent Jan v2",
        period_start=date(2026, 1, 1),
        period_end=date(2026, 1, 31),
        amount_paise=1_000_000,
        due_date=date(2026, 1, 1),
        source=ChargeSource.SYSTEM,
    )
    await replacement.insert()
    assert replacement.id is not None


@pytest.mark.asyncio
async def test_manual_charges_credit_auto_apply_edit_cancel_and_filters(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    freeze_date: Any,
) -> None:
    assert owner.id is not None
    with freeze_date("2026-01-01"):
        prop, _, tenancy = await _setup_active_tenancy(
            async_client,
            auth_headers,
            owner_id=owner.id,
            start_date="2026-01-01",
            billing_day=1,
            grace_days=3,
            agreed_rent_paise=1_000_000,
        )
        tenancy_id = tenancy["id"]

        # Invalid manual charge types rejected
        bad_rent = await async_client.post(
            "/api/v1/charges",
            json={
                "tenancy_id": tenancy_id,
                "type": "rent",
                "label": "Manual rent",
                "amount_paise": 500_000,
                "due_date": "2026-01-05",
            },
            headers=auth_headers,
        )
        assert bad_rent.status_code == 422
        assert bad_rent.json()["error"]["code"] == "validation_error"

        # Pay 15,000 (1,500,000 paise) -> 10,000 rent paid + 5,000 credit
        pay_res = await async_client.post(
            "/api/v1/payments",
            json={
                "tenancy_id": tenancy_id,
                "amount_paise": 1_500_000,
                "paid_on": "2026-01-01",
                "mode": "upi",
                "reference": "TXN-ADV",
            },
            headers=auth_headers,
        )
        assert pay_res.status_code == 201
        assert pay_res.json()["unallocated_paise"] == 500_000

        # Add manual late_fee 600,000 -> auto-consumes 500,000 credit, leaves 100,000 due
        ch_res = await async_client.post(
            "/api/v1/charges",
            json={
                "tenancy_id": tenancy_id,
                "type": "late_fee",
                "label": "Late fee Jan",
                "amount_paise": 600_000,
                "due_date": "2026-01-02",
                "notes": "Delay fee",
            },
            headers=auth_headers,
        )
        assert ch_res.status_code == 201, ch_res.text
        ch = ch_res.json()
        assert ch["status"] == "partial"
        assert ch["allocated_paise"] == 500_000
        assert ch["outstanding_paise"] == 100_000
        assert ch["is_edited"] is False

        # Edit charge down to 300,000 -> reallocate frees 200,000 back to credit
        edit_res = await async_client.patch(
            f"/api/v1/charges/{ch['id']}",
            json={
                "amount_paise": 300_000,
                "label": "Reduced late fee",
                "notes": "Goodwill",
            },
            headers=auth_headers,
        )
        assert edit_res.status_code == 200
        edited = edit_res.json()
        assert edited["status"] == "paid"
        assert edited["allocated_paise"] == 300_000
        assert edited["is_edited"] is True
        assert edited["last_edited_at"] is not None

        bal_after_edit = await async_client.get(
            f"/api/v1/tenancies/{tenancy_id}/balance", headers=auth_headers
        )
        assert bal_after_edit.status_code == 200
        assert bal_after_edit.json()["credit"] == 200_000
        assert bal_after_edit.json()["outstanding"] == 0

        # Add another unpaid charge due 2026-01-03 (700,000 -> takes 200,000 credit)
        ch2_res = await async_client.post(
            "/api/v1/charges",
            json={
                "tenancy_id": tenancy_id,
                "type": "other",
                "label": "Key replacement",
                "amount_paise": 700_000,
                "due_date": "2026-01-03",
            },
            headers=auth_headers,
        )
        assert ch2_res.status_code == 201
        ch2 = ch2_res.json()
        assert ch2["allocated_paise"] == 200_000
        assert ch2["status"] == "partial"

        # Cancel first late_fee -> frees 300,000 which shifts onto ch2!
        cancel_res = await async_client.post(
            f"/api/v1/charges/{ch['id']}/cancel",
            json={"reason": "Waived by owner"},
            headers=auth_headers,
        )
        assert cancel_res.status_code == 200
        assert cancel_res.json()["status"] == "cancelled"
        assert cancel_res.json()["cancel_reason"] == "Waived by owner"

        ch2_after = await async_client.get(
            f"/api/v1/charges/{ch2['id']}", headers=auth_headers
        )
        assert ch2_after.status_code == 200
        assert ch2_after.json()["allocated_paise"] == 500_000
        assert ch2_after.json()["outstanding_paise"] == 200_000

        # Re-cancelling or editing a cancelled charge returns 409 charge_cancelled
        dup_cancel = await async_client.post(
            f"/api/v1/charges/{ch['id']}/cancel",
            json={"reason": "Again"},
            headers=auth_headers,
        )
        assert dup_cancel.status_code == 409
        assert dup_cancel.json()["error"]["code"] == "charge_cancelled"

        edit_cancelled = await async_client.patch(
            f"/api/v1/charges/{ch['id']}",
            json={"label": "No"},
            headers=auth_headers,
        )
        assert edit_cancelled.status_code == 409
        assert edit_cancelled.json()["error"]["code"] == "charge_cancelled"

    # Advance date past grace (due 2026-01-03 + 3 = 2026-01-06; at 2026-01-10 -> overdue)
    with freeze_date("2026-01-10"):
        overdue_list = await async_client.get(
            f"/api/v1/charges?property_id={prop['id']}&overdue=true&period=2026-01",
            headers=auth_headers,
        )
        assert overdue_list.status_code == 200
        items = overdue_list.json()["items"]
        assert len(items) == 1
        assert items[0]["id"] == ch2["id"]
        assert items[0]["is_overdue"] is True

        cancelled_list = await async_client.get(
            "/api/v1/charges?status=cancelled", headers=auth_headers
        )
        assert cancelled_list.status_code == 200
        assert [c["id"] for c in cancelled_list.json()["items"]] == [ch["id"]]

        # Audit trail on charge
        audit_res = await async_client.get(
            f"/api/v1/audit-logs?entity_type=charge&entity_id={ch['id']}",
            headers=auth_headers,
        )
        assert audit_res.status_code == 200
        actions = [entry["action"] for entry in audit_res.json()["items"]]
        assert set(actions) == {"create", "update", "cancel"}


@pytest.mark.asyncio
async def test_payments_idempotency_manual_alloc_proof_warning_edit_cancel(
    async_client: AsyncClient,
    owner: Any,
    second_owner: Any,
    auth_headers: dict[str, str],
    second_owner_headers: dict[str, str],
    freeze_date: Any,
) -> None:
    assert owner.id is not None and second_owner.id is not None
    fake_storage = InMemoryStorageBackend()
    set_storage_backend(fake_storage)

    try:
        with freeze_date("2026-02-01"):
            _, _, tenancy = await _setup_active_tenancy(
                async_client,
                auth_headers,
                owner_id=owner.id,
                start_date="2026-01-01",
                billing_day=1,
                grace_days=3,
                agreed_rent_paise=1_000_000,
            )
            tenancy_id = tenancy["id"]

            ledger_before = await async_client.get(
                f"/api/v1/tenancies/{tenancy_id}/ledger", headers=auth_headers
            )
            assert ledger_before.status_code == 200
            charges = ledger_before.json()["charges"]
            assert len(charges) == 2  # Jan and Feb rent
            feb_charge = next(c for c in charges if c["period_start"] == "2026-02-01")
            jan_charge = next(c for c in charges if c["period_start"] == "2026-01-01")

            # Manual allocation exceeding payment -> 422 payment_exceeds_allocation
            exceed_res = await async_client.post(
                "/api/v1/payments",
                json={
                    "tenancy_id": tenancy_id,
                    "amount_paise": 500_000,
                    "paid_on": "2026-02-02",
                    "mode": "cash",
                    "allocations": [
                        {"charge_id": feb_charge["id"], "amount_paise": 600_000}
                    ],
                },
                headers=auth_headers,
            )
            assert exceed_res.status_code == 422
            assert exceed_res.json()["error"]["code"] == "payment_exceeds_allocation"

            # Manual allocation to unknown charge -> 422 allocation_invalid
            invalid_alloc_res = await async_client.post(
                "/api/v1/payments",
                json={
                    "tenancy_id": tenancy_id,
                    "amount_paise": 500_000,
                    "paid_on": "2026-02-02",
                    "mode": "cash",
                    "allocations": [
                        {
                            "charge_id": str(PydanticObjectId()),
                            "amount_paise": 500_000,
                        }
                    ],
                },
                headers=auth_headers,
            )
            assert invalid_alloc_res.status_code == 422
            assert invalid_alloc_res.json()["error"]["code"] == "allocation_invalid"

            # Foreign proof_document_id -> 404
            _, _, foreign_tenancy = await _setup_active_tenancy(
                async_client,
                second_owner_headers,
                owner_id=second_owner.id,
                start_date="2026-02-01",
            )
            up_res = await async_client.post(
                "/api/v1/documents/upload-url",
                json={
                    "ref": {"kind": "tenancy", "id": foreign_tenancy["id"]},
                    "category": "payment_proof",
                    "file_name": "proof.pdf",
                    "content_type": "application/pdf",
                    "size_bytes": 1200,
                },
                headers=second_owner_headers,
            )
            assert up_res.status_code == 200
            fake_storage.put_object(
                key=up_res.json()["storage_key"],
                data=b"%PDF-1.4\n" + b"0" * 1191,
                content_type="application/pdf",
            )
            foreign_doc = await async_client.post(
                "/api/v1/documents",
                json={
                    "storage_key": up_res.json()["storage_key"],
                    "ref": {"kind": "tenancy", "id": foreign_tenancy["id"]},
                    "category": "payment_proof",
                    "file_name": "proof.pdf",
                    "content_type": "application/pdf",
                    "size_bytes": 1200,
                },
                headers=second_owner_headers,
            )
            assert foreign_doc.status_code == 201

            bad_proof = await async_client.post(
                "/api/v1/payments",
                json={
                    "tenancy_id": tenancy_id,
                    "amount_paise": 500_000,
                    "paid_on": "2026-02-02",
                    "mode": "bank_transfer",
                    "proof_document_id": foreign_doc.json()["id"],
                },
                headers=auth_headers,
            )
            assert bad_proof.status_code == 404

            # Owned proof document on tenancy + payment with Idempotency-Key & early paid_on warning
            own_up = await async_client.post(
                "/api/v1/documents/upload-url",
                json={
                    "ref": {"kind": "tenancy", "id": tenancy_id},
                    "category": "payment_proof",
                    "file_name": "receipt.png",
                    "content_type": "image/png",
                    "size_bytes": 800,
                },
                headers=auth_headers,
            )
            assert own_up.status_code == 200
            fake_storage.put_object(
                key=own_up.json()["storage_key"],
                data=b"\x89PNG" + b"0" * 796,
                content_type="image/png",
            )
            own_doc = await async_client.post(
                "/api/v1/documents",
                json={
                    "storage_key": own_up.json()["storage_key"],
                    "ref": {"kind": "tenancy", "id": tenancy_id},
                    "category": "payment_proof",
                    "file_name": "receipt.png",
                    "content_type": "image/png",
                    "size_bytes": 800,
                },
                headers=auth_headers,
            )
            assert own_doc.status_code == 201

            idem_payload = {
                "tenancy_id": tenancy_id,
                "amount_paise": 600_000,
                "paid_on": "2025-12-28",
                "mode": "upi",
                "reference": "ADV-DEC",
                "proof_document_id": own_doc.json()["id"],
                "allocations": [
                    {"charge_id": feb_charge["id"], "amount_paise": 400_000}
                ],
            }
            idem_headers = {**auth_headers, "Idempotency-Key": "pay-key-1"}
            p1_res = await async_client.post(
                "/api/v1/payments", json=idem_payload, headers=idem_headers
            )
            assert p1_res.status_code == 201, p1_res.text
            p1 = p1_res.json()
            assert p1["allocated_paise"] == 400_000
            assert p1["unallocated_paise"] == 200_000
            assert "paid_before_tenancy_start" in p1["warnings"]

            # Replay with exact same key + payload -> returns identical payment without inserting
            replay_res = await async_client.post(
                "/api/v1/payments", json=idem_payload, headers=idem_headers
            )
            assert replay_res.status_code == 201
            assert replay_res.json()["id"] == p1["id"]
            assert (
                await Payment.find(
                    Payment.tenancy_id == PydanticObjectId(tenancy_id)
                ).count()
                == 1
            )

            # Reuse key with different payload -> 409 idempotency_key_reused
            conflict_res = await async_client.post(
                "/api/v1/payments",
                json={**idem_payload, "amount_paise": 700_000},
                headers=idem_headers,
            )
            assert conflict_res.status_code == 409
            assert conflict_res.json()["error"]["code"] == "idempotency_key_reused"

            # In-flight idempotency record -> 409 idempotency_in_flight
            await IdempotencyRecord(
                owner_id=owner.id,
                endpoint="POST:/api/v1/payments",
                key="in-flight-key",
                request_hash=compute_request_hash(
                    PaymentCreate(**idem_payload).model_dump(mode="json")
                ),
                status="in_flight",
            ).insert()
            inflight_res = await async_client.post(
                "/api/v1/payments",
                json=idem_payload,
                headers={**auth_headers, "Idempotency-Key": "in-flight-key"},
            )
            assert inflight_res.status_code == 409
            assert inflight_res.json()["error"]["code"] == "idempotency_in_flight"

            # Upload doc directly referencing payment (verifies payment ref checker in main.py)
            pay_up = await async_client.post(
                "/api/v1/documents/upload-url",
                json={
                    "ref": {"kind": "payment", "id": p1["id"]},
                    "category": "payment_proof",
                    "file_name": "bank.jpg",
                    "content_type": "image/jpeg",
                    "size_bytes": 500,
                },
                headers=auth_headers,
            )
            assert pay_up.status_code == 200

            # Edit payment -> triggers reallocate_all (now Jan rent gets paid first!)
            edit_pay = await async_client.patch(
                f"/api/v1/payments/{p1['id']}",
                json={"amount_paise": 1_200_000, "paid_on": "2026-01-02"},
                headers=auth_headers,
            )
            assert edit_pay.status_code == 200
            assert edit_pay.json()["is_edited"] is True
            assert edit_pay.json()["warnings"] == []
            assert edit_pay.json()["allocated_paise"] == 1_200_000

            jan_after = await async_client.get(
                f"/api/v1/charges/{jan_charge['id']}", headers=auth_headers
            )
            assert jan_after.json()["status"] == "paid"

            # Cancel payment -> frees all allocations
            cancel_pay = await async_client.post(
                f"/api/v1/payments/{p1['id']}/cancel",
                json={"reason": "Cheque bounced"},
                headers=auth_headers,
            )
            assert cancel_pay.status_code == 200
            assert cancel_pay.json()["cancelled_at"] is not None
            assert cancel_pay.json()["allocated_paise"] == 0

            bal_after_cancel = await async_client.get(
                f"/api/v1/tenancies/{tenancy_id}/balance", headers=auth_headers
            )
            assert bal_after_cancel.json()["paid"] == 0
            assert bal_after_cancel.json()["outstanding"] == 2_000_000

            # Verify audit logs for payment create/update/cancel
            pay_audits = await AuditLog.find(
                AuditLog.owner_id == owner.id,
                AuditLog.entity_type == "payment",
                AuditLog.entity_id == p1["id"],
            ).to_list()
            assert {a.action for a in pay_audits} == {"create", "update", "cancel"}
    finally:
        reset_storage_backend()


@pytest.mark.asyncio
async def test_concurrent_generate_rent_and_payments_serialize_cleanly(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    freeze_date: Any,
) -> None:
    assert owner.id is not None
    with freeze_date("2026-01-01"):
        _, _, tenancy = await _setup_active_tenancy(
            async_client,
            auth_headers,
            owner_id=owner.id,
            start_date="2026-01-01",
            agreed_rent_paise=1_000_000,
        )
        tenancy_id = tenancy["id"]

        # 5 concurrent generate-rent calls on same tenancy -> 0 duplicates
        gen_results = await asyncio.gather(
            *[
                async_client.post(
                    f"/api/v1/tenancies/{tenancy_id}/generate-rent",
                    headers=auth_headers,
                )
                for _ in range(5)
            ]
        )
        assert all(r.status_code == 200 for r in gen_results)
        total_created = sum(r.json()["charges_created"] for r in gen_results)
        assert total_created == 0  # already generated on tenancy creation

        # Advance to Feb 1 and race 5 generate-rent calls
    with freeze_date("2026-02-01"):
        feb_results = await asyncio.gather(
            *[
                async_client.post(
                    f"/api/v1/tenancies/{tenancy_id}/generate-rent",
                    headers=auth_headers,
                )
                for _ in range(5)
            ]
        )
        assert all(r.status_code == 200 for r in feb_results)
        assert sum(r.json()["charges_created"] for r in feb_results) == 1

        # Race 4 concurrent payments of 700,000 each (2,800,000 total against 2,000,000 charges)
        pay_results = await asyncio.gather(
            *[
                async_client.post(
                    "/api/v1/payments",
                    json={
                        "tenancy_id": tenancy_id,
                        "amount_paise": 700_000,
                        "paid_on": "2026-02-02",
                        "mode": "upi",
                    },
                    headers=auth_headers,
                )
                for _ in range(4)
            ]
        )
        assert all(r.status_code == 201 for r in pay_results)

        bal_res = await async_client.get(
            f"/api/v1/tenancies/{tenancy_id}/balance", headers=auth_headers
        )
        assert bal_res.status_code == 200
        bal = bal_res.json()
        assert bal["charged"] == 2_000_000
        assert bal["paid"] == 2_800_000
        assert bal["allocated"] == 2_000_000
        assert bal["outstanding"] == 0
        assert bal["credit"] == 800_000


@pytest.mark.asyncio
async def test_tenancy_hooks_billing_day_lock_revisions_and_internal_jobs(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    freeze_date: Any,
) -> None:
    assert owner.id is not None
    settings = get_settings()

    # Create upcoming tenancy starting 2026-03-01 while today is 2026-02-20
    with freeze_date("2026-02-20"):
        _, _, upcoming_t = await _setup_active_tenancy(
            async_client,
            auth_headers,
            owner_id=owner.id,
            start_date="2026-03-01",
            billing_day=1,
            agreed_rent_paise=1_200_000,
        )
        assert upcoming_t["status"] == "upcoming"

        # Before any charges generated, billing_day can be updated
        upd_ok = await async_client.patch(
            f"/api/v1/tenancies/{upcoming_t['id']}",
            json={"billing_day": 5},
            headers=auth_headers,
        )
        assert upd_ok.status_code == 200
        assert upd_ok.json()["billing_day"] == 5

    # Bad job secret rejected with 401
    bad_job = await async_client.post(
        "/api/v1/internal/jobs/generate-rent",
        headers={"X-Job-Secret": "wrong-secret"},
    )
    assert bad_job.status_code == 401

    # On 2026-03-05: status_job activates tenancy BEFORE rent_job bills stub+full period
    with freeze_date("2026-03-05"):
        job_res = await async_client.post(
            "/api/v1/internal/jobs/generate-rent",
            headers={"X-Job-Secret": settings.internal_job_secret},
        )
        assert job_res.status_code == 200, job_res.text
        job_data = job_res.json()
        assert job_data["status_transitions"]["activated_count"] == 1
        assert job_data["jobs"]["rent_job"]["charges_created"] == 2

        # Now billing_day is locked because charges exist!
        upd_locked = await async_client.patch(
            f"/api/v1/tenancies/{upcoming_t['id']}",
            json={"billing_day": 10},
            headers=auth_headers,
        )
        assert upd_locked.status_code == 409
        assert upd_locked.json()["error"]["code"] == "billing_day_locked"

        # Rent revision overlapping generated period rejected unless force=True
        rev_conflict = await async_client.post(
            f"/api/v1/tenancies/{upcoming_t['id']}/rent-revisions",
            json={"effective_from": "2026-03-15", "amount_paise": 1_500_000},
            headers=auth_headers,
        )
        assert rev_conflict.status_code == 409
        assert rev_conflict.json()["error"]["code"] == "rent_revision_invalid"

        # Also test run-daily endpoint idempotency
        daily_res = await async_client.post(
            "/api/v1/internal/jobs/run-daily",
            headers={"X-Job-Secret": settings.internal_job_secret},
        )
        assert daily_res.status_code == 200
        assert daily_res.json()["jobs"]["rent_job"]["charges_created"] == 0

        # End tenancy with last_period_mode="none" -> cancels final charge with exact reason
        end_res = await async_client.post(
            f"/api/v1/tenancies/{upcoming_t['id']}/end",
            json={"end_date": "2026-03-05", "last_period_mode": "none"},
            headers=auth_headers,
        )
        assert end_res.status_code == 200
        ledger = await async_client.get(
            f"/api/v1/tenancies/{upcoming_t['id']}/ledger", headers=auth_headers
        )
        cancelled_rents = [
            c
            for c in ledger.json()["charges"]
            if c["period_start"] == "2026-03-05" and c["status"] == "cancelled"
        ]
        assert len(cancelled_rents) == 1
        assert cancelled_rents[0]["cancel_reason"] == "Move-out last period none"


@pytest.mark.asyncio
async def test_exported_services_and_cross_owner_404_isolation(
    async_client: AsyncClient,
    owner: Any,
    second_owner: Any,
    auth_headers: dict[str, str],
    second_owner_headers: dict[str, str],
    freeze_date: Any,
) -> None:
    assert owner.id is not None and second_owner.id is not None
    with freeze_date("2026-01-10"):
        prop, _, tenancy = await _setup_active_tenancy(
            async_client,
            auth_headers,
            owner_id=owner.id,
            start_date="2026-01-01",
            billing_day=1,
            grace_days=3,
            agreed_rent_paise=1_000_000,
        )
        tenancy_oid = PydanticObjectId(tenancy["id"])

        # Exported M5-BE bill charge lifecycle
        bill_id = PydanticObjectId()
        bill_ch = await billing_service.create_charge_from_bill(
            owner_id=owner.id,
            actor_id=owner.id,
            tenancy_id=tenancy_oid,
            charge_type=ChargeType.ELECTRICITY,
            label="Jan Electricity",
            amount_paise=250_000,
            due_date=date(2026, 1, 15),
            bill_id=bill_id,
            period_start=date(2026, 1, 1),
            period_end=date(2026, 1, 31),
        )
        assert bill_ch.bill_id == bill_id

        replaced = await billing_service.replace_charges_for_bill(
            owner_id=owner.id,
            actor_id=owner.id,
            bill_id=bill_id,
            new_charges=[
                BillChargeSpec(
                    tenancy_id=tenancy_oid,
                    charge_type=ChargeType.ELECTRICITY,
                    label="Jan Electricity Revised",
                    amount_paise=300_000,
                    due_date=date(2026, 1, 15),
                    period_start=date(2026, 1, 1),
                    period_end=date(2026, 1, 31),
                )
            ],
        )
        assert len(replaced) == 1
        assert replaced[0].amount_paise == 300_000

        # Exported M6-BE preview & deposit adjustment
        adj_preview = await billing_service.preview_last_period_adjustment(
            owner.id,
            tenancy_oid,
            end_date=date(2026, 1, 10),
            last_period_mode=LastPeriodMode.PRORATED,
        )
        assert adj_preview.original_amount_paise == 1_000_000
        assert adj_preview.adjusted_amount_paise == 322_581

        dep_pay = await billing_service.apply_deposit_adjustment(
            owner_id=owner.id,
            actor_id=owner.id,
            tenancy_id=tenancy_oid,
            amount_paise=300_000,
            paid_on=date(2026, 1, 10),
        )
        assert dep_pay.reference == "Deposit adjustment"

        # Exported M8-BE summary & balances map
        summary = await billing_service.dues_summary(
            owner.id, property_id=prop["id"], month="2026-01"
        )
        assert summary.expected_paise == 1_300_000
        assert summary.collected_paise == 300_000
        assert summary.pending_paise == 1_000_000
        assert (
            summary.overdue_paise == 700_000
        )  # Jan rent 1M - 300k deposit adj; electricity due Jan 15 not overdue yet

        bmap = await billing_service.get_tenancy_balances_map(owner.id, [tenancy_oid])
        assert bmap[tenancy_oid].outstanding == 1_000_000

        # Cancel bill charges
        cancelled_bill = await billing_service.cancel_charges_for_bill(
            owner_id=owner.id,
            actor_id=owner.id,
            bill_id=bill_id,
        )
        assert len(cancelled_bill) == 1

        # Create a manual charge + payment to test cross-owner 404 across every endpoint
        manual_ch = (
            await async_client.post(
                "/api/v1/charges",
                json={
                    "tenancy_id": tenancy["id"],
                    "type": "other",
                    "label": "Cleaning",
                    "amount_paise": 100_000,
                    "due_date": "2026-01-20",
                },
                headers=auth_headers,
            )
        ).json()
        pay = (
            await async_client.post(
                "/api/v1/payments",
                json={
                    "tenancy_id": tenancy["id"],
                    "amount_paise": 100_000,
                    "paid_on": "2026-01-10",
                    "mode": "cash",
                },
                headers=auth_headers,
            )
        ).json()

        for method, path, body in [
            ("GET", f"/api/v1/tenancies/{tenancy['id']}/ledger", None),
            ("GET", f"/api/v1/tenancies/{tenancy['id']}/balance", None),
            ("POST", f"/api/v1/tenancies/{tenancy['id']}/generate-rent", None),
            ("GET", f"/api/v1/charges/{manual_ch['id']}", None),
            ("PATCH", f"/api/v1/charges/{manual_ch['id']}", {"label": "Hack"}),
            ("POST", f"/api/v1/charges/{manual_ch['id']}/cancel", {"reason": "Hack"}),
            ("GET", f"/api/v1/payments/{pay['id']}", None),
            ("PATCH", f"/api/v1/payments/{pay['id']}", {"notes": "Hack"}),
            ("POST", f"/api/v1/payments/{pay['id']}/cancel", {"reason": "Hack"}),
        ]:
            resp = await async_client.request(
                method, path, json=body, headers=second_owner_headers
            )
            assert resp.status_code == 404, (
                f"{method} {path} returned {resp.status_code}"
            )

        foreign_charges = await async_client.get(
            "/api/v1/charges", headers=second_owner_headers
        )
        assert foreign_charges.status_code == 200
        assert foreign_charges.json()["items"] == []

        foreign_payments = await async_client.get(
            "/api/v1/payments", headers=second_owner_headers
        )
        assert foreign_payments.status_code == 200
        assert foreign_payments.json()["items"] == []


@pytest.mark.asyncio
async def test_reallocation_transaction_rollback_preserves_allocations_and_settlement_sequence(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    freeze_date: Any,
) -> None:
    assert owner.id is not None
    with freeze_date("2026-01-10"):
        _, _, tenancy = await _setup_active_tenancy(
            async_client,
            auth_headers,
            owner_id=owner.id,
            start_date="2026-01-01",
            billing_day=1,
            grace_days=3,
            agreed_rent_paise=1_000_000,
        )
        tenancy_oid = PydanticObjectId(tenancy["id"])

        # Pay 600,000 against 1,000,000 Jan rent -> creates 1 Allocation row (600,000)
        pay_res = await async_client.post(
            "/api/v1/payments",
            json={
                "tenancy_id": tenancy["id"],
                "amount_paise": 600_000,
                "paid_on": "2026-01-05",
                "mode": "upi",
            },
            headers=auth_headers,
        )
        assert pay_res.status_code == 201

        pre_allocs = await Allocation.find(
            Allocation.owner_id == owner.id,
            Allocation.tenancy_id == tenancy_oid,
        ).to_list()
        assert len(pre_allocs) == 1
        pre_alloc_id = pre_allocs[0].id
        assert pre_allocs[0].amount_paise == 600_000

        tenancy_doc = await tenancies_service.get_tenancy_or_404(owner.id, tenancy_oid)

        # 1) Abort transaction after reallocation -> old Allocation row MUST survive intact
        with pytest.raises(RuntimeError, match="Simulated settlement failure"):
            async with transaction() as session:
                await billing_service.adjust_last_period_for_settlement(
                    owner_id=owner.id,
                    actor_id=owner.id,
                    tenancy=tenancy_doc,
                    end_date=date(2026, 1, 10),
                    last_period_mode=LastPeriodMode.PRORATED,
                    session=session,
                )
                bal_in_txn = await billing_service.tenancy_balance(
                    owner.id, tenancy_oid, session=session
                )
                assert bal_in_txn.charged == 322_581
                assert bal_in_txn.allocated == 322_581
                assert bal_in_txn.credit == 277_419
                raise RuntimeError("Simulated settlement failure")

        post_abort_allocs = await Allocation.find(
            Allocation.owner_id == owner.id,
            Allocation.tenancy_id == tenancy_oid,
        ).to_list()
        assert len(post_abort_allocs) == 1
        assert post_abort_allocs[0].id == pre_alloc_id
        assert post_abort_allocs[0].amount_paise == 600_000

        bal_after_abort = await billing_service.tenancy_balance(owner.id, tenancy_oid)
        assert bal_after_abort.charged == 1_000_000
        assert bal_after_abort.allocated == 600_000
        assert bal_after_abort.outstanding == 400_000

        # 2) Successful single-transaction settlement sequence:
        #    add utility/manual charge -> adjust_last_period (full) -> tenancy_balance -> apply_deposit_adjustment
        await async_client.post(
            "/api/v1/charges",
            json={
                "tenancy_id": tenancy["id"],
                "type": "other",
                "label": "Painting",
                "amount_paise": 200_000,
                "due_date": "2026-01-10",
            },
            headers=auth_headers,
        )
        # Current state: charged=1,200,000, paid=600,000, outstanding=600,000
        async with transaction() as session:
            await billing_service.adjust_last_period_for_settlement(
                owner_id=owner.id,
                actor_id=owner.id,
                tenancy=tenancy_doc,
                end_date=date(2026, 1, 10),
                last_period_mode=LastPeriodMode.PRORATED,
                session=session,
            )
            # Charged is now 322,581 + 200,000 = 522,581; paid=600,000 -> allocated=522,581, credit=77,419
            mid_bal = await billing_service.tenancy_balance(
                owner.id, tenancy_oid, session=session
            )
            assert mid_bal.charged == 522_581
            assert mid_bal.allocated == 522_581
            assert mid_bal.outstanding == 0
            assert mid_bal.credit == 77_419

            # Also add a post-prorate charge inside same txn and settle with deposit adjustment
            await billing_service.create_charge_from_bill(
                owner_id=owner.id,
                actor_id=owner.id,
                tenancy_id=tenancy_oid,
                charge_type=ChargeType.ELECTRICITY,
                label="Final Electricity",
                amount_paise=150_000,
                due_date=date(2026, 1, 10),
                bill_id=PydanticObjectId(),
                session=session,
            )
            after_bill_bal = await billing_service.tenancy_balance(
                owner.id, tenancy_oid, session=session
            )
            # 77,419 credit auto-applied -> 72,581 outstanding
            assert after_bill_bal.outstanding == 72_581
            await billing_service.apply_deposit_adjustment(
                owner_id=owner.id,
                actor_id=owner.id,
                tenancy_id=tenancy_oid,
                amount_paise=after_bill_bal.outstanding,
                paid_on=date(2026, 1, 10),
                session=session,
            )
            final_in_txn = await billing_service.tenancy_balance(
                owner.id, tenancy_oid, session=session
            )
            assert final_in_txn.outstanding == 0
            assert final_in_txn.credit == 0

        final_bal = await billing_service.tenancy_balance(owner.id, tenancy_oid)
        assert final_bal.charged == 672_581
        assert final_bal.paid == 672_581
        assert final_bal.allocated == 672_581
        assert final_bal.outstanding == 0
        assert final_bal.credit == 0


@pytest.mark.asyncio
async def test_settlement_full_mode_reallocates_credit_and_catchup_end_generates_final_rent(
    async_client: AsyncClient,
    owner: Any,
    auth_headers: dict[str, str],
    freeze_date: Any,
) -> None:
    assert owner.id is not None
    settings = get_settings()

    # Case 1: Unallocated credit alongside open dues when adjust_last_period_mode="full"
    with freeze_date("2026-02-01"):
        _, _, t1 = await _setup_active_tenancy(
            async_client,
            auth_headers,
            owner_id=owner.id,
            start_date="2026-01-01",
            billing_day=1,
            agreed_rent_paise=1_000_000,
        )
        t1_oid = PydanticObjectId(t1["id"])
        ledger1 = (
            await async_client.get(
                f"/api/v1/tenancies/{t1['id']}/ledger", headers=auth_headers
            )
        ).json()
        jan_ch = next(
            c for c in ledger1["charges"] if c["period_start"] == "2026-01-01"
        )

        # Manual allocation of 400,000 from a 1,200,000 payment -> 800,000 unallocated credit
        # while Jan (600,000) and Feb (1,000,000) remain open.
        pay_res = await async_client.post(
            "/api/v1/payments",
            json={
                "tenancy_id": t1["id"],
                "amount_paise": 1_200_000,
                "paid_on": "2026-02-01",
                "mode": "upi",
                "allocations": [{"charge_id": jan_ch["id"], "amount_paise": 400_000}],
            },
            headers=auth_headers,
        )
        assert pay_res.status_code == 201
        assert pay_res.json()["unallocated_paise"] == 800_000

        t1_doc = await tenancies_service.get_tenancy_or_404(owner.id, t1_oid)
        async with transaction() as session:
            await billing_service.adjust_last_period_for_settlement(
                owner_id=owner.id,
                actor_id=owner.id,
                tenancy=t1_doc,
                end_date=date(2026, 2, 14),
                last_period_mode=LastPeriodMode.FULL,
                session=session,
            )
            bal1 = await billing_service.tenancy_balance(
                owner.id, t1_oid, session=session
            )
            assert bal1.charged == 2_000_000
            assert bal1.paid == 1_200_000
            assert bal1.allocated == 1_200_000
            assert bal1.outstanding == 800_000
            assert bal1.credit == 0

    # Case 2: Scheduled move-out end_date=2026-04-09; server misses 2026-04-01 and runs
    # catch-up on 2026-04-10 -> status_job ends tenancy BEFORE rent_job, yet April 1..9
    # prorated rent (300,000) is still generated and adjusted atomically!
    with freeze_date("2026-03-20"):
        _, _, t2 = await _setup_active_tenancy(
            async_client,
            auth_headers,
            owner_id=owner.id,
            start_date="2026-03-01",
            billing_day=1,
            agreed_rent_paise=1_000_000,
        )
        t2_oid = PydanticObjectId(t2["id"])

        # Preview before April 1 exists projects April 1..30 (1,000,000) -> prorated 300,000
        proj_prev = await billing_service.preview_last_period_adjustment(
            owner.id,
            t2_oid,
            end_date=date(2026, 4, 9),
            last_period_mode=LastPeriodMode.PRORATED,
        )
        assert proj_prev.charge_id is None
        assert proj_prev.original_amount_paise == 1_000_000
        assert proj_prev.adjusted_amount_paise == 300_000
        assert proj_prev.delta_paise == -700_000
        assert proj_prev.will_cancel is False

        # Schedule future move-out on 2026-04-09
        sched_end = await async_client.post(
            f"/api/v1/tenancies/{t2['id']}/end",
            json={"end_date": "2026-04-09", "last_period_mode": "prorated"},
            headers=auth_headers,
        )
        assert sched_end.status_code == 200
        assert sched_end.json()["status"] == "active"

    with freeze_date("2026-04-10"):
        daily = await async_client.post(
            "/api/v1/internal/jobs/run-daily",
            headers={"X-Job-Secret": settings.internal_job_secret},
        )
        assert daily.status_code == 200, daily.text
        assert t2["id"] in daily.json()["status_transitions"]["ended_ids"]

        ledger2 = (
            await async_client.get(
                f"/api/v1/tenancies/{t2['id']}/ledger", headers=auth_headers
            )
        ).json()
        apr_charges = [
            c for c in ledger2["charges"] if c["period_start"] == "2026-04-01"
        ]
        assert len(apr_charges) == 1
        assert apr_charges[0]["amount_paise"] == 300_000
        assert apr_charges[0]["is_edited"] is True
        assert ledger2["balance"]["charged"] == 1_300_000
