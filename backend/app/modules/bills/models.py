# pyright: strict
"""Utility Bill Beanie model and embedded BillShare subdocument."""

from __future__ import annotations

from datetime import date, datetime
from enum import StrEnum

from beanie import PydanticObjectId
from pydantic import BaseModel, Field
from pymongo import IndexModel

from app.core.db import OwnedDocument
from app.domain.splits import SplitMode
from app.modules.properties.schemas import UtilityType


class BillScope(StrEnum):
    UNIT = "unit"
    PROPERTY = "property"


class BillShare(BaseModel):
    """Per-unit share persisted on a utility Bill."""

    unit_id: PydanticObjectId
    tenancy_id: PydanticObjectId | None = None
    amount_paise: int = Field(ge=0)
    charge_id: PydanticObjectId | None = None


def _empty_shares() -> list[BillShare]:
    return []


class Bill(OwnedDocument):
    """Owner-scoped utility bill (electricity, water, or municipal)."""

    scope: BillScope
    property_id: PydanticObjectId
    unit_id: PydanticObjectId | None = None
    type: UtilityType
    period_start: date
    period_end: date
    amount_paise: int = Field(gt=0)
    units_consumed: float | None = Field(default=None, ge=0)
    bill_number: str | None = None
    bill_due_date: date | None = None
    bill_document_id: PydanticObjectId | None = None
    split_mode: SplitMode | None = None
    charge_tenant: bool = True
    shares: list[BillShare] = Field(default_factory=_empty_shares)
    owner_absorbed_paise: int = Field(default=0, ge=0)
    notes: str | None = None
    cancelled_at: datetime | None = None
    cancel_reason: str | None = None
    last_edited_at: datetime | None = None

    @property
    def is_edited(self) -> bool:
        return self.last_edited_at is not None

    class Settings:
        name = "bills"
        indexes = [
            IndexModel(
                [("owner_id", 1), ("property_id", 1), ("period_start", -1)],
                name="idx_bill_owner_prop_period",
            ),
            IndexModel(
                [("owner_id", 1), ("unit_id", 1), ("period_start", -1)],
                name="idx_bill_owner_unit_period",
            ),
            IndexModel(
                [("owner_id", 1), ("type", 1), ("period_start", -1)],
                name="idx_bill_owner_type_period",
            ),
            IndexModel(
                [("owner_id", 1), ("period_start", -1)],
                name="idx_bill_owner_period",
            ),
        ]
