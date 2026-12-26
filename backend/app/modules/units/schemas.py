# pyright: strict
"""Unit API schemas."""

from __future__ import annotations

import math
from datetime import datetime
from enum import StrEnum

from pydantic import Field, field_validator

from app.core.pagination import CursorPage
from app.core.schemas import ObjectIdStr, PaiseInt, StrictBaseModel
from app.modules.properties.schemas import (
    UtilityConnectionSchema,
    validate_unique_utility_connections,
)


class OccupancyStatus(StrEnum):
    OCCUPIED = "occupied"
    MAINTENANCE = "maintenance"
    VACANT = "vacant"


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


def _validate_finite_area(value: float | None) -> float | None:
    if value is not None and not math.isfinite(value):
        raise ValueError("area_sqft must be a finite number")
    return value


def _empty_unit_utility_connections() -> list[UtilityConnectionSchema]:
    return []


class CurrentTenancySummary(StrictBaseModel):
    tenancy_id: ObjectIdStr
    tenant_name: str
    agreed_rent_paise: PaiseInt


class UnitCreate(StrictBaseModel):
    name: str = Field(min_length=1, max_length=80)
    floor: str | None = Field(default=None, max_length=40)
    bhk: str | None = Field(default=None, max_length=40)
    area_sqft: float | None = Field(default=None, gt=0)
    listed_rent_paise: PaiseInt
    under_maintenance: bool = False
    notes: str | None = Field(default=None, max_length=2000)
    utility_connections: list[UtilityConnectionSchema] = Field(
        default_factory=_empty_unit_utility_connections,
        max_length=10,
    )

    @field_validator("name")
    @classmethod
    def _validate_name(cls, v: str) -> str:
        return _strip_required(v, "name")

    @field_validator("area_sqft")
    @classmethod
    def _clean_area(cls, v: float | None) -> float | None:
        return _validate_finite_area(v)

    @field_validator("floor", "bhk", "notes")
    @classmethod
    def _clean_optional(cls, v: str | None) -> str | None:
        return _strip_optional(v)

    @field_validator("utility_connections")
    @classmethod
    def _validate_utility_connections(
        cls, v: list[UtilityConnectionSchema]
    ) -> list[UtilityConnectionSchema]:
        return validate_unique_utility_connections(v)


class UnitBulkCreate(StrictBaseModel):
    names: list[str] = Field(min_length=1, max_length=100)
    floor: str | None = Field(default=None, max_length=40)
    bhk: str | None = Field(default=None, max_length=40)
    area_sqft: float | None = Field(default=None, gt=0)
    listed_rent_paise: PaiseInt
    under_maintenance: bool = False
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("names")
    @classmethod
    def _validate_names(cls, v: list[str]) -> list[str]:
        cleaned: list[str] = []
        seen: set[str] = set()
        for raw in v:
            name = _strip_required(raw, "names")
            if len(name) > 80:
                raise ValueError("Each unit name must be at most 80 characters")
            if name in seen:
                raise ValueError(f"Duplicate unit name '{name}' in bulk payload")
            seen.add(name)
            cleaned.append(name)
        return cleaned

    @field_validator("area_sqft")
    @classmethod
    def _clean_area(cls, v: float | None) -> float | None:
        return _validate_finite_area(v)

    @field_validator("floor", "bhk", "notes")
    @classmethod
    def _clean_optional(cls, v: str | None) -> str | None:
        return _strip_optional(v)


class UnitUpdate(StrictBaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    floor: str | None = Field(default=None, max_length=40)
    bhk: str | None = Field(default=None, max_length=40)
    area_sqft: float | None = Field(default=None, gt=0)
    listed_rent_paise: PaiseInt | None = None
    under_maintenance: bool | None = None
    notes: str | None = Field(default=None, max_length=2000)
    utility_connections: list[UtilityConnectionSchema] | None = Field(
        default=None, max_length=10
    )

    @field_validator("name")
    @classmethod
    def _validate_name(cls, v: str | None) -> str | None:
        return _strip_required(v, "name") if v is not None else None

    @field_validator("area_sqft")
    @classmethod
    def _clean_area(cls, v: float | None) -> float | None:
        return _validate_finite_area(v)

    @field_validator("floor", "bhk", "notes")
    @classmethod
    def _clean_optional(cls, v: str | None) -> str | None:
        return _strip_optional(v)

    @field_validator("utility_connections")
    @classmethod
    def _validate_utility_connections(
        cls, v: list[UtilityConnectionSchema] | None
    ) -> list[UtilityConnectionSchema] | None:
        if v is None:
            return None
        return validate_unique_utility_connections(v)


class UnitRead(StrictBaseModel):
    id: ObjectIdStr
    owner_id: ObjectIdStr
    property_id: ObjectIdStr
    name: str
    floor: str | None = None
    bhk: str | None = None
    area_sqft: float | None = None
    listed_rent_paise: PaiseInt
    under_maintenance: bool
    notes: str | None = None
    utility_connections: list[UtilityConnectionSchema] = Field(
        default_factory=_empty_unit_utility_connections
    )
    occupancy: OccupancyStatus
    current_tenancy: CurrentTenancySummary | None = None
    property_archived: bool = False
    archived_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class UnitPage(CursorPage[UnitRead]):
    pass


class UnitBulkCreateResponse(StrictBaseModel):
    items: list[UnitRead]
