# pyright: strict
"""Auth API schemas."""

from __future__ import annotations

from pydantic import EmailStr, Field

from app.core.schemas import StrictBaseModel
from app.modules.users.schemas import UserRead


class RegisterRequest(StrictBaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    name: str = Field(min_length=1, max_length=120)
    phone: str | None = Field(default=None, max_length=32)


class LoginRequest(StrictBaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class RefreshRequest(StrictBaseModel):
    refresh_token: str | None = Field(default=None, min_length=1, max_length=512)


class LogoutRequest(StrictBaseModel):
    refresh_token: str | None = Field(default=None, min_length=1, max_length=512)


class ChangePasswordRequest(StrictBaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class ForgotPasswordRequest(StrictBaseModel):
    email: EmailStr


class ResetPasswordRequest(StrictBaseModel):
    token: str = Field(min_length=1, max_length=512)
    new_password: str = Field(min_length=8, max_length=128)


class AuthResponse(StrictBaseModel):
    user: UserRead
    access_token: str
    token_type: str = "bearer"  # noqa: S105
    expires_in: int
    refresh_token: str | None = None


class OkResponse(StrictBaseModel):
    ok: bool = True


class MessageResponse(StrictBaseModel):
    message: str
