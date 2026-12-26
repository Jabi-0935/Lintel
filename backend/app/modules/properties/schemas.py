# pyright: strict
"""Property API schemas and shared utility connection schemas."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum

from pydantic import Field, field_validator

from app.core.pagination import CursorPage
from app.core.schemas import ObjectIdStr, StrictBaseModel


class PropertyType(StrEnum):
    APARTMENT_BUILDING = "apartment_building"
    INDEPENDENT_HOUSE = "independent_house"
    VILLA = "villa"
    COMMERCIAL = "commercial"
    OTHER = "other"


class UtilityType(StrEnum):
    ELECTRICITY = "electricity"
    WATER = "water"
    MUNICIPAL = "municipal"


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


class UtilityConnectionSchema(StrictBaseModel):
    type: UtilityType
    consumer_number: str | None = Field(default=None, max_length=100)
    meter_number: str | None = Field(default=None, max_length=100)
    provider: str | None = Field(default=None, max_length=120)
    notes: str | None = Field(default=None, max_length=500)

    @field_validator("consumer_number", "meter_number", "provider", "notes")
    @classmethod
    def _clean_optional_fields(cls, v: str | None) -> str | None:
        return _strip_optional(v)


def _empty_utility_connections() -> list[UtilityConnectionSchema]:
    return []


def validate_unique_utility_connections(
    connections: list[UtilityConnectionSchema],
) -> list[UtilityConnectionSchema]:
    seen: set[UtilityType] = set()
    for conn in connections:
        if conn.type in seen:
            raise ValueError(
                f"Duplicate utility connection type '{conn.type.value}'; "
                "at most one per type is allowed"
            )
        seen.add(conn.type)
    return connections


class PropertyCreate(StrictBaseModel):
    name: str = Field(min_length=1, max_length=120)
    type: PropertyType
    address_line: str = Field(min_length=1, max_length=250)
    city: str = Field(min_length=1, max_length=100)
    state: str = Field(min_length=1, max_length=100)
    pincode: str = Field(min_length=1, max_length=20)
    notes: str | None = Field(default=None, max_length=2000)
    utility_connections: list[UtilityConnectionSchema] = Field(
        default_factory=_empty_utility_connections,
        max_length=10,
    )

    @field_validator("name")
    @classmethod
    def _validate_name(cls, v: str) -> str:
        return _strip_required(v, "name")

    @field_validator("address_line")
    @classmethod
    def _validate_address_line(cls, v: str) -> str:
        return _strip_required(v, "address_line")

    @field_validator("city")
    @classmethod
    def _validate_city(cls, v: str) -> str:
        return _strip_required(v, "city")

    @field_validator("state")
    @classmethod
    def _validate_state(cls, v: str) -> str:
        return _strip_required(v, "state")

    @field_validator("pincode")
    @classmethod
    def _validate_pincode(cls, v: str) -> str:
        return _strip_required(v, "pincode")

    @field_validator("notes")
    @classmethod
    def _clean_notes(cls, v: str | None) -> str | None:
        return _strip_optional(v)

    @field_validator("utility_connections")
    @classmethod
    def _validate_utility_connections(
        cls, v: list[UtilityConnectionSchema]
    ) -> list[UtilityConnectionSchema]:
        return validate_unique_utility_connections(v)


class PropertyUpdate(StrictBaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    type: PropertyType | None = None
    address_line: str | None = Field(default=None, min_length=1, max_length=250)
    city: str | None = Field(default=None, min_length=1, max_length=100)
    state: str | None = Field(default=None, min_length=1, max_length=100)
    pincode: str | None = Field(default=None, min_length=1, max_length=20)
    notes: str | None = Field(default=None, max_length=2000)
    utility_connections: list[UtilityConnectionSchema] | None = Field(
        default=None, max_length=10
    )

    @field_validator("name")
    @classmethod
    def _validate_name(cls, v: str | None) -> str | None:
        return _strip_required(v, "name") if v is not None else None

    @field_validator("address_line")
    @classmethod
    def _validate_address_line(cls, v: str | None) -> str | None:
        return _strip_required(v, "address_line") if v is not None else None

    @field_validator("city")
    @classmethod
    def _validate_city(cls, v: str | None) -> str | None:
        return _strip_required(v, "city") if v is not None else None

    @field_validator("state")
    @classmethod
    def _validate_state(cls, v: str | None) -> str | None:
        return _strip_required(v, "state") if v is not None else None

    @field_validator("pincode")
    @classmethod
    def _validate_pincode(cls, v: str | None) -> str | None:
        return _strip_required(v, "pincode") if v is not None else None

    @field_validator("notes")
    @classmethod
    def _clean_notes(cls, v: str | None) -> str | None:
        return _strip_optional(v)

    @field_validator("utility_connections")
    @classmethod
    def _validate_utility_connections(
        cls, v: list[UtilityConnectionSchema] | None
    ) -> list[UtilityConnectionSchema] | None:
        if v is None:
            return None
        return validate_unique_utility_connections(v)


class PropertyRead(StrictBaseModel):
    id: ObjectIdStr
    owner_id: ObjectIdStr
    name: str
    type: PropertyType
    address_line: str
    city: str
    state: str
    pincode: str
    notes: str | None = None
    utility_connections: list[UtilityConnectionSchema] = Field(
        default_factory=_empty_utility_connections
    )
    unit_count: int = Field(ge=0)
    occupied_count: int = Field(ge=0)
    archived_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class PropertyPage(CursorPage[PropertyRead]):
    pass


class OkResponse(StrictBaseModel):
    ok: bool = True
