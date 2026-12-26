"""Golden ledger scenario YAML runner for pure domain validation."""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import pytest
import yaml
from app.domain.allocation import AllocLine, OpenCharge, OpenPayment, reallocate_all
from app.domain.dues import (
    Balance,
    ChargeStatus,
    charge_status,
    is_overdue,
    tenancy_balance,
)
from app.domain.periods import FirstPeriodMode, Period, period_for, periods_between
from app.domain.rent import (
    LastPeriodMode,
    Revision,
    last_period_adjustment,
    rent_charge_amount,
    rent_for_period,
)

GOLDEN_DIR = Path(__file__).resolve().parents[2] / "golden"
GOLDEN_FILES = sorted(GOLDEN_DIR.glob("*.yaml"))


@dataclass
class _SimCharge:
    charge_id: str
    due_date: date
    created_at: datetime
    amount_paise: int
    period_start: date | None = None
    period_end: date | None = None
    is_rent: bool = False
    cancelled: bool = False

    def to_open(self) -> OpenCharge:
        return OpenCharge(
            charge_id=self.charge_id,
            due_date=self.due_date,
            created_at=self.created_at,
            amount_paise=self.amount_paise,
            cancelled=self.cancelled,
        )


def _parse_date(raw: str) -> date:
    return date.fromisoformat(raw)


def _parse_dt(raw: str) -> datetime:
    return datetime.fromisoformat(raw)


def _period_for_charge(ch: _SimCharge) -> Period:
    assert ch.period_start is not None and ch.period_end is not None
    days = (ch.period_end - ch.period_start).days + 1
    return Period(start=ch.period_start, end=ch.period_end, days=days, is_stub=False)


def test_all_eight_golden_scenarios_exist() -> None:
    expected = {
        "late_payer.yaml",
        "advance_payer.yaml",
        "rent_hike_mid_year.yaml",
        "mid_month_start_prorated.yaml",
        "move_out_prorated.yaml",
        "edited_payment.yaml",
        "cancelled_charge.yaml",
        "credit_consumed_by_next_rent.yaml",
    }
    assert {p.name for p in GOLDEN_FILES} == expected


