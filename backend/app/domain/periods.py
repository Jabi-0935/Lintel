# pyright: strict
"""Pure billing-day rent period calculations."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from enum import StrEnum
from typing import Literal, cast

from .money import DomainValidationError, require_strict_int


class FirstPeriodMode(StrEnum):
    FULL = "full"
    PRORATED = "prorated"


FirstPeriodModeInput = FirstPeriodMode | Literal["full", "prorated"]


@dataclass(frozen=True, slots=True)
class Period:
    start: date
    end: date
    days: int
    is_stub: bool


def require_date(value: object, *, field_name: str) -> date:
    # datetime is a subclass of date in Python; reject datetime to keep business dates pure.
    if type(value) is not date:
        raise DomainValidationError(
            "validation_error",
            f"{field_name} must be a datetime.date, got {type(value).__name__}",
            details={"field": field_name},
        )
    return value


def _validate_billing_day(billing_day: object) -> int:
    day = require_strict_int(billing_day, field_name="billing_day")
    if day < 1 or day > 28:
        raise DomainValidationError(
            "validation_error",
            f"billing_day must be between 1 and 28, got {day}",
            details={"field": "billing_day", "value": day},
        )
    return day


def validate_first_period_mode(mode: object) -> FirstPeriodMode:
    if isinstance(mode, FirstPeriodMode):
        return mode
    if isinstance(mode, str):
        try:
            return FirstPeriodMode(mode)
        except ValueError:
            pass
    raise DomainValidationError(
        "validation_error",
        f"invalid first_period_mode: {mode!r}",
        details={"field": "first_period_mode"},
    )


def _add_one_month(year: int, month: int) -> tuple[int, int]:
    if month == 12:
        return year + 1, 1
    return year, month + 1


def _subtract_one_month(year: int, month: int) -> tuple[int, int]:
    if month == 1:
        return year - 1, 12
    return year, month - 1


def _full_period_from_start(start: date) -> Period:
    next_year, next_month = _add_one_month(start.year, start.month)
    next_billing_date = date(next_year, next_month, start.day)
    end = next_billing_date - timedelta(days=1)
    days = (end - start).days + 1
    return Period(start=start, end=end, days=days, is_stub=False)


def period_for(billing_day: int, anchor: date) -> Period:
    """Return the full billing-day period containing anchor."""
    bday = _validate_billing_day(billing_day)
    anchor_date = require_date(anchor, field_name="anchor")
    if anchor_date.day >= bday:
        start = date(anchor_date.year, anchor_date.month, bday)
    else:
        prev_year, prev_month = _subtract_one_month(anchor_date.year, anchor_date.month)
        start = date(prev_year, prev_month, bday)
    return _full_period_from_start(start)


def next_period(p: Period) -> Period:
    """Return the full period immediately following period p (works for stubs and full periods)."""
    if not isinstance(cast(object, p), Period):
        raise DomainValidationError(
            "validation_error",
            f"p must be a Period, got {type(p).__name__}",
            details={"field": "p"},
        )
    require_date(p.start, field_name="p.start")
    require_date(p.end, field_name="p.end")
    if p.end < p.start:
        raise DomainValidationError(
            "validation_error",
            "p.end must be >= p.start",
            details={"start": p.start.isoformat(), "end": p.end.isoformat()},
        )
    next_start = p.end + timedelta(days=1)
    _validate_billing_day(next_start.day)
    return _full_period_from_start(next_start)


def first_period(start: date, billing_day: int, mode: FirstPeriodModeInput) -> Period:
    """Return the first period for a tenancy starting at start (stub if start.day != billing_day)."""
    start_date = require_date(start, field_name="start")
    bday = _validate_billing_day(billing_day)
    validate_first_period_mode(mode)

    containing = period_for(bday, start_date)
    if start_date.day == bday:
        return containing

    days = (containing.end - start_date).days + 1
    return Period(start=start_date, end=containing.end, days=days, is_stub=True)


def periods_between(start: date, billing_day: int, until: date) -> list[Period]:
    """Return all periods starting on or before until; never returns future periods."""
    start_date = require_date(start, field_name="start")
    bday = _validate_billing_day(billing_day)
    until_date = require_date(until, field_name="until")

    if until_date < start_date:
        return []

    result: list[Period] = []
    current = first_period(start_date, bday, FirstPeriodMode.FULL)
    while current.start <= until_date:
        result.append(current)
        current = next_period(current)
    return result
