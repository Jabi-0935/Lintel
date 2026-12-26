# pyright: strict
"""Structured JSON logging with request_id context and PII redaction."""

from __future__ import annotations

import json
import logging
import re
from contextvars import ContextVar
from datetime import UTC, datetime
from typing import Any, cast

request_id_var: ContextVar[str] = ContextVar("request_id", default="-")

REDACTED = "[REDACTED]"

_SENSITIVE_EXACT_KEYS = frozenset(
    {
        "password",
        "password_hash",
        "new_password",
        "old_password",
        "current_password",
        "token",
        "refresh_token",
        "access_token",
        "reset_token",
        "id_number",
        "authorization",
        "cookie",
        "set-cookie",
        "set_cookie",
        "secret",
        "jwt_secret",
        "id_encryption_key",
        "internal_job_secret",
        "email_api_key",
        "s3_secret_key",
        "api_key",
    }
)

_SENSITIVE_SUFFIXES = (
    "_password",
    "_password_hash",
    "_token",
    "_secret",
    "_api_key",
)

_BEARER_RE = re.compile(r"(Bearer\s+)[A-Za-z0-9\-._~+/]+=*", re.IGNORECASE)
_KV_SECRET_RE = re.compile(
    r"((?:password|password_hash|refresh_token|access_token|reset_token|id_number|authorization|cookie)\s*[=:]\s*)([^\s,;\"']+)",
    re.IGNORECASE,
)


def _is_sensitive_key(key: str) -> bool:
    normalized = key.strip().lower()
    if normalized in _SENSITIVE_EXACT_KEYS:
        return True
    return normalized.endswith(_SENSITIVE_SUFFIXES)


def scrub_text(text: str) -> str:
    """Scrub bearer tokens and sensitive inline key=value pairs from log strings."""
    scrubbed = _BEARER_RE.sub(r"\1" + REDACTED, text)
    return _KV_SECRET_RE.sub(r"\1" + REDACTED, scrubbed)


def redact_pii(value: Any) -> Any:
    """Recursively redact sensitive keys in dicts/lists and scrub strings."""
    if isinstance(value, dict):
        raw_dict = cast(dict[Any, Any], value)
        result: dict[str, Any] = {}
        for k, v in raw_dict.items():
            key_str = str(k)
            if _is_sensitive_key(key_str):
                result[key_str] = REDACTED
            else:
                result[key_str] = redact_pii(v)
        return result
    if isinstance(value, list):
        raw_list = cast(list[Any], value)
        return [redact_pii(item) for item in raw_list]
    if isinstance(value, tuple):
        raw_tuple = cast(tuple[Any, ...], value)
        return [redact_pii(item) for item in raw_tuple]
    if isinstance(value, str):
        return scrub_text(value)
    return value


class JsonFormatter(logging.Formatter):
    """Formats log records as single-line JSON with request_id and PII redaction."""

    _RESERVED_RECORD_ATTRS = frozenset(
        {
            "name",
            "msg",
            "args",
            "levelname",
            "levelno",
            "pathname",
            "filename",
            "module",
            "exc_info",
            "exc_text",
            "stack_info",
            "lineno",
            "funcName",
            "created",
            "msecs",
            "relativeCreated",
            "thread",
            "threadName",
            "processName",
            "process",
            "taskName",
            "message",
            "asctime",
        }
    )

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.fromtimestamp(record.created, tz=UTC).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "request_id": request_id_var.get("-"),
            "message": scrub_text(record.getMessage()),
        }

        extra: dict[str, Any] = {}
        for key, val in record.__dict__.items():
            if key not in self._RESERVED_RECORD_ATTRS and not key.startswith("_"):
                extra[key] = val
        if extra:
            redacted_extra = redact_pii(extra)
            if isinstance(redacted_extra, dict):
                payload.update(cast(dict[str, Any], redacted_extra))

        if record.exc_info:
            payload["exception"] = scrub_text(self.formatException(record.exc_info))

        return json.dumps(payload, default=str, ensure_ascii=False)


def configure_logging(level: int = logging.INFO) -> None:
    """Configure root and uvicorn loggers to emit structured JSON."""
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())

    root = logging.getLogger()
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(level)

    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        logger = logging.getLogger(name)
        logger.handlers.clear()
        logger.addHandler(handler)
        logger.propagate = False


def get_logger(name: str) -> logging.Logger:
    """Return a module logger."""
    return logging.getLogger(name)
