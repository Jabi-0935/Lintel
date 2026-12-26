"""Unit tests for app.domain.periods."""

from __future__ import annotations

from datetime import UTC, date, datetime

import pytest
from app.domain.money import DomainValidationError
from app.domain.periods import (
    FirstPeriodMode,
    Period,
    first_period,
    next_period,
    period_for,
    periods_between,
)


def test_period_for_billing_day_1_calendar_months() -> None:
    p_jan = period_for(1, date(2026, 1, 15))
    assert p_jan == Period(date(2026, 1, 1), date(2026, 1, 31), 31, False)

    p_feb_non_leap = period_for(1, date(2026, 2, 28))
    assert p_feb_non_leap == Period(date(2026, 2, 1), date(2026, 2, 28), 28, False)

    p_feb_leap = period_for(1, date(2024, 2, 29))
    assert p_feb_leap == Period(date(2024, 2, 1), date(2024, 2, 29), 29, False)


def test_period_for_billing_day_3_and_year_rollover() -> None:
    p = period_for(3, date(2026, 2, 2))
    assert p == Period(date(2026, 1, 3), date(2026, 2, 2), 31, False)

    p_next = period_for(3, date(2026, 2, 3))
    assert p_next == Period(date(2026, 2, 3), date(2026, 3, 2), 28, False)

    p_dec_jan = period_for(15, date(2026, 1, 10))
    assert p_dec_jan == Period(date(2025, 12, 15), date(2026, 1, 14), 31, False)


def test_period_for_billing_day_28_and_leap_year() -> None:
    p_non_leap = period_for(28, date(2026, 2, 28))
    assert p_non_leap == Period(date(2026, 2, 28), date(2026, 3, 27), 28, False)

    p_leap = period_for(28, date(2024, 2, 29))
    assert p_leap == Period(date(2024, 2, 28), date(2024, 3, 27), 29, False)


def test_first_period_full_and_stub_spanning_month_boundary() -> None:
    exact = first_period(date(2026, 2, 3), 3, FirstPeriodMode.PRORATED)
    assert exact == Period(date(2026, 2, 3), date(2026, 3, 2), 28, False)

    stub_same_month = first_period(date(2026, 1, 20), 25, "prorated")
    assert stub_same_month == Period(date(2026, 1, 20), date(2026, 1, 24), 5, True)

    stub_cross_month = first_period(date(2026, 1, 28), 3, "full")
    assert stub_cross_month == Period(date(2026, 1, 28), date(2026, 2, 2), 6, True)
    assert next_period(stub_cross_month) == Period(
        date(2026, 2, 3), date(2026, 3, 2), 28, False
    )


def test_periods_between_never_returns_future() -> None:
    # Upcoming tenancy
    assert periods_between(date(2026, 4, 1), 1, date(2026, 3, 31)) == []

    # Stub + Feb + Mar up to March 1 (does not include April)
    ps = periods_between(date(2026, 1, 15), 1, date(2026, 3, 1))
    assert ps == [
        Period(date(2026, 1, 15), date(2026, 1, 31), 17, True),
        Period(date(2026, 2, 1), date(2026, 2, 28), 28, False),
        Period(date(2026, 3, 1), date(2026, 3, 31), 31, False),
    ]

    # Stop right before billing day
    ps_before = periods_between(date(2026, 1, 15), 1, date(2026, 2, 28))
    assert len(ps_before) == 2


def test_period_validation_errors() -> None:
    with pytest.raises(DomainValidationError):
        period_for(0, date(2026, 1, 1))
    with pytest.raises(DomainValidationError):
        period_for(29, date(2026, 1, 1))
    with pytest.raises(DomainValidationError):
        period_for(True, date(2026, 1, 1))
    with pytest.raises(DomainValidationError):
        period_for(1, datetime(2026, 1, 1, tzinfo=UTC))  # type: ignore[arg-type]
    with pytest.raises(DomainValidationError):
        first_period(date(2026, 1, 1), 1, "invalid")  # type: ignore[arg-type]
    with pytest.raises(DomainValidationError):
        next_period("not-a-period")  # type: ignore[arg-type]
    with pytest.raises(DomainValidationError):
        next_period(Period(date(2026, 2, 10), date(2026, 2, 1), 1, False))
