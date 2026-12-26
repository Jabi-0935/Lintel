# pyright: strict
"""Pure money helpers and paise validation."""

from __future__ import annotations

from typing import NewType

Paise = NewType("Paise", int)


class DomainValidationError(ValueError):
    """Pure domain validation error carrying a contract error code."""

    def __init__(
        self, code: str, message: str, *, details: dict[str, object] | None = None
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}


def require_strict_int(
    value: object, *, field_name: str = "value", code: str = "validation_error"
) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise DomainValidationError(
            code,
            f"{field_name} must be an integer, got {type(value).__name__}",
            details={"field": field_name},
        )
    return value


def validate_paise(
    value: object,
    *,
    allow_zero: bool = True,
    field_name: str = "amount_paise",
    code: str = "validation_error",
) -> Paise:
    """Validate that a monetary value is a strict integer in paise."""
    int_val = require_strict_int(value, field_name=field_name, code=code)
    if int_val < 0 or (not allow_zero and int_val == 0):
        comparator = ">= 0" if allow_zero else "> 0"
        raise DomainValidationError(
            code,
            f"{field_name} must be {comparator}, got {int_val}",
            details={"field": field_name, "value": int_val},
        )
    return Paise(int_val)


def round_half_up(numerator: int, denominator: int) -> int:
    """Round numerator / denominator to nearest integer using half-up (away from zero)."""
    num = require_strict_int(numerator, field_name="numerator")
    den = require_strict_int(denominator, field_name="denominator")
    if den <= 0:
        raise DomainValidationError(
            "validation_error",
            f"denominator must be > 0, got {den}",
            details={"field": "denominator", "value": den},
        )
    if num >= 0:
        return (2 * num + den) // (2 * den)
    return -((2 * (-num) + den) // (2 * den))


def prorate(amount_paise: int, days: int, total_days: int) -> int:
    """Prorate amount_paise by days / total_days using half-up rounding."""
    amt = validate_paise(amount_paise, allow_zero=True, field_name="amount_paise")
    d = require_strict_int(days, field_name="days")
    total = require_strict_int(total_days, field_name="total_days")
    if total <= 0:
        raise DomainValidationError(
            "validation_error",
            f"total_days must be > 0, got {total}",
            details={"field": "total_days", "value": total},
        )
    if d < 0 or d > total:
        raise DomainValidationError(
            "validation_error",
            f"days must be between 0 and total_days ({total}), got {d}",
            details={"field": "days", "value": d, "total_days": total},
        )
    return round_half_up(amt * d, total)


def split_equal(total_paise: int, n: int) -> list[int]:
    """Split total_paise equally into n integer parts; remainder goes to the first k parts."""
    total = validate_paise(total_paise, allow_zero=True, field_name="total_paise")
    count = require_strict_int(n, field_name="n")
    if count <= 0:
        raise DomainValidationError(
            "validation_error",
            f"n must be > 0, got {count}",
            details={"field": "n", "value": count},
        )
    base, remainder = divmod(total, count)
    return [base + 1 if idx < remainder else base for idx in range(count)]
