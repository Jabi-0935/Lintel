# pyright: strict
"""User API schemas and cross-module DTOs."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

from beanie import PydanticObjectId
from pydantic import Field

from app.core.schemas import ObjectIdStr, StrictBaseModel


@dataclass(frozen=True, slots=True)
class UserAuthRecord:
    """Non-Beanie user DTO exposed across module boundaries (e.g. auth)."""

    id: PydanticObjectId
    email: str
    password_hash: str
    name: str
    phone: str | None
    roles: tuple[str, ...]
    is_active: bool
    last_login_at: datetime | None
    created_at: datetime
    updated_at: datetime


class UserRead(StrictBaseModel):
    id: ObjectIdStr
    email: str
    name: str
    phone: str | None = None
    roles: list[str]
    is_active: bool
    last_login_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class UserUpdate(StrictBaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    phone: str | None = Field(default=None, max_length=32)
