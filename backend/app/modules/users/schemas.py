# pyright: strict
"""User API schemas."""

from __future__ import annotations

from datetime import datetime

from pydantic import Field

from app.core.schemas import ObjectIdStr, StrictBaseModel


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
