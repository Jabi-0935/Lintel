# pyright: strict
"""Users profile FastAPI router (/me)."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from app.core.errors import DomainError, ErrorCode, ErrorEnvelope
from app.modules.auth.deps import CurrentUser, get_current_user
from app.modules.users.schemas import UserRead, UserUpdate
from app.modules.users.service import get_user_by_id, to_user_read, update_profile

router = APIRouter(tags=["users"])


@router.get(
    "/me",
    response_model=UserRead,
    summary="Get authenticated owner profile",
    operation_id="users_get_me",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
    },
)
async def get_me(current_user: CurrentUser = Depends(get_current_user)) -> UserRead:
    user = await get_user_by_id(current_user.id)
    if user is None or not user.is_active:
        raise DomainError(401, ErrorCode.UNAUTHORIZED, "User not found or inactive")
    return to_user_read(user)


@router.patch(
    "/me",
    response_model=UserRead,
    summary="Update authenticated owner profile",
    operation_id="users_update_me",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def patch_me(
    payload: UserUpdate,
    current_user: CurrentUser = Depends(get_current_user),
) -> UserRead:
    return await update_profile(current_user.id, payload)
