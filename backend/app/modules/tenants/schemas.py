# pyright: strict
"""Tenant API schemas."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import EmailStr, Field, field_validator

from app.core.pagination import CursorPage
from app.core.schemas import ObjectIdStr, StrictBaseModel
from app.modules.tenants.models import IdProofType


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


def _normalize_optional_email(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, str):
        stripped = value.strip().lower()
        return stripped if stripped else None
    return value


class EmergencyContactSchema(StrictBaseModel):
    name: str = Field(min_length=1, max_length=120)
    phone: str = Field(min_length=1, max_length=32)
    relation: str = Field(min_length=1, max_length=64)

    @field_validator("name")
    @classmethod
    def _validate_name(cls, v: str) -> str:
        return _strip_required(v, "name")

    @field_validator("phone")
    @classmethod
    def _validate_phone(cls, v: str) -> str:
        return _strip_required(v, "phone")

    @field_validator("relation")
    @classmethod
    def _validate_relation(cls, v: str) -> str:
        return _strip_required(v, "relation")


class TenantCreate(StrictBaseModel):
    full_name: str = Field(min_length=1, max_length=120)
    phone: str = Field(min_length=1, max_length=32)
    alt_phone: str | None = Field(default=None, max_length=32)
    email: EmailStr | None = None
    permanent_address: str | None = Field(default=None, max_length=500)
    occupation: str | None = Field(default=None, max_length=120)
    emergency_contact: EmergencyContactSchema | None = None
    id_proof_type: IdProofType | None = None
    id_number: str | None = Field(default=None, max_length=64)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("full_name")
    @classmethod
    def _validate_full_name(cls, v: str) -> str:
        return _strip_required(v, "full_name")

    @field_validator("phone")
    @classmethod
    def _validate_phone(cls, v: str) -> str:
        return _strip_required(v, "phone")

    @field_validator("email", mode="before")
    @classmethod
    def _clean_email(cls, v: Any) -> Any:
        return _normalize_optional_email(v)

    @field_validator(
        "alt_phone", "permanent_address", "occupation", "id_number", "notes"
    )
    @classmethod
    def _clean_optional(cls, v: str | None) -> str | None:
        return _strip_optional(v)


class TenantUpdate(StrictBaseModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=120)
    phone: str | None = Field(default=None, min_length=1, max_length=32)
    alt_phone: str | None = Field(default=None, max_length=32)
    email: EmailStr | None = None
    permanent_address: str | None = Field(default=None, max_length=500)
    occupation: str | None = Field(default=None, max_length=120)
    emergency_contact: EmergencyContactSchema | None = None
    id_proof_type: IdProofType | None = None
    id_number: str | None = Field(default=None, max_length=64)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("full_name")
    @classmethod
    def _validate_full_name(cls, v: str | None) -> str | None:
        return _strip_required(v, "full_name") if v is not None else None

    @field_validator("phone")
    @classmethod
    def _validate_phone(cls, v: str | None) -> str | None:
        return _strip_required(v, "phone") if v is not None else None

    @field_validator("email", mode="before")
    @classmethod
    def _clean_email(cls, v: Any) -> Any:
        return _normalize_optional_email(v)

    @field_validator(
        "alt_phone", "permanent_address", "occupation", "id_number", "notes"
    )
    @classmethod
    def _clean_optional(cls, v: str | None) -> str | None:
        return _strip_optional(v)


class TenantRead(StrictBaseModel):
    id: ObjectIdStr
    owner_id: ObjectIdStr
    full_name: str
    phone: str
    alt_phone: str | None = None
    email: str | None = None
    permanent_address: str | None = None
    occupation: str | None = None
    emergency_contact: EmergencyContactSchema | None = None
    id_proof_type: IdProofType | None = None
    id_number: str | None = None
    notes: str | None = None
    user_id: ObjectIdStr | None = None
    archived_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class TenantPage(CursorPage[TenantRead]):
    pass


class OkResponse(StrictBaseModel):
    ok: bool = True
