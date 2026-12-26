# pyright: strict
"""Observability setup (optional Sentry initialization with PII scrubbing)."""

from __future__ import annotations

from typing import Any

import sentry_sdk
from sentry_sdk.integrations.fastapi import FastApiIntegration

from app.core.config import get_settings
from app.core.logging import get_logger, redact_pii

logger = get_logger(__name__)


def _before_send(event: Any, _hint: Any) -> Any:
    if isinstance(event, dict):
        return redact_pii(event)
    return event


def init_observability() -> None:
    """Initialize Sentry if SENTRY_DSN is configured."""
    settings = get_settings()
    dsn = settings.sentry_dsn.strip()
    if not dsn:
        return
    options: dict[str, Any] = {
        "dsn": dsn,
        "environment": settings.app_env,
        "release": settings.app_version,
        "integrations": [FastApiIntegration()],
        "traces_sample_rate": 0.1 if settings.is_prod else 0.0,
        "send_default_pii": False,
        "before_send": _before_send,
    }
    sentry_sdk.init(**options)
    logger.info("Sentry observability initialized", extra={"env": settings.app_env})
