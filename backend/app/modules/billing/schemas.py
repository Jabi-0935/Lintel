# pyright: strict
"""Billing API Pydantic schemas."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal

from pydantic import Field, field_validator

from app.core.pagination import CursorPage
from app.core.schemas import (
    BusinessDate,
    NonNegativePaiseInt,
    ObjectIdStr,
    PaiseInt,
    StrictBaseModel,
)
from app.domain.dues import ChargeStatus
from app.modules.billing.models import ChargeSource, ChargeType, PaymentMode

MANUAL_CHARGE_TYPES: frozenset[ChargeType] = frozenset(
    {ChargeType.LATE_FEE, ChargeType.OTHER}
)


def _strip_optional(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    return stripped if stripped else None


def _strip_required(value: str, field_name: str) -> str:
    stripped = value.strip()
    if not stripped:
        raise ValueError(f"{field_name} cannot be blank")
    return stripped


def _empty_charge_allocations() -> list[ChargeAllocationRead]:
    return []


def _empty_payment_allocations() -> list[PaymentAllocationRead]:
    return []


def _empty_warnings() -> list[str]:
    return []


class CancelRequest(StrictBaseModel):
    reason: str = Field(min_length=1, max_length=500)

    @field_validator("reason")
    @classmethod
    def _clean_reason(cls, v: str) -> str:
        return _strip_required(v, "reason")


class ChargeCreate(StrictBaseModel):
    tenancy_id: ObjectIdStr
    type: ChargeType
    label: str = Field(min_length=1, max_length=200)
    amount_paise: PaiseInt
    due_date: BusinessDate
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("type")
    @classmethod
    def _validate_manual_type(cls, v: ChargeType) -> ChargeType:
        if v not in MANUAL_CHARGE_TYPES:
            raise ValueError("Manual charges only support type 'late_fee' or 'other'")
        return v

    @field_validator("label")
    @classmethod
    def _clean_label(cls, v: str) -> str:
        return _strip_required(v, "label")

    @field_validator("notes")
    @classmethod
    def _clean_notes(cls, v: str | None) -> str | None:
        return _strip_optional(v)


class ChargeUpdate(StrictBaseModel):
    amount_paise: PaiseInt | None = None
    due_date: BusinessDate | None = None
    label: str | None = Field(default=None, min_length=1, max_length=200)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("label")
    @classmethod
    def _clean_label(cls, v: str | None) -> str | None:
        return _strip_required(v, "label") if v is not None else None

    @field_validator("notes")
    @classmethod
    def _clean_notes(cls, v: str | None) -> str | None:
        return _strip_optional(v)


class ChargeAllocationRead(StrictBaseModel):
    payment_id: ObjectIdStr
    amount_paise: PaiseInt
    paid_on: date
    mode: PaymentMode


class ChargeRead(StrictBaseModel):
    id: ObjectIdStr
    owner_id: ObjectIdStr
    tenancy_id: ObjectIdStr
    unit_id: ObjectIdStr | None = None
    tenant_id: ObjectIdStr | None = None
    type: ChargeType
    label: str
    period_start: date | None = None
    period_end: date | None = None
    amount_paise: PaiseInt
    due_date: date
    source: ChargeSource
    bill_id: ObjectIdStr | None = None
    notes: str | None = None
    allocated_paise: NonNegativePaiseInt = 0
    outstanding_paise: NonNegativePaiseInt = 0
    status: ChargeStatus
    is_overdue: bool = False
    is_edited: bool = False
    last_edited_at: datetime | None = None
    cancelled_at: datetime | None = None
    cancel_reason: str | None = None
    allocations: list[ChargeAllocationRead] = Field(
        default_factory=_empty_charge_allocations
    )
    unit_name: str | None = None
    tenant_name: str | None = None
    property_id: ObjectIdStr | None = None
    property_name: str | None = None
    created_at: datetime
    updated_at: datetime


class ChargePage(CursorPage[ChargeRead]):
    pass


class PaymentAllocationInput(StrictBaseModel):
    charge_id: ObjectIdStr
    amount_paise: PaiseInt


class PaymentAllocationRead(StrictBaseModel):
    charge_id: ObjectIdStr
    amount_paise: PaiseInt
    charge_label: str
    charge_type: ChargeType
    due_date: date


class PaymentCreate(StrictBaseModel):
    tenancy_id: ObjectIdStr
    amount_paise: PaiseInt
    paid_on: BusinessDate
    mode: PaymentMode
    reference: str | None = Field(default=None, max_length=120)
    notes: str | None = Field(default=None, max_length=2000)
    proof_document_id: ObjectIdStr | None = None
    allocations: list[PaymentAllocationInput] | None = Field(
        default=None, max_length=500
    )

    @field_validator("reference", "notes")
    @classmethod
    def _clean_optional_text(cls, v: str | None) -> str | None:
        return _strip_optional(v)


class PaymentUpdate(StrictBaseModel):
    amount_paise: PaiseInt | None = None
    paid_on: BusinessDate | None = None
    mode: PaymentMode | None = None
    reference: str | None = Field(default=None, max_length=120)
    notes: str | None = Field(default=None, max_length=2000)
    proof_document_id: ObjectIdStr | None = None

    @field_validator("reference", "notes")
    @classmethod
    def _clean_optional_text(cls, v: str | None) -> str | None:
        return _strip_optional(v)


class PaymentRead(StrictBaseModel):
    id: ObjectIdStr
    owner_id: ObjectIdStr
    tenancy_id: ObjectIdStr
    tenant_id: ObjectIdStr | None = None
    amount_paise: PaiseInt
    paid_on: date
    mode: PaymentMode
    reference: str | None = None
    notes: str | None = None
    proof_document_id: ObjectIdStr | None = None
    status: Literal["confirmed"] = "confirmed"
    allocated_paise: NonNegativePaiseInt = 0
    unallocated_paise: NonNegativePaiseInt = 0
    warnings: list[str] = Field(default_factory=_empty_warnings)
    is_edited: bool = False
    last_edited_at: datetime | None = None
    cancelled_at: datetime | None = None
    cancel_reason: str | None = None
    allocations: list[PaymentAllocationRead] = Field(
        default_factory=_empty_payment_allocations
    )
    unit_name: str | None = None
    tenant_name: str | None = None
    property_id: ObjectIdStr | None = None
    property_name: str | None = None
    created_at: datetime
    updated_at: datetime


class PaymentPage(CursorPage[PaymentRead]):
    pass


class NextDueRead(StrictBaseModel):
    charge_id: ObjectIdStr
    label: str
    type: ChargeType
    amount_paise: PaiseInt
    outstanding_paise: PaiseInt
    due_date: date


class TenancyBalanceRead(StrictBaseModel):
    charged: NonNegativePaiseInt
    paid: NonNegativePaiseInt
    allocated: NonNegativePaiseInt
    outstanding: NonNegativePaiseInt
    credit: NonNegativePaiseInt
    overdue_paise: NonNegativePaiseInt
    next_due: NextDueRead | None = None


class TimelineEntryRead(StrictBaseModel):
    kind: Literal["charge", "payment"]
    id: ObjectIdStr
    event_date: date
    created_at: datetime
    amount_paise: PaiseInt
    label: str
    is_edited: bool = False
    last_edited_at: datetime | None = None
    cancelled_at: datetime | None = None
    cancel_reason: str | None = None
    charge: ChargeRead | None = None
    payment: PaymentRead | None = None


class TenancyLedgerRead(StrictBaseModel):
    balance: TenancyBalanceRead
    charges: list[ChargeRead]
    payments: list[PaymentRead]
    timeline: list[TimelineEntryRead]


class GenerateRentResponse(StrictBaseModel):
    tenancy_id: ObjectIdStr
    as_of: date
    charges_created: int = Field(ge=0)
    charges: list[ChargeRead]


class DailyJobRunResponse(StrictBaseModel):
    as_of: str
    status_transitions: dict[str, Any]
    jobs: dict[str, Any]


class DuesSummaryRead(StrictBaseModel):
    expected_paise: NonNegativePaiseInt
    collected_paise: NonNegativePaiseInt
    pending_paise: NonNegativePaiseInt
    overdue_paise: NonNegativePaiseInt
    credit_paise: NonNegativePaiseInt
