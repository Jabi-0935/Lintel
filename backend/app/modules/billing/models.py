# pyright: strict
"""Billing Beanie models: Charge, Payment, Allocation, and TenancyLedgerLock."""

from __future__ import annotations

from datetime import date, datetime
from enum import StrEnum
from typing import Literal

from beanie import Document, PydanticObjectId
from pydantic import Field
from pymongo import IndexModel

from app.core.clock import now_utc
from app.core.db import OwnedDocument


class ChargeType(StrEnum):
    RENT = "rent"
    ELECTRICITY = "electricity"
    WATER = "water"
    MUNICIPAL = "municipal"
    LATE_FEE = "late_fee"
    OTHER = "other"


class ChargeSource(StrEnum):
    SYSTEM = "system"
    MANUAL = "manual"
    BILL = "bill"


class PaymentMode(StrEnum):
    CASH = "cash"
    UPI = "upi"
    BANK_TRANSFER = "bank_transfer"
    CHEQUE = "cheque"
    OTHER = "other"


class Charge(OwnedDocument):
    """Owner-scoped ledger charge (rent, utility bill share, late fee, or other)."""

    tenancy_id: PydanticObjectId
    unit_id: PydanticObjectId | None = None
    tenant_id: PydanticObjectId | None = None
    type: ChargeType
    label: str
    period_start: date | None = None
    period_end: date | None = None
    amount_paise: int = Field(gt=0)
    due_date: date
    source: ChargeSource
    bill_id: PydanticObjectId | None = None
    notes: str | None = None
    cancelled_at: datetime | None = None
    cancel_reason: str | None = None
    last_edited_at: datetime | None = None

    @property
    def is_edited(self) -> bool:
        return self.last_edited_at is not None

    class Settings:
        name = "charges"
        indexes = [
            IndexModel(
                [("tenancy_id", 1), ("type", 1), ("period_start", 1)],
                unique=True,
                partialFilterExpression={"type": "rent", "cancelled_at": None},
                name="uniq_charge_rent_tenancy_period",
            ),
            IndexModel(
                [("owner_id", 1), ("due_date", 1)],
                name="idx_charge_owner_due_date",
            ),
            IndexModel(
                [
                    ("owner_id", 1),
                    ("tenancy_id", 1),
                    ("due_date", 1),
                    ("created_at", 1),
                ],
                name="idx_charge_owner_tenancy_due",
            ),
            IndexModel(
                [("bill_id", 1)],
                name="idx_charge_bill_id",
            ),
        ]


class Payment(OwnedDocument):
    """Owner-scoped confirmed payment recorded against a tenancy."""

    tenancy_id: PydanticObjectId
    tenant_id: PydanticObjectId | None = None
    amount_paise: int = Field(gt=0)
    paid_on: date
    mode: PaymentMode
    reference: str | None = None
    notes: str | None = None
    proof_document_id: PydanticObjectId | None = None
    status: Literal["confirmed"] = "confirmed"
    cancelled_at: datetime | None = None
    cancel_reason: str | None = None
    last_edited_at: datetime | None = None

    @property
    def is_edited(self) -> bool:
        return self.last_edited_at is not None

    class Settings:
        name = "payments"
        indexes = [
            IndexModel(
                [("owner_id", 1), ("paid_on", 1)],
                name="idx_payment_owner_paid_on",
            ),
            IndexModel(
                [("owner_id", 1), ("tenancy_id", 1), ("paid_on", 1), ("created_at", 1)],
                name="idx_payment_owner_tenancy_paid",
            ),
        ]


class Allocation(OwnedDocument):
    """Link allocating integer paise from one Payment to one Charge."""

    payment_id: PydanticObjectId
    charge_id: PydanticObjectId
    tenancy_id: PydanticObjectId
    amount_paise: int = Field(gt=0)

    class Settings:
        name = "allocations"
        indexes = [
            IndexModel([("payment_id", 1)], name="idx_alloc_payment"),
            IndexModel([("charge_id", 1)], name="idx_alloc_charge"),
            IndexModel(
                [("owner_id", 1), ("tenancy_id", 1)],
                name="idx_alloc_owner_tenancy",
            ),
        ]


class TenancyLedgerLock(Document):
    """Per-tenancy serialization lock bumped inside money transactions."""

    tenancy_id: PydanticObjectId
    owner_id: PydanticObjectId
    version: int = 0
    updated_at: datetime = Field(default_factory=now_utc)

    class Settings:
        name = "tenancy_ledger_locks"
        indexes = [
            IndexModel(
                [("tenancy_id", 1)],
                unique=True,
                name="uniq_tenancy_ledger_lock",
            ),
        ]
