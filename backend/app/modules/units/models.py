# pyright: strict
"""Unit Beanie model."""

from __future__ import annotations

from beanie import PydanticObjectId
from pydantic import BaseModel, Field
from pymongo import IndexModel

from app.core.db import ArchivableMixin, OwnedDocument
from app.modules.properties.schemas import UtilityType


class UnitUtilityConnection(BaseModel):
    """Embedded utility connection metadata for a unit."""

    type: UtilityType
    consumer_number: str | None = None
    meter_number: str | None = None
    provider: str | None = None
    notes: str | None = None


def _empty_unit_connections() -> list[UnitUtilityConnection]:
    return []


class Unit(ArchivableMixin, OwnedDocument):
    """Owner-scoped rentable unit/flat belonging to a Property."""

    property_id: PydanticObjectId
    name: str
    floor: str | None = None
    bhk: str | None = None
    area_sqft: float | None = None
    listed_rent_paise: int
    under_maintenance: bool = False
    notes: str | None = None
    utility_connections: list[UnitUtilityConnection] = Field(
        default_factory=_empty_unit_connections
    )

    class Settings:
        name = "units"
        indexes = [
            IndexModel(
                [("owner_id", 1), ("property_id", 1), ("name", 1)],
                unique=True,
                partialFilterExpression={"archived_at": None},
                name="uniq_unit_owner_prop_name_active",
            ),
            IndexModel(
                [("owner_id", 1), ("property_id", 1), ("archived_at", 1)],
                name="idx_unit_owner_prop_archived",
            ),
            IndexModel(
                [("owner_id", 1), ("archived_at", 1), ("name", 1)],
                name="idx_unit_owner_archived_name",
            ),
        ]
