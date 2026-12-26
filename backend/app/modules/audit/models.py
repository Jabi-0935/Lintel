# pyright: strict
"""Audit Beanie model."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from beanie import PydanticObjectId
from pydantic import Field
from pymongo import IndexModel

from app.core.clock import now_utc
from app.core.db import OwnedDocument

AuditAction = Literal["create", "update", "archive", "cancel", "settle", "delete"]


class AuditLog(OwnedDocument):
    """Append-only audit trail for money and entity mutations."""

    actor_id: PydanticObjectId
    entity_type: str
    entity_id: str
    action: AuditAction
    before: dict[str, Any] | None = None
    after: dict[str, Any] | None = None
    at: datetime = Field(default_factory=now_utc)
    request_id: str = "-"

    class Settings:
        name = "audit_logs"
        indexes = [
            IndexModel(
                [("owner_id", 1), ("entity_type", 1), ("entity_id", 1), ("at", -1)],
                name="idx_audit_owner_entity_at",
            ),
            IndexModel(
                [("owner_id", 1), ("at", -1)],
                name="idx_audit_owner_at",
            ),
        ]
