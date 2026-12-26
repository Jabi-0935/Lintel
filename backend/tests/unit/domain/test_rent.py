"""Unit tests for app.domain.rent."""

from __future__ import annotations

from datetime import date

import pytest
from app.domain.money import DomainValidationError
from app.domain.periods import FirstPeriodMode, first_period, period_for
from app.domain.rent import (
    LastPeriodMode,
    Revision,
    last_period_adjustment,
    rent_charge_amount,
    rent_for_period,
)


def test_rent_for_period_revision_mid_period_applies_next_period() -> None:
    revs = [
        Revision(effective_from=date(2026, 1, 1), amount_paise=1000000),
        Revision(effective_from=date(2026, 6, 15), amount_paise=1150000, reason="Hike"),
    ]
    assert rent_for_period(revs, date(2026, 6, 1)) == 1000000
    assert rent_for_period(revs, date(2026, 6, 15)) == 1150000
    assert rent_for_period(revs, date(2026, 7, 1)) == 1150000


def test_rent_for_period_tie_breaker_and_validation() -> None:
    revs = [
        Revision(effective_from=date(2026, 1, 1), amount_paise=1000000),
        Revision(effective_from=date(2026, 1, 1), amount_paise=1050000),
    ]
    assert rent_for_period(revs, date(2026, 1, 1)) == 1050000

    with pytest.raises(DomainValidationError) as exc_empty:
        rent_for_period([], date(2026, 1, 1))
    assert exc_empty.value.code == "rent_revision_invalid"

    with pytest.raises(DomainValidationError) as exc_future:
        rent_for_period(revs, date(2025, 12, 31))
    assert exc_future.value.code == "rent_revision_invalid"


def test_rent_charge_amount_full_vs_prorated() -> None:
    full_p = period_for(1, date(2026, 1, 1))
    assert (
        rent_charge_amount(full_p, full_p.days, 1000000, FirstPeriodMode.PRORATED)
        == 1000000
    )

    stub_p = first_period(date(2026, 1, 15), 1, FirstPeriodMode.PRORATED)
    full_containing = period_for(1, stub_p.start)
    assert rent_charge_amount(stub_p, full_containing.days, 1000000, "full") == 1000000
    assert (
        rent_charge_amount(stub_p, full_containing.days, 1000000, "prorated") == 548387
    )


def test_rent_charge_amount_validation() -> None:
    p = period_for(1, date(2026, 1, 1))
    with pytest.raises(DomainValidationError):
        rent_charge_amount("bad", 31, 10000, "full")  # type: ignore[arg-type]
    with pytest.raises(DomainValidationError):
        rent_charge_amount(p, 0, 10000, "full")
    with pytest.raises(DomainValidationError):
        rent_charge_amount(p, 28, 10000, "full")


def test_last_period_adjustment_modes() -> None:
    p = period_for(1, date(2026, 1, 1))
    assert (
        last_period_adjustment(p, date(2026, 1, 10), 10000, LastPeriodMode.PRORATED)
        == 3226
    )
    assert last_period_adjustment(p, date(2026, 1, 10), 10000, "full") == 10000
    assert last_period_adjustment(p, date(2026, 1, 10), 10000, "none") == 0
    assert last_period_adjustment(p, date(2026, 1, 31), 10000, "prorated") == 10000


def test_last_period_adjustment_validation() -> None:
    p = period_for(1, date(2026, 1, 1))
    with pytest.raises(DomainValidationError):
        last_period_adjustment("bad", date(2026, 1, 10), 10000, "full")  # type: ignore[arg-type]
    with pytest.raises(DomainValidationError):
        last_period_adjustment(p, date(2026, 2, 1), 10000, "prorated")
    with pytest.raises(DomainValidationError):
        last_period_adjustment(p, date(2026, 1, 10), 10000, "bogus")  # type: ignore[arg-type]