@pytest.mark.parametrize("scenario_path", GOLDEN_FILES, ids=lambda p: p.stem)
def test_golden_ledger_scenario(scenario_path: Path) -> None:
    scenario: dict[str, Any] = yaml.safe_load(scenario_path.read_text(encoding="utf-8"))
    t_cfg = scenario["tenancy"]

    start_date = _parse_date(t_cfg["start_date"])
    billing_day = int(t_cfg["billing_day"])
    grace_days = int(t_cfg["grace_days"])
    first_mode = FirstPeriodMode(t_cfg["first_period_mode"])
    revisions: list[Revision] = [
        Revision(
            effective_from=start_date, amount_paise=int(t_cfg["initial_rent_paise"])
        )
    ]

    charges: list[_SimCharge] = []
    generated_starts: set[date] = set()
    payments: list[OpenPayment] = []
    allocations: list[AllocLine] = []

    def recompute() -> None:
        nonlocal allocations
        allocations = reallocate_all([c.to_open() for c in charges], payments)

    def allocated_by_charge() -> dict[str, int]:
        by_ch: dict[str, int] = {}
        for line in allocations:
            by_ch[line.charge_id] = by_ch.get(line.charge_id, 0) + line.amount_paise
        return by_ch

    for step in scenario["steps"]:
        action = step["action"]

        if action == "generate_rent":
            as_of = _parse_date(step["as_of"])
            new_charges: list[dict[str, Any]] = []
            for p in periods_between(start_date, billing_day, as_of):
                if p.start in generated_starts:
                    continue
                generated_starts.add(p.start)
                monthly_rent = rent_for_period(revisions, p.start)
                full_days = period_for(billing_day, p.start).days
                amt = rent_charge_amount(p, full_days, monthly_rent, first_mode)
                cid = f"rent_{p.start.isoformat()}"
                created = datetime.combine(p.start, datetime.min.time(), tzinfo=UTC)
                charges.append(
                    _SimCharge(
                        charge_id=cid,
                        due_date=p.start,
                        created_at=created,
                        amount_paise=amt,
                        period_start=p.start,
                        period_end=p.end,
                        is_rent=True,
                    )
                )
                new_charges.append(
                    {
                        "charge_id": cid,
                        "period_start": p.start.isoformat(),
                        "period_end": p.end.isoformat(),
                        "amount_paise": amt,
                    }
                )
            recompute()
            if "expect_new_charges" in step:
                assert new_charges == step["expect_new_charges"]

        elif action == "add_revision":
            revisions.append(
                Revision(
                    effective_from=_parse_date(step["effective_from"]),
                    amount_paise=int(step["amount_paise"]),
                    reason=step.get("reason"),
                )
            )

        elif action == "add_charge":
            charges.append(
                _SimCharge(
                    charge_id=step["charge_id"],
                    due_date=_parse_date(step["due_date"]),
                    created_at=_parse_dt(step["created_at"]),
                    amount_paise=int(step["amount_paise"]),
                )
            )
            recompute()

        elif action == "cancel_charge":
            cid = step["charge_id"]
            for ch in charges:
                if ch.charge_id == cid:
                    ch.cancelled = True
            recompute()

        elif action == "add_payment":
            payments.append(
                OpenPayment(
                    payment_id=step["payment_id"],
                    paid_on=_parse_date(step["paid_on"]),
                    created_at=_parse_dt(step["created_at"]),
                    amount_paise=int(step["amount_paise"]),
                )
            )
            recompute()

        elif action == "edit_payment":
            pid = step["payment_id"]
            new_amt = int(step["amount_paise"])
            payments = [
                replace(p, amount_paise=new_amt) if p.payment_id == pid else p
                for p in payments
            ]
            recompute()

        elif action == "end_tenancy":
            end_date = _parse_date(step["end_date"])
            last_mode = LastPeriodMode(step["last_period_mode"])
            rent_charges = [c for c in charges if c.is_rent and not c.cancelled]
            last_rent = max(rent_charges, key=lambda c: c.period_start or c.due_date)
            p_last = _period_for_charge(last_rent)
            adjusted = last_period_adjustment(
                p_last, end_date, last_rent.amount_paise, last_mode
            )
            if adjusted == 0:
                last_rent.cancelled = True
            else:
                last_rent.amount_paise = adjusted
            recompute()

        elif action == "assert_state":
            as_of = _parse_date(step["as_of"])
            by_ch = allocated_by_charge()
            statuses: dict[str, ChargeStatus] = {}
            overdue_ids: list[str] = []
            amounts: dict[str, int] = {}

            for ch in charges:
                st = charge_status(
                    ch.amount_paise, by_ch.get(ch.charge_id, 0), ch.cancelled
                )
                statuses[ch.charge_id] = st
                amounts[ch.charge_id] = ch.amount_paise
                if is_overdue(ch.due_date, grace_days, as_of, st):
                    overdue_ids.append(ch.charge_id)

            bal = tenancy_balance([c.to_open() for c in charges], payments, allocations)

            if "expect_balance" in step:
                exp = step["expect_balance"]
                assert bal == Balance(
                    charged=exp["charged"],
                    paid=exp["paid"],
                    allocated=exp["allocated"],
                    outstanding=exp["outstanding"],
                    credit=exp["credit"],
                )
            if "expect_overdue_count" in step:
                assert len(overdue_ids) == step["expect_overdue_count"]
            if "expect_overdue_ids" in step:
                assert overdue_ids == step["expect_overdue_ids"]
            if "expect_charge_statuses" in step:
                for cid, exp_st in step["expect_charge_statuses"].items():
                    assert statuses[cid].value == exp_st
            if "expect_charge_amounts" in step:
                for cid, exp_amt in step["expect_charge_amounts"].items():
                    assert amounts[cid] == exp_amt
        else:
            raise AssertionError(f"Unknown golden step action: {action}")
