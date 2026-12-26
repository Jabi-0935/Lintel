# pyright: strict
"""Deposits and move-out settlement Pydantic schemas."""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.core.schemas import (
    BusinessDate,
    NonNegativePaiseInt,
    ObjectIdStr,
    StrictBaseModel,
)
from app.domain.rent import LastPeriodMode
from app.modules.tenancies.models import PaymentMode, TenancyStatus
from app.modules.tenancies.schemas import SettlementDeductionRead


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


def _empty_deduction_inputs() -> list[SettlementDeductionInput]:
    return []


def _empty_warnings() -> list[str]:
    return []


class DepositUpsert(StrictBaseModel):
    """Set or update security deposit expected/received state on a tenancy."""

    amount_paise: NonNegativePaiseInt
    received_on: BusinessDate | None = None
    mode: PaymentMode | None = None
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("notes")
    @classmethod
    def _clean_notes(cls, v: str | None) -> str | None:
        return _strip_optional(v)

    @model_validator(mode="after")
    def _validate_received(self) -> DepositUpsert:
        if self.received_on is not None and self.amount_paise <= 0:
            raise ValueError(
                "amount_paise must be greater than 0 when received_on is set"
            )
        return self


class DepositStateRead(StrictBaseModel):
    """Security deposit state for a tenancy."""

    tenancy_id: ObjectIdStr
    amount_paise: NonNegativePaiseInt
    received_on: date | None = None
    mode: PaymentMode | None = None
    notes: str | None = None
    status: Literal["expected", "received", "settled"]
    is_edited: bool = False
    last_edited_at: datetime | None = None
    updated_at: datetime


class SettlementDeductionInput(StrictBaseModel):
    """Itemized deduction line supplied during settlement preview or commit."""

    reason: str = Field(min_length=1, max_length=200)
    amount_paise: NonNegativePaiseInt

    @field_validator("reason")
    @classmethod
    def _clean_reason(cls, v: str) -> str:
        return _strip_required(v, "reason")


class SettlementPreviewRequest(StrictBaseModel):
    """Complex settlement preview request with itemized deductions."""

    end_date: BusinessDate
    last_period_mode: LastPeriodMode = LastPeriodMode.PRORATED
    deductions: list[SettlementDeductionInput] = Field(
        default_factory=_empty_deduction_inputs,
        max_length=100,
    )
    apply_dues_from_deposit: bool = True


class LastPeriodAdjustmentRead(StrictBaseModel):
    """Last-period rent adjustment breakdown."""

    charge_id: ObjectIdStr | None = None
    original_amount_paise: NonNegativePaiseInt
    adjusted_amount_paise: NonNegativePaiseInt
    delta_paise: int
    will_cancel: bool


class SettlementPreviewRead(StrictBaseModel):
    """Non-mutating move-out settlement calculation preview."""

    tenancy_id: ObjectIdStr
    end_date: date
    last_period_mode: LastPeriodMode
    last_period_adjustment: LastPeriodAdjustmentRead
    outstanding_before_adjustment_paise: NonNegativePaiseInt
    outstanding_paise: NonNegativePaiseInt
    credit_paise: NonNegativePaiseInt
    credit_note: str | None = None
    deposit_expected_paise: NonNegativePaiseInt
    deposit_received_paise: NonNegativePaiseInt
    deductions: list[SettlementDeductionRead]
    deductions_total_paise: NonNegativePaiseInt
    apply_dues_from_deposit: bool
    applied_to_dues_paise: NonNegativePaiseInt
    suggested_refund_paise: NonNegativePaiseInt
    remaining_dues_paise: NonNegativePaiseInt
    warnings: list[str] = Field(default_factory=_empty_warnings)


class SettlementCommitRequest(StrictBaseModel):
    """Commit move-out settlement atomically."""

    end_date: BusinessDate
    last_period_mode: LastPeriodMode = LastPeriodMode.PRORATED
    deductions: list[SettlementDeductionInput] = Field(
        default_factory=_empty_deduction_inputs,
        max_length=100,
    )
    apply_dues_from_deposit: bool = True
    refunded_on: BusinessDate | None = None
    mode: PaymentMode | None = None
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("notes")
    @classmethod
    def _clean_notes(cls, v: str | None) -> str | None:
        return _strip_optional(v)


class SettlementSummaryRead(StrictBaseModel):
    """Shareable settlement summary DTO for settled/ended tenancies."""

    tenancy_id: ObjectIdStr
    unit_id: ObjectIdStr
    unit_name: str
    property_id: ObjectIdStr
    property_name: str
    tenant_id: ObjectIdStr
    tenant_name: str
    tenant_phone: str
    start_date: date
    end_date: date
    status: TenancyStatus
    deposit_expected_paise: NonNegativePaiseInt
    deposit_received_paise: NonNegativePaiseInt
    deposit_received_on: date | None = None
    deposit_mode: PaymentMode | None = None
    deductions: list[SettlementDeductionRead]
    deductions_total_paise: NonNegativePaiseInt
    applied_to_dues_paise: NonNegativePaiseInt
    remaining_dues_paise: NonNegativePaiseInt
    credit_paise: NonNegativePaiseInt
    credit_note: str | None = None
    refund_paise: NonNegativePaiseInt
    refunded_on: date | None = None
    mode: PaymentMode | None = None
    settled_at: datetime
    notes: str | None = None
    adjustment_payment_id: ObjectIdStr | None = None
    warnings: list[str] = Field(default_factory=_empty_warnings)
