# pyright: strict
"""Tenancy API schemas."""

from __future__ import annotations

from datetime import date, datetime

from pydantic import Field, field_validator, model_validator

from app.core.pagination import CursorPage
from app.core.schemas import (
    BusinessDate,
    NonNegativePaiseInt,
    ObjectIdStr,
    PaiseInt,
    StrictBaseModel,
)
from app.domain.periods import FirstPeriodMode
from app.domain.rent import LastPeriodMode
from app.modules.tenancies.models import PaymentMode, TenancyStatus


def _strip_optional(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    return stripped if stripped else None


class PeriodRead(StrictBaseModel):
    start: date
    end: date
    days: int
    is_stub: bool


class TenancyPreviewRequest(StrictBaseModel):
    start_date: BusinessDate
    billing_day: int = Field(ge=1, le=28)
    first_period_mode: FirstPeriodMode
    rent_paise: PaiseInt


class TenancyPreviewResponse(StrictBaseModel):
    first_period: PeriodRead
    first_charge_paise: int
    next_periods: list[PeriodRead]


class RentRevisionRead(StrictBaseModel):
    effective_from: date
    amount_paise: PaiseInt
    reason: str | None = None
    created_at: datetime


class DepositRead(StrictBaseModel):
    amount_paise: NonNegativePaiseInt
    received_on: date | None = None
    mode: PaymentMode | None = None
    notes: str | None = None


class SettlementDeductionRead(StrictBaseModel):
    reason: str
    amount_paise: NonNegativePaiseInt


class SettlementRead(StrictBaseModel):
    deductions: list[SettlementDeductionRead]
    applied_to_dues_paise: NonNegativePaiseInt
    refund_paise: NonNegativePaiseInt
    refunded_on: date | None = None
    mode: PaymentMode | None = None
    settled_at: datetime
    notes: str | None = None


class TenancyUnitSummary(StrictBaseModel):
    id: ObjectIdStr
    property_id: ObjectIdStr
    property_name: str
    name: str


class TenancyTenantSummary(StrictBaseModel):
    id: ObjectIdStr
    full_name: str
    phone: str


class TenancyCreate(StrictBaseModel):
    unit_id: ObjectIdStr
    tenant_id: ObjectIdStr
    start_date: BusinessDate
    agreement_end_date: BusinessDate | None = None
    agreed_rent_paise: PaiseInt
    billing_day: int = Field(ge=1, le=28)
    grace_days: int = Field(default=0, ge=0, le=365)
    first_period_mode: FirstPeriodMode = FirstPeriodMode.FULL
    deposit_amount_paise: NonNegativePaiseInt | None = None
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("notes")
    @classmethod
    def _clean_notes(cls, v: str | None) -> str | None:
        return _strip_optional(v)

    @model_validator(mode="after")
    def _validate_dates(self) -> TenancyCreate:
        if (
            self.agreement_end_date is not None
            and self.agreement_end_date < self.start_date
        ):
            raise ValueError("agreement_end_date must be on or after start_date")
        return self


class TenancyUpdate(StrictBaseModel):
    billing_day: int | None = Field(default=None, ge=1, le=28)
    grace_days: int | None = Field(default=None, ge=0, le=365)
    notes: str | None = Field(default=None, max_length=2000)
    agreement_end_date: BusinessDate | None = None

    @field_validator("notes")
    @classmethod
    def _clean_notes(cls, v: str | None) -> str | None:
        return _strip_optional(v)


class RentRevisionCreate(StrictBaseModel):
    effective_from: BusinessDate
    amount_paise: PaiseInt
    reason: str | None = Field(default=None, max_length=500)
    force: bool = False

    @field_validator("reason")
    @classmethod
    def _clean_reason(cls, v: str | None) -> str | None:
        return _strip_optional(v)


class TenancyEndRequest(StrictBaseModel):
    end_date: BusinessDate
    last_period_mode: LastPeriodMode


class TenancyRead(StrictBaseModel):
    id: ObjectIdStr
    owner_id: ObjectIdStr
    unit_id: ObjectIdStr
    tenant_id: ObjectIdStr
    status: TenancyStatus
    start_date: date
    end_date: date | None = None
    agreement_end_date: date | None = None
    billing_day: int
    grace_days: int
    first_period_mode: FirstPeriodMode
    rent_revisions: list[RentRevisionRead]
    current_rent_paise: PaiseInt
    next_revision: RentRevisionRead | None = None
    deposit: DepositRead | None = None
    settlement: SettlementRead | None = None
    unit_summary: TenancyUnitSummary | None = None
    tenant_summary: TenancyTenantSummary | None = None
    notes: str | None = None
    is_edited: bool = False
    last_edited_at: datetime | None = None
    archived_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class TenancyPage(CursorPage[TenancyRead]):
    pass
