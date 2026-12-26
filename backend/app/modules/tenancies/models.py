# pyright: strict
"""Tenancy Beanie model and embedded sub-documents."""

from __future__ import annotations

from datetime import date, datetime
from enum import StrEnum

from beanie import PydanticObjectId
from pydantic import BaseModel, Field
from pymongo import IndexModel

from app.core.clock import now_utc
from app.core.db import ArchivableMixin, OwnedDocument
from app.domain.periods import FirstPeriodMode
from app.domain.rent import LastPeriodMode


class TenancyStatus(StrEnum):
    UPCOMING = "upcoming"
    ACTIVE = "active"
    ENDED = "ended"


class PaymentMode(StrEnum):
    CASH = "cash"
    UPI = "upi"
    BANK_TRANSFER = "bank_transfer"
    CHEQUE = "cheque"
    OTHER = "other"


class RentRevision(BaseModel):
    """Dated rent amount entry; index 0 is the initial agreed rent at start_date."""

    effective_from: date
    amount_paise: int
    reason: str | None = None
    created_at: datetime = Field(default_factory=now_utc)


class EmbeddedDeposit(BaseModel):
    """Security deposit state embedded on a Tenancy."""

    amount_paise: int
    received_on: date | None = None
    mode: PaymentMode | None = None
    notes: str | None = None


class SettlementDeduction(BaseModel):
    """Itemized move-out deduction from a security deposit."""

    reason: str
    amount_paise: int


def _empty_deductions() -> list[SettlementDeduction]:
    return []


class EmbeddedSettlement(BaseModel):
    """Move-out settlement summary embedded on a Tenancy."""

    deductions: list[SettlementDeduction] = Field(default_factory=_empty_deductions)
    applied_to_dues_paise: int = 0
    refund_paise: int
    refunded_on: date | None = None
    mode: PaymentMode | None = None
    settled_at: datetime
    notes: str | None = None


class Tenancy(ArchivableMixin, OwnedDocument):
    """Owner-scoped tenancy linking one Unit and one Tenant."""

    unit_id: PydanticObjectId
    tenant_id: PydanticObjectId
    status: TenancyStatus
    start_date: date
    end_date: date | None = None
    agreement_end_date: date | None = None
    billing_day: int
    grace_days: int = 0
    first_period_mode: FirstPeriodMode
    pending_last_period_mode: LastPeriodMode | None = None
    rent_revisions: list[RentRevision]
    deposit: EmbeddedDeposit | None = None
    settlement: EmbeddedSettlement | None = None
    notes: str | None = None
    is_edited: bool = False
    last_edited_at: datetime | None = None

    class Settings:
        name = "tenancies"
        indexes = [
            IndexModel(
                [("unit_id", 1)],
                unique=True,
                partialFilterExpression={"status": "active"},
                name="uniq_tenancy_active_unit",
            ),
            IndexModel(
                [("owner_id", 1), ("unit_id", 1), ("start_date", -1)],
                name="idx_tenancy_owner_unit_start",
            ),
            IndexModel(
                [("owner_id", 1), ("tenant_id", 1), ("start_date", -1)],
                name="idx_tenancy_owner_tenant_start",
            ),
            IndexModel(
                [("owner_id", 1), ("status", 1)],
                name="idx_tenancy_owner_status",
            ),
            IndexModel(
                [("status", 1), ("start_date", 1)],
                name="idx_tenancy_status_start",
            ),
            IndexModel(
                [("status", 1), ("end_date", 1)],
                name="idx_tenancy_status_end",
            ),
        ]
