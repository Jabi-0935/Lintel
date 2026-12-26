# pyright: strict
"""Audit log read FastAPI router (/audit-logs)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from app.core.errors import ErrorEnvelope
from app.core.pagination import DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT
from app.modules.audit.schemas import AuditLogPage
from app.modules.audit.service import list_audit_logs, to_audit_log_read
from app.modules.auth.deps import CurrentUser, get_current_user

router = APIRouter(prefix="/audit-logs", tags=["audit"])


@router.get(
    "",
    response_model=AuditLogPage,
    summary="List owner-scoped audit log entries",
    operation_id="audit_list_logs",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def get_audit_logs(
    entity_type: str | None = Query(default=None, max_length=64),
    entity_id: str | None = Query(default=None, max_length=64),
    limit: int = Query(default=DEFAULT_PAGE_LIMIT, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=1024),
    current_user: CurrentUser = Depends(get_current_user),
) -> AuditLogPage:
    page = await list_audit_logs(
        owner_id=current_user.id,
        entity_type=entity_type,
        entity_id=entity_id,
        limit=limit,
        cursor=cursor,
    )
    return AuditLogPage(
        items=[to_audit_log_read(doc) for doc in page.items],
        next_cursor=page.next_cursor,
    )
