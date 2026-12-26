"""Unit tests for app.domain.dues."""

from __future__ import annotations

from datetime import UTC, date, datetime

import pytest
from app.domain.allocation import AllocLine, OpenCharge, OpenPayment
from app.domain.dues import (
    Balance,
    ChargeStatus,
    charge_status,
    is_overdue,
    tenancy_balance,
)
from app.domain.money import DomainValidationError


def test_charge_status_states_and_validation() -> None:
    assert charge_status(1000, 0, False) == ChargeStatus.UNPAID
    assert charge_status(1000, 400, False) == ChargeStatus.PARTIAL
    assert charge_status(1000, 1000, False) == ChargeStatus.PAID
    assert charge_status(1000, 0, True) == ChargeStatus.CANCELLED
    assert charge_status(1000, 500, True) == ChargeStatus.CANCELLED

    with pytest.raises(DomainValidationError):
        charge_status(1000, 1001, False)
    with pytest.raises(DomainValidationError):
        charge_status(1000, 0, "no")  # type: ignore[arg-type]


def test_is_overdue_with_grace_days() -> None:
    due = date(2026, 1, 5)
    assert is_overdue(due, 3, date(2026, 1, 8), ChargeStatus.UNPAID) is False
    assert is_overdue(due, 3, date(2026, 1, 9), ChargeStatus.UNPAID) is True
    assert is_overdue(due, 3, date(2026, 1, 9), "partial") is True
    assert is_overdue(due, 3, date(2026, 1, 9), "paid") is False
    assert is_overdue(due, 3, date(2026, 1, 9), ChargeStatus.CANCELLED) is False

    with pytest.raises(DomainValidationError):
        is_overdue(due, -1, date(2026, 1, 9), "unpaid")
    with pytest.raises(DomainValidationError):
        is_overdue(due, 0, date(2026, 1, 9), "unknown")  # type: ignore[arg-type]


def test_tenancy_balance_and_invariants() -> None:
    dt = datetime(2026, 1, 1, tzinfo=UTC)
    charges = [
        OpenCharge("c1", date(2026, 1, 1), dt, 10000),
        OpenCharge("c2", date(2026, 2, 1), dt, 10000),
        OpenCharge("c_cancelled", date(2026, 1, 5), dt, 5000, cancelled=True),
    ]
    payments = [
        OpenPayment("p1", date(2026, 1, 2), dt, 15000),
        OpenPayment("p_cancelled", date(2026, 1, 3), dt, 5000, cancelled=True),
    ]
    allocs = [
        AllocLine("c1", 10000, "p1"),
        AllocLine(
            "c_cancelled", 5000, "p1"
        ),  # stale allocation to cancelled charge ignored
    ]
    bal = tenancy_balance(charges, payments, allocs)
    assert bal == Balance(
        charged=20000,
        paid=15000,
        allocated=10000,
        outstanding=10000,
        credit=5000,
    )

    with pytest.raises(DomainValidationError):
        tenancy_balance(
            [OpenCharge("c1", date(2026, 1, 1), dt, 500)],
            [OpenPayment("p1", date(2026, 1, 1), dt, 1000)],
            [AllocLine("c1", 600, "p1")],
        )
    with pytest.raises(DomainValidationError):
        tenancy_balance(
            [OpenCharge("c1", date(2026, 1, 1), dt, 1000)],
            [OpenPayment("p1", date(2026, 1, 1), dt, 500)],
            [AllocLine("c1", 600, "p1")],
        )
