"""Execute all 8 golden ledger YAML scenarios through real billing.service against Mongo RS."""

from __future__ import annotations

import asyncio
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
import yaml
from app.domain.periods import FirstPeriodMode
from app.domain.rent import LastPeriodMode
from app.jobs import status_job
from app.modules.billing import service as billing_service
from app.modules.billing.models import ChargeType, PaymentMode
from app.modules.billing.schemas import (
    CancelRequest,
    ChargeCreate,
    PaymentCreate,
    PaymentUpdate,
)
from app.modules.tenancies import service as tenancies_service
from app.modules.tenancies.schemas import (
    RentRevisionCreate,
    TenancyCreate,
    TenancyEndRequest,
)
from beanie import PydanticObjectId
from tests.factories import create_owner, create_property, create_tenant, create_unit

GOLDEN_DIR = Path(__file__).resolve().parents[1] / "golden"
GOLDEN_FILES = sorted(GOLDEN_DIR.glob("*.yaml"))


def _parse_date(raw: str) -> date:
    return date.fromisoformat(raw)


def _parse_dt(raw: str) -> datetime:
    return datetime.fromisoformat(raw)


@pytest.mark.asyncio
async def test_all_eight_golden_files_present_for_integration() -> None:
    assert len(GOLDEN_FILES) == 8


