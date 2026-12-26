# pyright: strict
"""User Beanie model."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from beanie import Document
from pydantic import Field
from pymongo import IndexModel

from app.core.db import TimestampMixin

UserRole = Literal["owner", "tenant"]


class User(TimestampMixin, Document):
    """Owner (and future v2 tenant) account document."""

    email: str
    password_hash: str
    name: str
    phone: str | None = None
    roles: list[UserRole] = Field(default_factory=lambda: ["owner"])
    is_active: bool = True
    last_login_at: datetime | None = None

    class Settings:
        name = "users"
        indexes = [
            IndexModel([("email", 1)], unique=True, name="uniq_user_email"),
        ]
