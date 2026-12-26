# pyright: strict
"""Pure deterministic payment-to-charge allocation engine."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime

from .money import DomainValidationError, validate_paise


@dataclass(frozen=True, slots=True)
class OpenCharge:
    charge_id: str
    due_date: date
    created_at: datetime
    amount_paise: int
    allocated_paise: int = 0
    cancelled: bool = False

    @property
    def remaining_paise(self) -> int:
        if self.cancelled:
            return 0
        return max(0, self.amount_paise - self.allocated_paise)


@dataclass(frozen=True, slots=True)
class OpenPayment:
    payment_id: str
    paid_on: date
    created_at: datetime
    amount_paise: int
    cancelled: bool = False


@dataclass(frozen=True, slots=True)
class AllocLine:
    charge_id: str
    amount_paise: int
    payment_id: str = ""


def _validate_charge(charge: OpenCharge) -> None:
    validate_paise(
        charge.amount_paise, allow_zero=False, field_name="charge.amount_paise"
    )
    validate_paise(
        charge.allocated_paise, allow_zero=True, field_name="charge.allocated_paise"
    )
    if charge.allocated_paise > charge.amount_paise:
        raise DomainValidationError(
            "allocation_invalid",
            f"charge {charge.charge_id} allocated_paise ({charge.allocated_paise}) exceeds amount_paise ({charge.amount_paise})",
            details={"charge_id": charge.charge_id},
        )


def _charge_sort_key(charge: OpenCharge) -> tuple[date, datetime, str]:
    return (charge.due_date, charge.created_at, charge.charge_id)


def _payment_sort_key(payment: OpenPayment) -> tuple[date, datetime, str]:
    return (payment.paid_on, payment.created_at, payment.payment_id)


def allocate_fifo(
    charges: Sequence[OpenCharge],
    available_paise: int,
    *,
    payment_id: str = "",
) -> list[AllocLine]:
    """Allocate available_paise across open charges ordered by due_date, then created_at."""
    remaining = validate_paise(
        available_paise, allow_zero=True, field_name="available_paise"
    )
    for ch in charges:
        _validate_charge(ch)

    if remaining == 0:
        return []

    ordered = sorted(
        (ch for ch in charges if not ch.cancelled and ch.remaining_paise > 0),
        key=_charge_sort_key,
    )
    lines: list[AllocLine] = []
    for ch in ordered:
        if remaining == 0:
            break
        take = min(remaining, ch.remaining_paise)
        if take > 0:
            lines.append(
                AllocLine(
                    charge_id=ch.charge_id, amount_paise=take, payment_id=payment_id
                )
            )
            remaining -= take
    return lines


def validate_manual_allocation(
    charges: Sequence[OpenCharge],
    available_paise: int,
    requested: Sequence[AllocLine | tuple[str, int]],
    *,
    payment_id: str = "",
) -> list[AllocLine]:
    """Validate explicit manual allocation lines against charges and available payment amount."""
    available = validate_paise(
        available_paise, allow_zero=False, field_name="available_paise"
    )

    by_id: dict[str, OpenCharge] = {}
    for ch in charges:
        _validate_charge(ch)
        if ch.charge_id in by_id:
            raise DomainValidationError(
                "allocation_invalid",
                f"duplicate charge_id {ch.charge_id} in charges list",
                details={"charge_id": ch.charge_id},
            )
        by_id[ch.charge_id] = ch

    seen_targets: set[str] = set()
    lines: list[AllocLine] = []
    total_requested = 0

    for item in requested:
        if isinstance(item, AllocLine):
            charge_id = item.charge_id
            amt = item.amount_paise
        else:
            charge_id, amt = item

        alloc_amt = validate_paise(
            amt,
            allow_zero=False,
            field_name="amount_paise",
            code="allocation_invalid",
        )
        if charge_id in seen_targets:
            raise DomainValidationError(
                "allocation_invalid",
                f"duplicate allocation for charge_id {charge_id}",
                details={"charge_id": charge_id},
            )
        seen_targets.add(charge_id)

        target = by_id.get(charge_id)
        if target is None:
            raise DomainValidationError(
                "allocation_invalid",
                f"charge_id {charge_id} not found",
                details={"charge_id": charge_id},
            )
        if target.cancelled:
            raise DomainValidationError(
                "charge_cancelled",
                f"cannot allocate to cancelled charge {charge_id}",
                details={"charge_id": charge_id},
            )
        if alloc_amt > target.remaining_paise:
            raise DomainValidationError(
                "allocation_invalid",
                f"allocation {alloc_amt} exceeds remaining charge balance {target.remaining_paise} for {charge_id}",
                details={
                    "charge_id": charge_id,
                    "remaining_paise": target.remaining_paise,
                },
            )

        total_requested += alloc_amt
        if total_requested > available:
            raise DomainValidationError(
                "payment_exceeds_allocation",
                f"total manual allocation ({total_requested}) exceeds payment amount ({available})",
                details={
                    "total_requested": total_requested,
                    "available_paise": available,
                },
            )

        lines.append(
            AllocLine(
                charge_id=charge_id, amount_paise=alloc_amt, payment_id=payment_id
            )
        )

    return lines


def reallocate_all(
    charges: Sequence[OpenCharge],
    payments: Sequence[OpenPayment],
) -> list[AllocLine]:
    """Recompute all allocations deterministically from scratch (oldest payment to oldest due charge)."""
    active_charges: list[OpenCharge] = []
    seen_charge_ids: set[str] = set()
    for ch in charges:
        _validate_charge(ch)
        if ch.charge_id in seen_charge_ids:
            raise DomainValidationError(
                "allocation_invalid",
                f"duplicate charge_id {ch.charge_id}",
                details={"charge_id": ch.charge_id},
            )
        seen_charge_ids.add(ch.charge_id)
        if not ch.cancelled:
            active_charges.append(
                OpenCharge(
                    charge_id=ch.charge_id,
                    due_date=ch.due_date,
                    created_at=ch.created_at,
                    amount_paise=ch.amount_paise,
                    allocated_paise=0,
                    cancelled=False,
                )
            )

    active_payments: list[OpenPayment] = []
    seen_payment_ids: set[str] = set()
    for pay in payments:
        validate_paise(
            pay.amount_paise, allow_zero=False, field_name="payment.amount_paise"
        )
        if pay.payment_id in seen_payment_ids:
            raise DomainValidationError(
                "allocation_invalid",
                f"duplicate payment_id {pay.payment_id}",
                details={"payment_id": pay.payment_id},
            )
        seen_payment_ids.add(pay.payment_id)
        if not pay.cancelled:
            active_payments.append(pay)

    active_charges.sort(key=_charge_sort_key)
    active_payments.sort(key=_payment_sort_key)

    charge_remaining: dict[str, int] = {
        ch.charge_id: ch.amount_paise for ch in active_charges
    }
    charge_idx = 0
    lines: list[AllocLine] = []

    for pay in active_payments:
        pay_rem = pay.amount_paise
        while pay_rem > 0 and charge_idx < len(active_charges):
            ch = active_charges[charge_idx]
            rem_ch = charge_remaining[ch.charge_id]
            take = min(pay_rem, rem_ch)
            lines.append(
                AllocLine(
                    charge_id=ch.charge_id, amount_paise=take, payment_id=pay.payment_id
                )
            )
            pay_rem -= take
            charge_remaining[ch.charge_id] = rem_ch - take
            if charge_remaining[ch.charge_id] == 0:
                charge_idx += 1

    return lines
