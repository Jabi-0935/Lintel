# pyright: strict
"""Pure rent revision and period charge calculation helpers."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from enum import StrEnum
from typing import Literal, cast

from .money import DomainValidationError, prorate, validate_paise
from .periods import (
    FirstPeriodMode,
    FirstPeriodModeInput,
    Period,
    require_date,
    validate_first_period_mode,
)


class LastPeriodMode(StrEnum):
    FULL = "full"
    PRORATED = "prorated"
    NONE = "none"


LastPeriodModeInput = LastPeriodMode | Literal["full", "prorated", "none"]


@dataclass(frozen=True, slots=True)
class Revision:
    effective_from: date
    amount_paise: int
    reason: str | None = None


def _validate_last_period_mode(mode: object) -> LastPeriodMode:
    if isinstance(mode, LastPeriodMode):
        return mode
    if isinstance(mode, str):
        try:
            return LastPeriodMode(mode)
        except ValueError:
            pass
    raise DomainValidationError(
        "validation_error",
        f"invalid last_period_mode: {mode!r}",
        details={"field": "last_period_mode"},
    )


def rent_for_period(revisions: Sequence[Revision], period_start: date) -> int:
    """Resolve the applicable monthly rent in paise for period_start."""
    target_date = require_date(period_start, field_name="period_start")
    if not revisions:
        raise DomainValidationError(
            "rent_revision_invalid",
            "revisions cannot be empty",
            details={"field": "revisions"},
        )

    applicable: tuple[date, int, int] | None = None
    for idx, rev in enumerate(revisions):
        eff = require_date(rev.effective_from, field_name="effective_from")
        amt = validate_paise(
            rev.amount_paise,
            allow_zero=False,
            field_name="amount_paise",
            code="rent_revision_invalid",
        )
        if eff <= target_date:
            candidate = (eff, idx, amt)
            if applicable is None or (candidate[0], candidate[1]) > (
                applicable[0],
                applicable[1],
            ):
                applicable = candidate

    if applicable is None:
        raise DomainValidationError(
            "rent_revision_invalid",
            f"no rent revision effective on or before {target_date.isoformat()}",
            details={"period_start": target_date.isoformat()},
        )
    return applicable[2]


def rent_charge_amount(
    period: Period,
    full_period_days: int,
    rent_paise: int,
    mode: FirstPeriodModeInput,
) -> int:
    """Compute the rent charge amount for a period, prorating stubs when mode='prorated'."""
    if not isinstance(cast(object, period), Period):
        raise DomainValidationError(
            "validation_error",
            f"period must be a Period, got {type(period).__name__}",
            details={"field": "period"},
        )
    rent = validate_paise(rent_paise, allow_zero=False, field_name="rent_paise")
    parsed_mode = validate_first_period_mode(mode)
    if full_period_days <= 0:
        raise DomainValidationError(
            "validation_error",
            f"full_period_days must be > 0, got {full_period_days}",
            details={"field": "full_period_days", "value": full_period_days},
        )
    if period.days <= 0 or period.days > full_period_days:
        raise DomainValidationError(
            "validation_error",
            f"period.days ({period.days}) must be between 1 and full_period_days ({full_period_days})",
            details={"period_days": period.days, "full_period_days": full_period_days},
        )

    if not period.is_stub or parsed_mode == FirstPeriodMode.FULL:
        return rent
    return prorate(rent, period.days, full_period_days)


def last_period_adjustment(
    period: Period,
    end_date: date,
    rent_paise: int,
    mode: LastPeriodModeInput,
) -> int:
    """Compute adjusted final charge amount when tenancy ends inside period; returns 0 for mode='none'."""
    if not isinstance(cast(object, period), Period):
        raise DomainValidationError(
            "validation_error",
            f"period must be a Period, got {type(period).__name__}",
            details={"field": "period"},
        )
    move_out = require_date(end_date, field_name="end_date")
    rent = validate_paise(rent_paise, allow_zero=True, field_name="rent_paise")
    parsed_mode = _validate_last_period_mode(mode)

    if move_out < period.start or move_out > period.end:
        raise DomainValidationError(
            "validation_error",
            f"end_date ({move_out.isoformat()}) must fall within period {period.start.isoformat()}..{period.end.isoformat()}",
            details={
                "end_date": move_out.isoformat(),
                "period_start": period.start.isoformat(),
                "period_end": period.end.isoformat(),
            },
        )

    if parsed_mode == LastPeriodMode.NONE:
        return 0
    if parsed_mode == LastPeriodMode.FULL:
        return rent
    occupied_days = (move_out - period.start).days + 1
    return prorate(rent, occupied_days, period.days)
