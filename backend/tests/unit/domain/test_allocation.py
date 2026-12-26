"""Unit tests for app.domain.allocation."""

from __future__ import annotations

from datetime import UTC, date, datetime

import pytest
from app.domain.allocation import (
    AllocLine,
    OpenCharge,
    OpenPayment,
    allocate_fifo,
    reallocate_all,
    validate_manual_allocation,
)
from app.domain.money import DomainValidationError


def _dt(day: int, hour: int = 10) -> datetime:
    return datetime(2026, 1, day, hour, 0, tzinfo=UTC)


def test_allocate_fifo_partial_full_and_overpay() -> None:
    cancelled_ch = OpenCharge(
        "c_cancelled", date(2025, 12, 1), _dt(1), 1000, cancelled=True
    )
    assert cancelled_ch.remaining_paise == 0
    charges = [
        OpenCharge("c3", date(2026, 3, 1), _dt(1), 1000),
        OpenCharge("c1", date(2026, 1, 1), _dt(2), 1000),
        OpenCharge("c2_later", date(2026, 1, 1), _dt(5), 1000),
        cancelled_ch,
    ]
    lines = allocate_fifo(charges, 2500, payment_id="p1")
    assert lines == [
        AllocLine(charge_id="c1", amount_paise=1000, payment_id="p1"),
        AllocLine(charge_id="c2_later", amount_paise=1000, payment_id="p1"),
        AllocLine(charge_id="c3", amount_paise=500, payment_id="p1"),
    ]

    assert allocate_fifo(charges, 0) == []

    over = allocate_fifo(charges, 5000, payment_id="p2")
    assert sum(line.amount_paise for line in over) == 3000


def test_validate_manual_allocation_valid_and_errors() -> None:
    charges = [
        OpenCharge("c1", date(2026, 1, 1), _dt(1), 1000, allocated_paise=200),
        OpenCharge("c2", date(2026, 2, 1), _dt(1), 1000),
        OpenCharge("c3", date(2026, 3, 1), _dt(1), 1000, cancelled=True),
    ]
    valid = validate_manual_allocation(
        charges,
        1500,
        [AllocLine("c2", 1000), ("c1", 300)],
        payment_id="p1",
    )
    assert valid == [
        AllocLine("c2", 1000, "p1"),
        AllocLine("c1", 300, "p1"),
    ]

    with pytest.raises(DomainValidationError) as exc_exceeds:
        validate_manual_allocation(charges, 500, [("c2", 600)])
    assert exc_exceeds.value.code == "payment_exceeds_allocation"

    with pytest.raises(DomainValidationError) as exc_over_charge:
        validate_manual_allocation(charges, 1000, [("c1", 801)])
    assert exc_over_charge.value.code == "allocation_invalid"

    with pytest.raises(DomainValidationError) as exc_cancelled:
        validate_manual_allocation(charges, 1000, [("c3", 500)])
    assert exc_cancelled.value.code == "charge_cancelled"

    with pytest.raises(DomainValidationError) as exc_missing:
        validate_manual_allocation(charges, 1000, [("unknown", 500)])
    assert exc_missing.value.code == "allocation_invalid"

    with pytest.raises(DomainValidationError) as exc_dup:
        validate_manual_allocation(charges, 1000, [("c2", 200), ("c2", 200)])
    assert exc_dup.value.code == "allocation_invalid"


def test_validate_manual_allocation_duplicate_charges_rejected() -> None:
    dup_charges = [
        OpenCharge("c1", date(2026, 1, 1), _dt(1), 1000),
        OpenCharge("c1", date(2026, 2, 1), _dt(1), 1000),
    ]
    with pytest.raises(DomainValidationError) as exc:
        validate_manual_allocation(dup_charges, 500, [("c1", 500)])
    assert exc.value.code == "allocation_invalid"


def test_reallocate_all_deterministic_and_ignores_cancelled() -> None:
    charges = [
        OpenCharge("c2", date(2026, 2, 1), _dt(1), 1000),
        OpenCharge("c1", date(2026, 1, 1), _dt(1), 1000),
        OpenCharge("c_cancel", date(2026, 1, 5), _dt(1), 500, cancelled=True),
    ]
    payments = [
        OpenPayment("p2", date(2026, 2, 2), _dt(2), 1200),
        OpenPayment("p1", date(2026, 1, 5), _dt(1), 600),
        OpenPayment("p_cancel", date(2026, 1, 1), _dt(1), 500, cancelled=True),
    ]
    allocs = reallocate_all(charges, payments)
    assert allocs == [
        AllocLine("c1", 600, "p1"),
        AllocLine("c1", 400, "p2"),
        AllocLine("c2", 800, "p2"),
    ]


def test_allocation_rejects_bad_charge_or_duplicate_ids() -> None:
    bad_charge = OpenCharge("c1", date(2026, 1, 1), _dt(1), 1000, allocated_paise=1200)
    with pytest.raises(DomainValidationError):
        allocate_fifo([bad_charge], 100)

    with pytest.raises(DomainValidationError):
        reallocate_all(
            [
                OpenCharge("c1", date(2026, 1, 1), _dt(1), 100),
                OpenCharge("c1", date(2026, 2, 1), _dt(1), 100),
            ],
            [],
        )
    with pytest.raises(DomainValidationError):
        reallocate_all(
            [],
            [
                OpenPayment("p1", date(2026, 1, 1), _dt(1), 100),
                OpenPayment("p1", date(2026, 1, 2), _dt(1), 100),
            ],
        )
