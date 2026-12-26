# pyright: strict
"""Pure charge status, overdue, and tenancy balance calculations."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from enum import StrEnum
from typing import Literal, Protocol, cast

from .money import DomainValidationError, require_strict_int, validate_paise
from .periods import require_date


class ChargeStatus(StrEnum):
    UNPAID = "unpaid"
    PARTIAL = "partial"
    PAID = "paid"
    CANCELLED = "cancelled"


ChargeStatusInput = ChargeStatus | Literal["unpaid", "partial", "paid", "cancelled"]


class ChargeLike(Protocol):
    @property
    def amount_paise(self) -> int: ...

    @property
    def cancelled(self) -> bool: ...


class PaymentLike(Protocol):
    @property
    def amount_paise(self) -> int: ...

    @property
    def cancelled(self) -> bool: ...


class AllocationLike(Protocol):
    @property
    def amount_paise(self) -> int: ...


@dataclass(frozen=True, slots=True)
class Balance:
    charged: int
    paid: int
    allocated: int
    outstanding: int
    credit: int


def _validate_charge_status(status: object) -> ChargeStatus:
    if isinstance(status, ChargeStatus):
        return status
    if isinstance(status, str):
        try:
            return ChargeStatus(status)
        except ValueError:
            pass
    raise DomainValidationError(
        "validation_error",
        f"invalid charge status: {status!r}",
        details={"field": "status"},
    )


def charge_status(amount: int, allocated: int, cancelled: bool) -> ChargeStatus:
    """Derive ChargeStatus from charge amount, allocated amount, and cancellation flag."""
    if not isinstance(cast(object, cancelled), bool):
        raise DomainValidationError(
            "validation_error",
            f"cancelled must be a bool, got {type(cancelled).__name__}",
            details={"field": "cancelled"},
        )
    amt = validate_paise(amount, allow_zero=False, field_name="amount")
    alloc = validate_paise(allocated, allow_zero=True, field_name="allocated")
    if alloc > amt:
        raise DomainValidationError(
            "allocation_invalid",
            f"allocated ({alloc}) cannot exceed charge amount ({amt})",
            details={"amount": amt, "allocated": alloc},
        )
    if cancelled:
        return ChargeStatus.CANCELLED
    if alloc == 0:
        return ChargeStatus.UNPAID
    if alloc < amt:
        return ChargeStatus.PARTIAL
    return ChargeStatus.PAID


def is_overdue(
    due_date: date,
    grace_days: int,
    today: date,
    status: ChargeStatusInput,
) -> bool:
    """Return True iff today > due_date + grace_days and status is unpaid or partial."""
    due = require_date(due_date, field_name="due_date")
    today_date = require_date(today, field_name="today")
    grace = require_strict_int(grace_days, field_name="grace_days")
    if grace < 0:
        raise DomainValidationError(
            "validation_error",
            f"grace_days must be >= 0, got {grace}",
            details={"field": "grace_days", "value": grace},
        )
    parsed_status = _validate_charge_status(status)
    if parsed_status in (ChargeStatus.PAID, ChargeStatus.CANCELLED):
        return False
    return today_date > (due + timedelta(days=grace))


def tenancy_balance(
    charges: Sequence[ChargeLike],
    payments: Sequence[PaymentLike],
    allocations: Sequence[AllocationLike],
) -> Balance:
    """Compute derived tenancy balance metrics from charges, payments, and allocations."""
    cancelled_charge_ids: set[str] = set()
    charged = 0
    for ch in charges:
        amt = validate_paise(
            ch.amount_paise, allow_zero=False, field_name="charge.amount_paise"
        )
        if ch.cancelled:
            cid = getattr(ch, "charge_id", None)
            if isinstance(cid, str) and cid:
                cancelled_charge_ids.add(cid)
        else:
            charged += amt

    cancelled_payment_ids: set[str] = set()
    paid = 0
    for pay in payments:
        amt = validate_paise(
            pay.amount_paise, allow_zero=False, field_name="payment.amount_paise"
        )
        if pay.cancelled:
            pid = getattr(pay, "payment_id", None)
            if isinstance(pid, str) and pid:
                cancelled_payment_ids.add(pid)
        else:
            paid += amt

    allocated = 0
    for alloc in allocations:
        amt = validate_paise(
            alloc.amount_paise, allow_zero=False, field_name="allocation.amount_paise"
        )
        cid = getattr(alloc, "charge_id", None)
        pid = getattr(alloc, "payment_id", None)
        if (isinstance(cid, str) and cid in cancelled_charge_ids) or (
            isinstance(pid, str) and pid in cancelled_payment_ids
        ):
            continue
        allocated += amt

    if allocated > charged:
        raise DomainValidationError(
            "allocation_invalid",
            f"total allocated ({allocated}) exceeds total charged ({charged})",
            details={"allocated": allocated, "charged": charged},
        )
    if allocated > paid:
        raise DomainValidationError(
            "allocation_invalid",
            f"total allocated ({allocated}) exceeds total paid ({paid})",
            details={"allocated": allocated, "paid": paid},
        )

    return Balance(
        charged=charged,
        paid=paid,
        allocated=allocated,
        outstanding=charged - allocated,
        credit=paid - allocated,
    )
