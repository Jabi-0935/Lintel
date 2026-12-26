# pyright: strict
"""Authentication dependencies for FastAPI routes."""

from __future__ import annotations

from dataclasses import dataclass

from beanie import PydanticObjectId
from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.errors import DomainError, ErrorCode
from app.core.security import decode_access_token
from app.modules.users.service import get_user_by_id

_bearer_scheme = HTTPBearer(auto_error=False)


@dataclass(frozen=True, slots=True)
class CurrentUser:
    """Authenticated owner context injected into protected routes."""

    id: PydanticObjectId
    email: str
    name: str
    phone: str | None
    roles: list[str]
    is_active: bool


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
) -> CurrentUser:
    """Validate Bearer JWT and return the active authenticated user."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise DomainError(401, ErrorCode.UNAUTHORIZED, "Authentication required")

    claims = decode_access_token(credentials.credentials)
    sub = claims.get("sub")
    if not isinstance(sub, str) or not sub:
        raise DomainError(401, ErrorCode.UNAUTHORIZED, "Invalid token subject")

    user = await get_user_by_id(sub)
    if user is None or not user.is_active or user.id is None:
        raise DomainError(401, ErrorCode.UNAUTHORIZED, "Account is inactive or missing")

    return CurrentUser(
        id=user.id,
        email=user.email,
        name=user.name,
        phone=user.phone,
        roles=list(user.roles),
        is_active=user.is_active,
    )
