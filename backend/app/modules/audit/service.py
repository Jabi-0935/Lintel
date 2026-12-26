# pyright: strict
"""Audit recording service with PII redaction and transaction session support."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any

from beanie import PydanticObjectId
from motor.motor_asyncio import AsyncIOMotorClientSession
from pydantic import BaseModel

from app.core.clock import now_utc
from app.core.db import get_current_session
from app.core.logging import redact_pii, request_id_var
from app.core.pagination import PageResult, paginate
from app.modules.audit.models import AuditAction, AuditLog
from app.modules.audit.schemas import AuditLogRead


def _to_mongo_safe(value: Any) -> Any:
    """Convert Pydantic models, ObjectIds, and dates into BSON-safe values."""
    if value is None:
        return None
    if isinstance(value, BaseModel):
        return _to_mongo_safe(value.model_dump(mode="json"))
    if isinstance(value, PydanticObjectId):
        return str(value)
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, dict):
        return {str(k): _to_mongo_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_to_mongo_safe(item) for item in value]
    return value


def sanitize_audit_snapshot(
    payload: dict[str, Any] | BaseModel | None,
) -> dict[str, Any] | None:
    """Normalize and redact sensitive fields from an audit before/after snapshot."""
    if payload is None:
        return None
    safe = _to_mongo_safe(payload)
    redacted = redact_pii(safe)
    if isinstance(redacted, dict):
        return redacted
    return {"value": redacted}


async def record(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    entity_type: str,
    entity_id: str | PydanticObjectId,
    action: AuditAction,
    before: dict[str, Any] | BaseModel | None = None,
    after: dict[str, Any] | BaseModel | None = None,
    session: AsyncIOMotorClientSession | None = None,
) -> AuditLog:
    """Append an audit log entry inside the active MongoDB transaction session."""
    effective_session = session or get_current_session()
    entry = AuditLog(
        owner_id=owner_id,
        actor_id=actor_id,
        entity_type=entity_type,
        entity_id=str(entity_id),
        action=action,
        before=sanitize_audit_snapshot(before),
        after=sanitize_audit_snapshot(after),
        at=now_utc(),
        request_id=request_id_var.get("-"),
    )
    return await entry.insert(session=effective_session)


def to_audit_log_read(doc: AuditLog) -> AuditLogRead:
    assert doc.id is not None
    return AuditLogRead(
        id=str(doc.id),
        owner_id=str(doc.owner_id),
        actor_id=str(doc.actor_id),
        entity_type=doc.entity_type,
        entity_id=doc.entity_id,
        action=doc.action,
        before=doc.before,
        after=doc.after,
        at=doc.at,
        request_id=doc.request_id,
    )


async def list_audit_logs(
    *,
    owner_id: PydanticObjectId,
    entity_type: str | None = None,
    entity_id: str | None = None,
    limit: int = 20,
    cursor: str | None = None,
) -> PageResult[AuditLog]:
    """List owner-scoped audit logs ordered newest first."""
    criteria: list[Any] = []
    if entity_type:
        criteria.append(AuditLog.entity_type == entity_type)
    if entity_id:
        criteria.append(AuditLog.entity_id == entity_id)
    query = AuditLog.find_owned(owner_id, *criteria)
    return await paginate(
        query, limit=limit, cursor=cursor, sort=[("at", -1), ("_id", -1)]
    )