@pytest.mark.asyncio
@pytest.mark.parametrize("scenario_path", GOLDEN_FILES, ids=lambda p: p.stem)
async def test_golden_ledger_via_real_billing_service(
    clean_db: Any,
    freeze_date: Any,
    scenario_path: Path,
) -> None:
    raw_yaml = await asyncio.to_thread(scenario_path.read_text, encoding="utf-8")
    scenario: dict[str, Any] = yaml.safe_load(raw_yaml)
    t_cfg = scenario["tenancy"]

    start_date = _parse_date(t_cfg["start_date"])
    billing_day = int(t_cfg["billing_day"])
    grace_days = int(t_cfg["grace_days"])
    first_mode = FirstPeriodMode(t_cfg["first_period_mode"])
    initial_rent_paise = int(t_cfg["initial_rent_paise"])

    owner = await create_owner(name=f"Golden Owner {scenario_path.stem}")
    assert owner.id is not None
    prop = await create_property(owner.id, name=f"Golden Prop {scenario_path.stem}")
    assert prop.id is not None
    unit = await create_unit(
        owner.id,
        prop.id,
        name="1A",
        listed_rent_paise=initial_rent_paise,
    )
    assert unit.id is not None
    tenant = await create_tenant(owner.id, full_name="Golden Tenant")
    assert tenant.id is not None

    # Create tenancy before start_date so status begins as upcoming and step 1
    # generate_rent performs initial rent generation cleanly.
    with freeze_date(start_date - timedelta(days=1)):
        tenancy_read = await tenancies_service.create_tenancy(
            owner_id=owner.id,
            actor_id=owner.id,
            payload=TenancyCreate(
                unit_id=str(unit.id),
                tenant_id=str(tenant.id),
                start_date=start_date,
                agreed_rent_paise=initial_rent_paise,
                billing_day=billing_day,
                grace_days=grace_days,
                first_period_mode=first_mode,
            ),
        )
    tenancy_oid = PydanticObjectId(tenancy_read.id)

    sym_to_charge_id: dict[str, str] = {}
    charge_id_to_sym: dict[str, str] = {}
    sym_to_payment_id: dict[str, str] = {}

    for step in scenario["steps"]:
        action = step["action"]

        if action == "generate_rent":
            as_of = _parse_date(step["as_of"])
            with freeze_date(as_of):
                await status_job.run_status_transitions(as_of)
                tenancy_doc = await tenancies_service.get_tenancy_or_404(
                    owner.id, tenancy_oid
                )
                created = await billing_service.generate_rent_for_tenancy(
                    tenancy_doc, as_of, actor_id=owner.id
                )

            actual_new: list[dict[str, Any]] = []
            for ch in created:
                assert ch.id is not None
                assert ch.period_start is not None and ch.period_end is not None
                sym_id = f"rent_{ch.period_start.isoformat()}"
                real_id = str(ch.id)
                sym_to_charge_id[sym_id] = real_id
                charge_id_to_sym[real_id] = sym_id
                actual_new.append(
                    {
                        "charge_id": sym_id,
                        "period_start": ch.period_start.isoformat(),
                        "period_end": ch.period_end.isoformat(),
                        "amount_paise": ch.amount_paise,
                    }
                )
            if "expect_new_charges" in step:
                assert actual_new == step["expect_new_charges"]

        elif action == "add_revision":
            await tenancies_service.add_rent_revision(
                owner_id=owner.id,
                actor_id=owner.id,
                tenancy_id=tenancy_oid,
                payload=RentRevisionCreate(
                    effective_from=_parse_date(step["effective_from"]),
                    amount_paise=int(step["amount_paise"]),
                    reason=step.get("reason"),
                    force=True,
                ),
            )

        elif action == "add_charge":
            sym_cid = step["charge_id"]
            charge_type = (
                ChargeType.LATE_FEE
                if sym_cid.startswith("late_fee")
                else ChargeType.OTHER
            )
            with freeze_date(_parse_dt(step["created_at"])):
                created_ch = await billing_service.create_manual_charge(
                    owner_id=owner.id,
                    actor_id=owner.id,
                    payload=ChargeCreate(
                        tenancy_id=str(tenancy_oid),
                        type=charge_type,
                        label=sym_cid,
                        amount_paise=int(step["amount_paise"]),
                        due_date=_parse_date(step["due_date"]),
                    ),
                )
            sym_to_charge_id[sym_cid] = created_ch.id
            charge_id_to_sym[created_ch.id] = sym_cid

        elif action == "cancel_charge":
            real_cid = sym_to_charge_id[step["charge_id"]]
            await billing_service.cancel_charge(
                owner_id=owner.id,
                actor_id=owner.id,
                charge_id=real_cid,
                payload=CancelRequest(reason="Golden scenario cancel"),
            )

        elif action == "add_payment":
            sym_pid = step["payment_id"]
            with freeze_date(_parse_dt(step["created_at"])):
                created_pay = await billing_service.create_payment(
                    owner_id=owner.id,
                    actor_id=owner.id,
                    payload=PaymentCreate(
                        tenancy_id=str(tenancy_oid),
                        amount_paise=int(step["amount_paise"]),
                        paid_on=_parse_date(step["paid_on"]),
                        mode=PaymentMode.UPI,
                    ),
                )
            sym_to_payment_id[sym_pid] = created_pay.id

        elif action == "edit_payment":
            real_pid = sym_to_payment_id[step["payment_id"]]
            await billing_service.update_payment(
                owner_id=owner.id,
                actor_id=owner.id,
                payment_id=real_pid,
                payload=PaymentUpdate(amount_paise=int(step["amount_paise"])),
            )

        elif action == "end_tenancy":
            end_date = _parse_date(step["end_date"])
            with freeze_date(end_date):
                await tenancies_service.end_tenancy(
                    owner_id=owner.id,
                    actor_id=owner.id,
                    tenancy_id=tenancy_oid,
                    payload=TenancyEndRequest(
                        end_date=end_date,
                        last_period_mode=LastPeriodMode(step["last_period_mode"]),
                    ),
                )

        elif action == "assert_state":
            as_of = _parse_date(step["as_of"])
            with freeze_date(as_of):
                ledger = await billing_service.get_tenancy_ledger(
                    owner_id=owner.id,
                    tenancy_id=tenancy_oid,
                    as_of=as_of,
                )

            if "expect_balance" in step:
                exp = step["expect_balance"]
                assert ledger.balance.charged == exp["charged"]
                assert ledger.balance.paid == exp["paid"]
                assert ledger.balance.allocated == exp["allocated"]
                assert ledger.balance.outstanding == exp["outstanding"]
                assert ledger.balance.credit == exp["credit"]

            overdue_syms = [
                charge_id_to_sym[ch.id] for ch in ledger.charges if ch.is_overdue
            ]
            if "expect_overdue_count" in step:
                assert len(overdue_syms) == step["expect_overdue_count"]
            if "expect_overdue_ids" in step:
                assert set(overdue_syms) == set(step["expect_overdue_ids"])

            status_by_sym = {
                charge_id_to_sym[ch.id]: ch.status.value for ch in ledger.charges
            }
            if "expect_charge_statuses" in step:
                for sym_cid, exp_st in step["expect_charge_statuses"].items():
                    assert status_by_sym[sym_cid] == exp_st

            amount_by_sym = {
                charge_id_to_sym[ch.id]: ch.amount_paise for ch in ledger.charges
            }
            if "expect_charge_amounts" in step:
                for sym_cid, exp_amt in step["expect_charge_amounts"].items():
                    assert amount_by_sym[sym_cid] == exp_amt

        else:
            raise AssertionError(f"Unknown golden step action: {action}")
