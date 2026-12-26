# pyright: strict
"""Audit API schemas."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from app.core.pagination import CursorPage
from app.core.schemas import ObjectIdStr, StrictBaseModel
from app.modules.audit.models import AuditAction


class AuditLogRead(StrictBaseModel):
    id: ObjectIdStr
    owner_id: ObjectIdStr
    actor_id: ObjectIdStr
    entity_type: str
    entity_id: str
    action: AuditAction
    before: dict[str, Any] | None = None
    after: dict[str, Any] | None = None
    at: datetime
    request_id: str


AuditLogPage = CursorPage[AuditLogRead]
