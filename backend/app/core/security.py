# pyright: strict
"""Argon2id hashing, JWT tokens, rate limiter, and security/request middlewares."""

from __future__ import annotations

import hashlib
import secrets
import time
import uuid
from collections import OrderedDict, deque
from datetime import timedelta
from typing import Any

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Request
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.responses import Response

from app.core.clock import now_utc
from app.core.config import get_settings
from app.core.errors import DomainError, ErrorCode
from app.core.logging import get_logger, request_id_var

logger = get_logger(__name__)

_password_hasher = PasswordHasher()


def hash_password(password: str) -> str:
    """Hash a plaintext password using Argon2id."""
    return _password_hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    """Verify a plaintext password against an Argon2id hash."""
    try:
        return _password_hasher.verify(password_hash, password)
    except VerifyMismatchError:
        return False
    except Exception:
        return False


def validate_password_policy(password: str) -> None:
    """Enforce baseline password requirements (min 8 chars, max 128 chars)."""
    if len(password) < 8:
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "Password must be at least 8 characters long",
            details={
                "fields": [
                    {"loc": "body.password", "msg": "Minimum length is 8 characters"}
                ]
            },
        )
    if len(password) > 128:
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "Password must not exceed 128 characters",
            details={
                "fields": [
                    {"loc": "body.password", "msg": "Maximum length is 128 characters"}
                ]
            },
        )


def hash_opaque_token(raw_token: str) -> str:
    """Return SHA-256 hex digest of an opaque refresh/reset token."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_opaque_token() -> str:
    """Generate a cryptographically random URL-safe token."""
    return secrets.token_urlsafe(48)


def create_access_token(
    *,
    user_id: str,
    roles: list[str],
    ttl_minutes: int | None = None,
) -> tuple[str, int]:
    """Create a signed HS256 JWT access token with sub/iss/aud/jti/exp/iat claims."""
    settings = get_settings()
    ttl_min = ttl_minutes if ttl_minutes is not None else settings.jwt_access_ttl_min
    issued_at = now_utc()
    expires_at = issued_at + timedelta(minutes=ttl_min)
    payload: dict[str, Any] = {
        "sub": user_id,
        "iss": settings.jwt_issuer,
        "aud": settings.jwt_audience,
        "jti": uuid.uuid4().hex,
        "iat": int(issued_at.timestamp()),
        "exp": int(expires_at.timestamp()),
        "roles": roles,
    }
    token = jwt.encode(payload, settings.jwt_secret, algorithm="HS256")
    return token, ttl_min * 60


def decode_access_token(token: str) -> dict[str, Any]:
    """Validate signature, iss, aud, and exp claims on an access JWT."""
    settings = get_settings()
    try:
        decoded: dict[str, Any] = jwt.decode(
            token,
            settings.jwt_secret,
            algorithms=["HS256"],
            issuer=settings.jwt_issuer,
            audience=settings.jwt_audience,
            options={"require": ["sub", "iss", "aud", "jti", "exp", "iat"]},
        )
        return decoded
    except jwt.PyJWTError as exc:
        raise DomainError(
            401,
            ErrorCode.UNAUTHORIZED,
            "Invalid or expired access token",
        ) from exc


class SlidingWindowRateLimiter:
    """In-memory sliding-window rate limiter with strict bounded bucket eviction."""

    _MAX_BUCKETS = 10_000

    def __init__(self, *, max_buckets: int = _MAX_BUCKETS) -> None:
        self._max_buckets = max_buckets
        self._buckets: OrderedDict[str, deque[float]] = OrderedDict()

    def _evict_stale(self, now: float, window_seconds: int) -> None:
        cutoff = now - window_seconds
        stale_keys = [
            k for k, dq in self._buckets.items() if not dq or dq[-1] <= cutoff
        ]
        for k in stale_keys:
            self._buckets.pop(k, None)

    def check(self, key: str, *, limit: int, window_seconds: int) -> None:
        if not get_settings().rate_limit_enabled:
            return
        now = time.monotonic()
        if key not in self._buckets and len(self._buckets) >= self._max_buckets:
            self._evict_stale(now, window_seconds)
            while len(self._buckets) >= self._max_buckets:
                self._buckets.pop(next(iter(self._buckets)))
        cutoff = now - window_seconds
        if key in self._buckets:
            self._buckets.move_to_end(key)
            bucket = self._buckets[key]
        else:
            bucket: deque[float] = deque()
            self._buckets[key] = bucket
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        if len(bucket) >= limit:
            retry_after = max(1, int(bucket[0] + window_seconds - now) + 1)
            logger.warning(
                "Rate limit exceeded",
                extra={"rate_limit_key": key, "limit": limit},
            )
            raise DomainError(
                429,
                ErrorCode.RATE_LIMITED,
                "Too many attempts. Please wait and try again.",
                details={"retry_after_seconds": retry_after},
                headers={"Retry-After": str(retry_after)},
            )
        bucket.append(now)

    def clear(self) -> None:
        self._buckets.clear()


rate_limiter = SlidingWindowRateLimiter()


def client_ip(request: Request) -> str:
    """Extract client IP respecting X-Forwarded-For when behind a reverse proxy."""
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    if request.client:
        return request.client.host
    return "unknown"


class RequestContextMiddleware(BaseHTTPMiddleware):
    """Assigns `request_id` per request and emits structured access logs."""

    async def dispatch(
        self, request: Request, call_next: RequestResponseEndpoint
    ) -> Response:
        incoming_id = request.headers.get("x-request-id")
        req_id = (
            incoming_id.strip()
            if incoming_id and incoming_id.strip()
            else uuid.uuid4().hex
        )
        token = request_id_var.set(req_id)
        start = time.perf_counter()
        try:
            response = await call_next(request)
        finally:
            duration_ms = round((time.perf_counter() - start) * 1000, 2)
            logger.info(
                "HTTP request",
                extra={
                    "method": request.method,
                    "path": request.url.path,
                    "duration_ms": duration_ms,
                },
            )
            request_id_var.reset(token)
        response.headers["X-Request-ID"] = req_id
        return response


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Attaches defensive HTTP security headers on every response."""

    async def dispatch(
        self, request: Request, call_next: RequestResponseEndpoint
    ) -> Response:
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault(
            "Referrer-Policy", "strict-origin-when-cross-origin"
        )
        response.headers.setdefault(
            "Permissions-Policy", "camera=(), microphone=(), geolocation=()"
        )
        response.headers.setdefault("X-XSS-Protection", "0")
        if get_settings().is_prod:
            response.headers.setdefault(
                "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
            )
        return response
