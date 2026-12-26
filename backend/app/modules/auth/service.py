# pyright: strict
"""Auth service: register, login, rotating refresh + reuse detection, reset."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import Awaitable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import cast
from urllib.parse import urlencode

from beanie import PydanticObjectId
from pymongo.errors import OperationFailure
from pymongo.results import UpdateResult

from app.core.clock import now_utc
from app.core.config import get_settings
from app.core.db import transaction
from app.core.email import (
    build_password_changed_email,
    build_password_reset_email,
    get_email_provider,
)
from app.core.errors import DomainError, ErrorCode
from app.core.logging import get_logger
from app.core.security import (
    create_access_token,
    generate_opaque_token,
    hash_opaque_token,
    hash_password,
    validate_password_policy,
    verify_password,
)
from app.modules.audit import service as audit_service
from app.modules.auth.models import PasswordResetToken, RefreshToken
from app.modules.auth.schemas import AuthResponse
from app.modules.users.schemas import UserAuthRecord
from app.modules.users.service import (
    create_owner_user,
    get_auth_user_by_email,
    get_auth_user_by_id,
    record_login,
    to_user_read,
    update_user_password,
)

logger = get_logger(__name__)

RESET_TOKEN_TTL_MINUTES = 30


@dataclass(slots=True)
class IssuedSession:
    auth_response: AuthResponse
    raw_refresh_token: str


def _as_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


async def _issue_session_for_user(
    user: UserAuthRecord,
    *,
    family_id: str | None = None,
    user_agent: str | None = None,
    ip: str | None = None,
) -> IssuedSession:
    settings = get_settings()
    access_token, expires_in = create_access_token(
        user_id=str(user.id),
        roles=list(user.roles),
    )
    raw_refresh = generate_opaque_token()
    now = now_utc()
    refresh_doc = RefreshToken(
        user_id=user.id,
        family_id=family_id or uuid.uuid4().hex,
        token_hash=hash_opaque_token(raw_refresh),
        expires_at=now + timedelta(days=settings.jwt_refresh_ttl_days),
        user_agent=user_agent,
        ip=ip,
    )
    await refresh_doc.insert()
    return IssuedSession(
        auth_response=AuthResponse(
            user=to_user_read(user),
            access_token=access_token,
            expires_in=expires_in,
            refresh_token=raw_refresh,
        ),
        raw_refresh_token=raw_refresh,
    )


async def register_owner(
    *,
    email: str,
    password: str,
    name: str,
    phone: str | None,
    user_agent: str | None,
    ip: str | None,
) -> IssuedSession:
    validate_password_policy(password)
    pw_hash = hash_password(password)
    user = await create_owner_user(
        email=email,
        password_hash=pw_hash,
        name=name,
        phone=phone,
    )
    return await _issue_session_for_user(user, user_agent=user_agent, ip=ip)


async def login_owner(
    *,
    email: str,
    password: str,
    user_agent: str | None,
    ip: str | None,
) -> IssuedSession:
    user = await get_auth_user_by_email(email)
    if (
        user is None
        or not user.is_active
        or not verify_password(password, user.password_hash)
    ):
        raise DomainError(
            401,
            ErrorCode.INVALID_CREDENTIALS,
            "Invalid email or password",
        )
    updated_user = await record_login(user.id)
    return await _issue_session_for_user(updated_user, user_agent=user_agent, ip=ip)


async def _revoke_family(family_id: str, now: datetime) -> None:
    q = RefreshToken.find(
        RefreshToken.family_id == family_id,
        RefreshToken.revoked_at == None,  # noqa: E711
    ).update({"$set": {"revoked_at": now, "updated_at": now}})
    await cast(Awaitable[UpdateResult], q)


async def revoke_all_user_refresh_tokens(
    user_id: PydanticObjectId,
    *,
    now: datetime | None = None,
) -> None:
    ts = now or now_utc()
    q = RefreshToken.find(
        RefreshToken.user_id == user_id,
        RefreshToken.revoked_at == None,  # noqa: E711
    ).update({"$set": {"revoked_at": ts, "updated_at": ts}})
    await cast(Awaitable[UpdateResult], q)


async def refresh_session(
    *,
    raw_refresh_token: str | None,
    user_agent: str | None,
    ip: str | None,
) -> IssuedSession:
    if not raw_refresh_token:
        raise DomainError(401, ErrorCode.UNAUTHORIZED, "Missing refresh token")

    token_hash = hash_opaque_token(raw_refresh_token)
    existing = await RefreshToken.find_one(RefreshToken.token_hash == token_hash)
    if existing is None:
        raise DomainError(401, ErrorCode.UNAUTHORIZED, "Invalid refresh token")

    now = now_utc()
    if existing.revoked_at is not None or existing.replaced_by is not None:
        await _revoke_family(existing.family_id, now)
        logger.warning(
            "Refresh token reuse detected; revoked family",
            extra={"family_id": existing.family_id, "user_id": str(existing.user_id)},
        )
        raise DomainError(
            401,
            ErrorCode.TOKEN_REUSED,
            "Refresh token reuse detected; session family revoked",
        )

    if _as_utc(existing.expires_at) <= now:
        raise DomainError(401, ErrorCode.UNAUTHORIZED, "Refresh token expired")

    user = await get_auth_user_by_id(existing.user_id)
    if user is None or not user.is_active:
        raise DomainError(401, ErrorCode.UNAUTHORIZED, "Account is inactive or missing")

    settings = get_settings()
    new_raw = generate_opaque_token()
    new_doc = RefreshToken(
        user_id=user.id,
        family_id=existing.family_id,
        token_hash=hash_opaque_token(new_raw),
        expires_at=now + timedelta(days=settings.jwt_refresh_ttl_days),
        user_agent=user_agent,
        ip=ip,
    )

    try:
        async with transaction() as session:
            inserted = await new_doc.insert(session=session)
            assert inserted.id is not None
            update_query = RefreshToken.find(
                RefreshToken.id == existing.id,
                RefreshToken.revoked_at == None,  # noqa: E711
                RefreshToken.replaced_by == None,  # noqa: E711
                session=session,
            ).update(
                {
                    "$set": {
                        "revoked_at": now,
                        "replaced_by": inserted.id,
                        "updated_at": now,
                    }
                }
            )
            update_result = await cast(Awaitable[UpdateResult], update_query)
            if update_result.modified_count != 1:
                # Concurrent reuse race detected
                await _revoke_family(existing.family_id, now)
                raise DomainError(
                    401,
                    ErrorCode.TOKEN_REUSED,
                    "Refresh token reuse detected; session family revoked",
                )
    except OperationFailure as exc:
        if exc.code == 112 or exc.has_error_label("TransientTransactionError"):
            # Wait briefly for the winning transaction to commit so family revocation
            # covers the replacement token too.
            for _ in range(10):
                latest = await RefreshToken.find_one(RefreshToken.id == existing.id)
                if (
                    latest is None
                    or latest.revoked_at is not None
                    or latest.replaced_by is not None
                ):
                    break
                await asyncio.sleep(0.005)
            await _revoke_family(existing.family_id, now)
            logger.warning(
                "Concurrent refresh token write conflict; revoked family",
                extra={
                    "family_id": existing.family_id,
                    "user_id": str(existing.user_id),
                },
            )
            raise DomainError(
                401,
                ErrorCode.TOKEN_REUSED,
                "Refresh token reuse detected; session family revoked",
            ) from exc
        raise

    access_token, expires_in = create_access_token(
        user_id=str(user.id),
        roles=list(user.roles),
    )
    return IssuedSession(
        auth_response=AuthResponse(
            user=to_user_read(user),
            access_token=access_token,
            expires_in=expires_in,
            refresh_token=new_raw,
        ),
        raw_refresh_token=new_raw,
    )


async def logout_session(*, raw_refresh_token: str | None) -> None:
    if not raw_refresh_token:
        return
    token_hash = hash_opaque_token(raw_refresh_token)
    existing = await RefreshToken.find_one(RefreshToken.token_hash == token_hash)
    if existing is not None:
        await _revoke_family(existing.family_id, now_utc())


async def change_password(
    *,
    user_id: PydanticObjectId,
    current_password: str,
    new_password: str,
) -> None:
    user = await get_auth_user_by_id(user_id)
    if user is None or not user.is_active:
        raise DomainError(401, ErrorCode.UNAUTHORIZED, "Account is inactive or missing")
    if not verify_password(current_password, user.password_hash):
        raise DomainError(
            401,
            ErrorCode.INVALID_CREDENTIALS,
            "Current password is incorrect",
        )
    validate_password_policy(new_password)
    new_hash = hash_password(new_password)
    now = now_utc()
    async with transaction() as session:
        await update_user_password(user_id, new_hash, session=session)
        await audit_service.record(
            owner_id=user_id,
            actor_id=user_id,
            entity_type="user",
            entity_id=user_id,
            action="update",
            before={"event": "password_change"},
            after={"event": "password_changed"},
            session=session,
        )
    await revoke_all_user_refresh_tokens(user_id, now=now)

    try:
        msg = build_password_changed_email(to_email=user.email, name=user.name)
        await get_email_provider().send(msg)
    except Exception as exc:
        logger.warning(
            "Failed to send password changed email",
            extra={"user_id": str(user_id), "error": str(exc)},
        )


async def request_password_reset(*, email: str) -> None:
    """Create a 30-min reset token and email it if account exists (always 202)."""
    user = await get_auth_user_by_email(email)
    if user is None or not user.is_active:
        return

    raw_token = generate_opaque_token()
    now = now_utc()
    reset_doc = PasswordResetToken(
        user_id=user.id,
        token_hash=hash_opaque_token(raw_token),
        expires_at=now + timedelta(minutes=RESET_TOKEN_TTL_MINUTES),
    )
    await reset_doc.insert()

    settings = get_settings()
    base = settings.web_base_url.rstrip("/")
    reset_url = f"{base}/reset-password?{urlencode({'token': raw_token})}"
    msg = build_password_reset_email(
        to_email=user.email,
        name=user.name,
        reset_url=reset_url,
    )
    await get_email_provider().send(msg)


async def reset_password(*, raw_token: str, new_password: str) -> None:
    """Consume a single-use reset token, update password, and revoke sessions."""
    validate_password_policy(new_password)
    token_hash = hash_opaque_token(raw_token)
    reset_doc = await PasswordResetToken.find_one(
        PasswordResetToken.token_hash == token_hash
    )
    now = now_utc()

    if (
        reset_doc is None
        or reset_doc.used_at is not None
        or _as_utc(reset_doc.expires_at) <= now
    ):
        raise DomainError(
            401,
            ErrorCode.RESET_TOKEN_INVALID,
            "Password reset token is invalid or has expired",
        )

    user = await get_auth_user_by_id(reset_doc.user_id)
    if user is None or not user.is_active:
        raise DomainError(
            401,
            ErrorCode.RESET_TOKEN_INVALID,
            "Password reset token is invalid or has expired",
        )

    new_hash = hash_password(new_password)

    try:
        async with transaction() as session:
            update_query = PasswordResetToken.find(
                PasswordResetToken.id == reset_doc.id,
                PasswordResetToken.used_at == None,  # noqa: E711
                session=session,
            ).update({"$set": {"used_at": now, "updated_at": now}})
            update_result = await cast(Awaitable[UpdateResult], update_query)
            if update_result.modified_count != 1:
                raise DomainError(
                    401,
                    ErrorCode.RESET_TOKEN_INVALID,
                    "Password reset token has already been used",
                )
            await update_user_password(user.id, new_hash, session=session)
            await audit_service.record(
                owner_id=user.id,
                actor_id=user.id,
                entity_type="user",
                entity_id=user.id,
                action="update",
                before={"event": "password_reset"},
                after={"event": "password_reset_completed"},
                session=session,
            )
    except OperationFailure as exc:
        if exc.code == 112 or exc.has_error_label("TransientTransactionError"):
            for _ in range(10):
                latest_reset = await PasswordResetToken.find_one(
                    PasswordResetToken.id == reset_doc.id
                )
                if latest_reset is None or latest_reset.used_at is not None:
                    raise DomainError(
                        401,
                        ErrorCode.RESET_TOKEN_INVALID,
                        "Password reset token has already been used",
                    ) from exc
                await asyncio.sleep(0.005)
            raise DomainError(
                401,
                ErrorCode.RESET_TOKEN_INVALID,
                "Password reset token has already been used",
            ) from exc
        raise

    await revoke_all_user_refresh_tokens(user.id, now=now)

    try:
        msg = build_password_changed_email(to_email=user.email, name=user.name)
        await get_email_provider().send(msg)
    except Exception as exc:
        logger.warning(
            "Failed to send password reset confirmation email",
            extra={"user_id": str(user.id), "error": str(exc)},
        )
