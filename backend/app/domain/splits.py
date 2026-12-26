# pyright: strict
"""Pure property-level utility bill splitting helpers."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Literal, cast

from .money import DomainValidationError, split_equal, validate_paise


class SplitMode(StrEnum):
    EQUAL = "equal"
    MANUAL = "manual"
    OWNER_PAYS = "owner_pays"


SplitModeInput = SplitMode | Literal["equal", "manual", "owner_pays"]


@dataclass(frozen=True, slots=True)
class SplitShare:
    unit_id: str
    amount_paise: int


def _empty_warnings() -> list[str]:
    return []


@dataclass(frozen=True, slots=True)
class SplitResult:
    shares: list[SplitShare]
    owner_absorbed: int
    warnings: list[str] = field(default_factory=_empty_warnings)


def _validate_split_mode(mode: object) -> SplitMode:
    if isinstance(mode, SplitMode):
        return mode
    if isinstance(mode, str):
        try:
            return SplitMode(mode)
        except ValueError:
            pass
    raise DomainValidationError(
        "bill_split_invalid",
        f"invalid split_mode: {mode!r}",
        details={"field": "split_mode"},
    )


def split_property_bill(
    total_paise: int,
    mode: SplitModeInput,
    unit_ids_in_order: Sequence[str],
    manual_shares: Mapping[str, int] | None = None,
) -> SplitResult:
    """Split a property-level utility bill across occupied units or absorb by owner."""
    total = validate_paise(
        total_paise,
        allow_zero=False,
        field_name="total_paise",
        code="bill_split_invalid",
    )
    parsed_mode = _validate_split_mode(mode)

    ordered_units: list[str] = []
    seen_units: set[str] = set()
    for uid in unit_ids_in_order:
        if not isinstance(cast(object, uid), str) or not uid:
            raise DomainValidationError(
                "bill_split_invalid",
                "unit_ids_in_order must contain non-empty strings",
                details={"field": "unit_ids_in_order"},
            )
        if uid in seen_units:
            raise DomainValidationError(
                "bill_split_invalid",
                f"duplicate unit_id {uid} in unit_ids_in_order",
                details={"unit_id": uid},
            )
        seen_units.add(uid)
        ordered_units.append(uid)

    if parsed_mode == SplitMode.OWNER_PAYS:
        return SplitResult(shares=[], owner_absorbed=total, warnings=[])

    if parsed_mode == SplitMode.EQUAL:
        if not ordered_units:
            return SplitResult(
                shares=[],
                owner_absorbed=total,
                warnings=[
                    "No occupied units in billing period; entire bill absorbed by owner."
                ],
            )
        parts = split_equal(total, len(ordered_units))
        shares = [
            SplitShare(unit_id=uid, amount_paise=part)
            for uid, part in zip(ordered_units, parts, strict=True)
            if part > 0
        ]
        allocated = sum(s.amount_paise for s in shares)
        return SplitResult(shares=shares, owner_absorbed=total - allocated, warnings=[])

    # Manual split mode
    if manual_shares is None:
        raise DomainValidationError(
            "bill_split_invalid",
            "manual_shares is required when split_mode is 'manual'",
            details={"field": "manual_shares"},
        )

    validated_manual: dict[str, int] = {}
    for uid, amt in manual_shares.items():
        if uid not in seen_units:
            raise DomainValidationError(
                "bill_split_invalid",
                f"unit_id {uid} is not in eligible occupied units",
                details={"unit_id": uid},
            )
        validated_manual[uid] = validate_paise(
            amt,
            allow_zero=True,
            field_name=f"manual_shares[{uid}]",
            code="bill_split_invalid",
        )

    allocated = sum(validated_manual.values())
    if allocated > total:
        raise DomainValidationError(
            "bill_split_invalid",
            f"sum of manual shares ({allocated}) exceeds total bill amount ({total})",
            details={"allocated": allocated, "total_paise": total},
        )

    shares = [
        SplitShare(unit_id=uid, amount_paise=validated_manual[uid])
        for uid in ordered_units
        if validated_manual.get(uid, 0) > 0
    ]
    owner_absorbed = total - allocated
    warnings: list[str] = []
    if not ordered_units:
        warnings.append(
            "No occupied units in billing period; entire bill absorbed by owner."
        )
    elif owner_absorbed > 0:
        warnings.append("Unallocated remainder absorbed by owner.")

    return SplitResult(shares=shares, owner_absorbed=owner_absorbed, warnings=warnings)
