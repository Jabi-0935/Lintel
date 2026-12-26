# pyright: strict
"""Utility Bills API Pydantic schemas."""

from __future__ import annotations

import math
from datetime import date, datetime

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
from app.domain.splits import SplitMode
from app.modules.bills.models import BillScope
from app.modules.properties.schemas import UtilityType


def _strip_optional(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    return stripped if stripped else None


def _validate_finite_units(value: float | None) -> float | None:
    if value is not None and not math.isfinite(value):
        raise ValueError("units_consumed must be a finite number")
    return value


def _empty_warnings() -> list[str]:
    return []


def _empty_shares_read() -> list[BillShareRead]:
    return []


class BillManualShareInput(StrictBaseModel):
    unit_id: ObjectIdStr
    amount_paise: NonNegativePaiseInt


class BillCreate(StrictBaseModel):
    scope: BillScope
    property_id: ObjectIdStr
    unit_id: ObjectIdStr | None = None
    type: UtilityType
    period_start: BusinessDate | None = None
    period_end: BusinessDate | None = None
    amount_paise: PaiseInt
    units_consumed: float | None = Field(default=None, ge=0)
    bill_number: str | None = Field(default=None, max_length=100)
    bill_due_date: BusinessDate | None = None
    bill_document_id: ObjectIdStr | None = None
    split_mode: SplitMode | None = None
    manual_shares: list[BillManualShareInput] | None = Field(
        default=None, max_length=500
    )
    charge_tenant: bool = True
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("units_consumed")
    @classmethod
    def _clean_units_consumed(cls, v: float | None) -> float | None:
        return _validate_finite_units(v)

    @field_validator("bill_number", "notes")
    @classmethod
    def _clean_optional_text(cls, v: str | None) -> str | None:
        return _strip_optional(v)


class BillUpdate(StrictBaseModel):
    type: UtilityType | None = None
    period_start: BusinessDate | None = None
    period_end: BusinessDate | None = None
    amount_paise: PaiseInt | None = None
    units_consumed: float | None = Field(default=None, ge=0)
    bill_number: str | None = Field(default=None, max_length=100)
    bill_due_date: BusinessDate | None = None
    bill_document_id: ObjectIdStr | None = None
    split_mode: SplitMode | None = None
    manual_shares: list[BillManualShareInput] | None = Field(
        default=None, max_length=500
    )
    charge_tenant: bool | None = None
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("units_consumed")
    @classmethod
    def _clean_units_consumed(cls, v: float | None) -> float | None:
        return _validate_finite_units(v)

    @field_validator("bill_number", "notes")
    @classmethod
    def _clean_optional_text(cls, v: str | None) -> str | None:
        return _strip_optional(v)


class BillCancelRequest(StrictBaseModel):
    reason: str | None = Field(default=None, max_length=500)

    @field_validator("reason")
    @classmethod
    def _clean_reason(cls, v: str | None) -> str | None:
        return _strip_optional(v)


class BillPreviewSplitRequest(StrictBaseModel):
    property_id: ObjectIdStr
    type: UtilityType
    period_start: BusinessDate
    period_end: BusinessDate
    amount_paise: PaiseInt
    split_mode: SplitMode
    manual_shares: list[BillManualShareInput] | None = Field(
        default=None, max_length=500
    )


class BillPreviewShareRead(StrictBaseModel):
    unit_id: ObjectIdStr
    unit_name: str
    tenancy_id: ObjectIdStr
    tenant_id: ObjectIdStr | None = None
    tenant_name: str | None = None
    amount_paise: PaiseInt


class BillPreviewSplitResponse(StrictBaseModel):
    shares: list[BillPreviewShareRead]
    owner_absorbed_paise: NonNegativePaiseInt
    warnings: list[str] = Field(default_factory=_empty_warnings)


class BillShareRead(StrictBaseModel):
    unit_id: ObjectIdStr
    unit_name: str | None = None
    tenancy_id: ObjectIdStr | None = None
    tenant_id: ObjectIdStr | None = None
    tenant_name: str | None = None
    amount_paise: NonNegativePaiseInt
    charge_id: ObjectIdStr | None = None
    charge_status: ChargeStatus | None = None
    charge_allocated_paise: NonNegativePaiseInt | None = None
    charge_outstanding_paise: NonNegativePaiseInt | None = None
    charge_is_overdue: bool | None = None


class BillRead(StrictBaseModel):
    id: ObjectIdStr
    owner_id: ObjectIdStr
    scope: BillScope
    property_id: ObjectIdStr
    property_name: str | None = None
    unit_id: ObjectIdStr | None = None
    unit_name: str | None = None
    type: UtilityType
    period_start: date
    period_end: date
    amount_paise: PaiseInt
    units_consumed: float | None = None
    bill_number: str | None = None
    bill_due_date: date | None = None
    bill_document_id: ObjectIdStr | None = None
    split_mode: SplitMode | None = None
    charge_tenant: bool
    shares: list[BillShareRead] = Field(default_factory=_empty_shares_read)
    owner_absorbed_paise: NonNegativePaiseInt
    warnings: list[str] = Field(default_factory=_empty_warnings)
    notes: str | None = None
    is_edited: bool = False
    last_edited_at: datetime | None = None
    cancelled_at: datetime | None = None
    cancel_reason: str | None = None
    created_at: datetime
    updated_at: datetime


class BillPage(CursorPage[BillRead]):
    pass
