# pyright: strict
"""Schemas for owner data export manifest."""

from __future__ import annotations

from datetime import datetime

from pydantic import Field

from app.core.schemas import ObjectIdStr, StrictBaseModel


class ExportCounts(StrictBaseModel):
    properties: int = Field(ge=0)
    units: int = Field(ge=0)
    tenants: int = Field(ge=0)
    tenancies: int = Field(ge=0)
    charges: int = Field(ge=0)
    payments: int = Field(ge=0)
    allocations: int = Field(ge=0)
    bills: int = Field(ge=0)
    documents: int = Field(ge=0)
    audit_logs: int = Field(ge=0)


class ExportManifest(StrictBaseModel):
    exported_at: datetime
    business_date: str
    owner_id: ObjectIdStr
    format_version: int = 1
    counts: ExportCounts
    files: list[str]
