# pyright: strict
"""Property Beanie model."""

from __future__ import annotations

from pydantic import BaseModel, Field
from pymongo import IndexModel

from app.core.db import ArchivableMixin, OwnedDocument
from app.modules.properties.schemas import PropertyType, UtilityType


class UtilityConnection(BaseModel):
    """Embedded utility connection metadata for a property or unit."""

    type: UtilityType
    consumer_number: str | None = None
    meter_number: str | None = None
    provider: str | None = None
    notes: str | None = None


def _empty_connections() -> list[UtilityConnection]:
    return []


class Property(ArchivableMixin, OwnedDocument):
    """Owner-scoped real estate property (apartment building, house, villa, etc.)."""

    name: str
    type: PropertyType
    address_line: str
    city: str
    state: str
    pincode: str
    notes: str | None = None
    utility_connections: list[UtilityConnection] = Field(
        default_factory=_empty_connections
    )

    class Settings:
        name = "properties"
        indexes = [
            IndexModel(
                [("owner_id", 1), ("name", 1)],
                unique=True,
                partialFilterExpression={"archived_at": None},
                name="uniq_property_owner_name_active",
            ),
            IndexModel(
                [("owner_id", 1), ("archived_at", 1), ("name", 1)],
                name="idx_property_owner_archived_name",
            ),
        ]
