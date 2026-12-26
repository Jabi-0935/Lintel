# pyright: strict
"""Users service layer (cross-module boundary for user lookups and updates)."""

from __future__ import annotations

from beanie import PydanticObjectId
from motor.motor_asyncio import AsyncIOMotorClientSession
from pymongo.errors import DuplicateKeyError

from app.core.clock import now_utc
from app.core.errors import DomainError, ErrorCode
from app.modules.users.models import User
from app.modules.users.schemas import UserAuthRecord, UserRead, UserUpdate


def to_user_auth_record(user: User) -> UserAuthRecord:
    assert user.id is not None
    return UserAuthRecord(
        id=user.id,
        email=user.email,
        password_hash=user.password_hash,
        name=user.name,
        phone=user.phone,
        roles=tuple(user.roles),
        is_active=user.is_active,
        last_login_at=user.last_login_at,
        created_at=user.created_at,
        updated_at=user.updated_at,
    )


def to_user_read(user: User | UserAuthRecord) -> UserRead:
    assert user.id is not None
    return UserRead(
        id=str(user.id),
        email=user.email,
        name=user.name,
        phone=user.phone,
        roles=list(user.roles),
        is_active=user.is_active,
        last_login_at=user.last_login_at,
        created_at=user.created_at,
        updated_at=user.updated_at,
    )


async def get_user_by_id(user_id: str | PydanticObjectId) -> User | None:
    try:
        oid = (
            user_id
            if isinstance(user_id, PydanticObjectId)
            else PydanticObjectId(user_id)
        )
    except Exception:
        return None
    return await User.get(oid)


async def get_auth_user_by_id(
    user_id: str | PydanticObjectId,
) -> UserAuthRecord | None:
    user = await get_user_by_id(user_id)
    if user is None or user.id is None:
        return None
    return to_user_auth_record(user)


async def get_user_by_email(email: str) -> User | None:
    normalized = email.strip().lower()
    return await User.find_one(User.email == normalized)


async def get_auth_user_by_email(email: str) -> UserAuthRecord | None:
    user = await get_user_by_email(email)
    if user is None or user.id is None:
        return None
    return to_user_auth_record(user)


async def create_user(
    *,
    email: str,
    password_hash: str,
    name: str,
    phone: str | None = None,
) -> User:
    normalized_email = email.strip().lower()
    user = User(
        email=normalized_email,
        password_hash=password_hash,
        name=name.strip(),
        phone=phone.strip() if phone else None,
        roles=["owner"],
        is_active=True,
    )
    try:
        return await user.insert()
    except DuplicateKeyError as exc:
        raise DomainError(
            409,
            ErrorCode.EMAIL_TAKEN,
            "An account with this email already exists.",
            details={"field": "email"},
        ) from exc


async def create_owner_user(
    *,
    email: str,
    password_hash: str,
    name: str,
    phone: str | None = None,
) -> UserAuthRecord:
    user = await create_user(
        email=email,
        password_hash=password_hash,
        name=name,
        phone=phone,
    )
    return to_user_auth_record(user)


async def touch_last_login(user: User) -> None:
    user.last_login_at = now_utc()
    await user.save()


async def record_login(user_id: PydanticObjectId) -> UserAuthRecord:
    user = await User.get(user_id)
    if user is None or user.id is None:
        raise DomainError(401, ErrorCode.UNAUTHORIZED, "Account is inactive or missing")
    user.last_login_at = now_utc()
    await user.save()
    return to_user_auth_record(user)


async def update_user_password(
    user_id: PydanticObjectId,
    new_password_hash: str,
    *,
    session: AsyncIOMotorClientSession | None = None,
) -> UserAuthRecord:
    user = await User.get(user_id, session=session)
    if user is None:
        raise DomainError(404, ErrorCode.NOT_FOUND, "User not found")
    user.password_hash = new_password_hash
    await user.save(session=session)
    return to_user_auth_record(user)


async def update_profile(user_id: PydanticObjectId, payload: UserUpdate) -> UserRead:
    user = await User.get(user_id)
    if user is None or not user.is_active:
        raise DomainError(401, ErrorCode.UNAUTHORIZED, "User not found or inactive")
    if payload.name is not None:
        stripped = payload.name.strip()
        if not stripped:
            raise DomainError(
                422,
                ErrorCode.VALIDATION_ERROR,
                "Name cannot be blank",
                details={
                    "fields": [{"loc": "body.name", "msg": "Name cannot be blank"}]
                },
            )
        user.name = stripped
    if "phone" in payload.model_fields_set:
        user.phone = payload.phone.strip() if payload.phone else None
    await user.save()
    return to_user_read(user)
