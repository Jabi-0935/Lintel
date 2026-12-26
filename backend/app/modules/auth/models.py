# pyright: strict
"""Auth Beanie models (RefreshToken and PasswordResetToken)."""

from __future__ import annotations

from datetime import datetime

from beanie import Document, PydanticObjectId
from pymongo import IndexModel

from app.core.db import TimestampMixin


class RefreshToken(TimestampMixin, Document):
    """Rotating refresh token with family-based reuse detection."""

    user_id: PydanticObjectId
    family_id: str
    token_hash: str
    expires_at: datetime
    revoked_at: datetime | None = None
    replaced_by: PydanticObjectId | None = None
    user_agent: str | None = None
    ip: str | None = None

    class Settings:
        name = "refresh_tokens"
        indexes = [
            IndexModel(
                [("token_hash", 1)], unique=True, name="uniq_refresh_token_hash"
            ),
            IndexModel(
                [("expires_at", 1)],
                expireAfterSeconds=0,
                name="ttl_refresh_expires_at",
            ),
            IndexModel([("family_id", 1)], name="idx_refresh_family"),
            IndexModel([("user_id", 1)], name="idx_refresh_user"),
        ]


class PasswordResetToken(TimestampMixin, Document):
    """Single-use hashed password reset token (30-min TTL)."""

    user_id: PydanticObjectId
    token_hash: str
    expires_at: datetime
    used_at: datetime | None = None

    class Settings:
        name = "password_reset_tokens"
        indexes = [
            IndexModel([("token_hash", 1)], unique=True, name="uniq_reset_token_hash"),
            IndexModel(
                [("expires_at", 1)],
                expireAfterSeconds=0,
                name="ttl_reset_expires_at",
            ),
            IndexModel([("user_id", 1)], name="idx_reset_user"),
        ]
