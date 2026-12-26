# pyright: strict
"""Shared FastAPI dependencies re-exported from core & auth for downstream modules."""

from __future__ import annotations

import secrets

from fastapi import Header

from app.core.config import Settings, get_settings
from app.core.errors import DomainError, ErrorCode


def require_internal_job_secret(
    x_job_secret: str | None = Header(default=None, alias="X-Job-Secret"),
) -> None:
    """Guard internal job routes (`/internal/jobs/*`) via X-Job-Secret header."""
    expected = get_settings().internal_job_secret
    if not x_job_secret or not secrets.compare_digest(x_job_secret, expected):
        raise DomainError(401, ErrorCode.UNAUTHORIZED, "Invalid job secret")


__all__ = ["Settings", "get_settings", "require_internal_job_secret"]
