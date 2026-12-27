# pyright: strict
"""Auth FastAPI router (register, login, refresh, logout, password management)."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Body, Depends, Request, Response, status

from app.core.config import get_settings
from app.core.errors import ErrorEnvelope
from app.core.security import client_ip, rate_limiter
from app.modules.auth.deps import CurrentUser, get_current_user
from app.modules.auth.schemas import (
    AuthResponse,
    ChangePasswordRequest,
    ForgotPasswordRequest,
    LoginRequest,
    LogoutRequest,
    MessageResponse,
    OkResponse,
    RefreshRequest,
    RegisterRequest,
    ResetPasswordRequest,
)
from app.modules.auth.service import (
    IssuedSession,
    change_password,
    login_owner,
    logout_session,
    refresh_session,
    register_owner,
    request_password_reset,
    reset_password,
)

router = APIRouter(prefix="/auth", tags=["auth"])

REFRESH_COOKIE_NAME = "refresh_token"
REFRESH_COOKIE_PATH = "/api/v1/auth"


def _is_web_client(request: Request) -> bool:
    return request.headers.get("x-client-type", "").strip().lower() == "web"


def _is_secure_cookie(request: Request) -> bool:
    settings = get_settings()
    forwarded_proto = request.headers.get("x-forwarded-proto", "").strip().lower()
    return (
        settings.is_prod or request.url.scheme == "https" or forwarded_proto == "https"
    )


def _cookie_samesite(request: Request) -> Literal["lax", "none"]:
    """Use SameSite=None on HTTPS/prod so cross-origin SPAs send cookies."""
    return "none" if _is_secure_cookie(request) else "lax"


def _apply_session_transport(
    request: Request,
    response: Response,
    issued: IssuedSession,
) -> AuthResponse:
    if _is_web_client(request):
        settings = get_settings()
        response.set_cookie(
            key=REFRESH_COOKIE_NAME,
            value=issued.raw_refresh_token,
            max_age=settings.jwt_refresh_ttl_days * 86400,
            httponly=True,
            samesite=_cookie_samesite(request),
            secure=_is_secure_cookie(request),
            path=REFRESH_COOKIE_PATH,
        )
        return issued.auth_response.model_copy(update={"refresh_token": None})
    return issued.auth_response


@router.post(
    "/register",
    response_model=AuthResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new owner account",
    operation_id="auth_register",
    responses={
        409: {"model": ErrorEnvelope, "description": "Email already registered"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
        429: {"model": ErrorEnvelope, "description": "Rate limited"},
    },
)
async def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
) -> AuthResponse:
    settings = get_settings()
    ip = client_ip(request)
    rate_limiter.check(
        f"register:{ip}",
        limit=settings.auth_rate_limit_max * 2,
        window_seconds=settings.auth_rate_limit_window_sec,
    )
    issued = await register_owner(
        email=str(payload.email),
        password=payload.password,
        name=payload.name,
        phone=payload.phone,
        user_agent=request.headers.get("user-agent"),
        ip=ip,
    )
    return _apply_session_transport(request, response, issued)


@router.post(
    "/login",
    response_model=AuthResponse,
    summary="Sign in with email and password",
    operation_id="auth_login",
    responses={
        401: {"model": ErrorEnvelope, "description": "Invalid credentials"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
        429: {"model": ErrorEnvelope, "description": "Rate limited"},
    },
)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
) -> AuthResponse:
    settings = get_settings()
    ip = client_ip(request)
    normalized_email = str(payload.email).strip().lower()
    rate_limiter.check(
        f"login:ip:{ip}",
        limit=settings.auth_rate_limit_max * 2,
        window_seconds=settings.auth_rate_limit_window_sec,
    )
    rate_limiter.check(
        f"login:{ip}:{normalized_email}",
        limit=settings.auth_rate_limit_max,
        window_seconds=settings.auth_rate_limit_window_sec,
    )
    issued = await login_owner(
        email=normalized_email,
        password=payload.password,
        user_agent=request.headers.get("user-agent"),
        ip=ip,
    )
    return _apply_session_transport(request, response, issued)


@router.post(
    "/refresh",
    response_model=AuthResponse,
    summary="Rotate refresh token and issue a new access token",
    operation_id="auth_refresh",
    responses={
        401: {
            "model": ErrorEnvelope,
            "description": "Invalid, expired, or reused token",
        },
    },
)
async def refresh(
    request: Request,
    response: Response,
    payload: RefreshRequest | None = Body(default=None),
) -> AuthResponse:
    if _is_web_client(request):
        raw_token = request.cookies.get(REFRESH_COOKIE_NAME)
    else:
        raw_token = payload.refresh_token if payload is not None else None

    issued = await refresh_session(
        raw_refresh_token=raw_token,
        user_agent=request.headers.get("user-agent"),
        ip=client_ip(request),
    )
    return _apply_session_transport(request, response, issued)


@router.post(
    "/logout",
    response_model=OkResponse,
    summary="Revoke refresh token family and clear web session cookie",
    operation_id="auth_logout",
)
async def logout(
    request: Request,
    response: Response,
    payload: LogoutRequest | None = Body(default=None),
) -> OkResponse:
    if _is_web_client(request):
        raw_token = request.cookies.get(REFRESH_COOKIE_NAME)
    else:
        raw_token = (
            payload.refresh_token if payload is not None else None
        ) or request.cookies.get(REFRESH_COOKIE_NAME)

    await logout_session(raw_refresh_token=raw_token)
    if _is_web_client(request) or REFRESH_COOKIE_NAME in request.cookies:
        response.delete_cookie(
            key=REFRESH_COOKIE_NAME,
            path=REFRESH_COOKIE_PATH,
            httponly=True,
            samesite=_cookie_samesite(request),
            secure=_is_secure_cookie(request),
        )
    return OkResponse(ok=True)


@router.post(
    "/change-password",
    response_model=OkResponse,
    summary="Change password for authenticated owner",
    operation_id="auth_change_password",
    responses={
        401: {
            "model": ErrorEnvelope,
            "description": "Unauthorized or invalid current password",
        },
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def change_password_endpoint(
    payload: ChangePasswordRequest,
    current_user: CurrentUser = Depends(get_current_user),
) -> OkResponse:
    await change_password(
        user_id=current_user.id,
        current_password=payload.current_password,
        new_password=payload.new_password,
    )
    return OkResponse(ok=True)


@router.post(
    "/forgot-password",
    response_model=MessageResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Request a password reset email (always returns 202)",
    operation_id="auth_forgot_password",
    responses={
        422: {"model": ErrorEnvelope, "description": "Validation error"},
        429: {"model": ErrorEnvelope, "description": "Rate limited"},
    },
)
async def forgot_password_endpoint(
    payload: ForgotPasswordRequest,
    request: Request,
) -> MessageResponse:
    settings = get_settings()
    ip = client_ip(request)
    normalized_email = str(payload.email).strip().lower()
    rate_limiter.check(
        f"forgot:ip:{ip}",
        limit=settings.auth_rate_limit_max * 2,
        window_seconds=settings.auth_rate_limit_window_sec,
    )
    rate_limiter.check(
        f"forgot:{ip}:{normalized_email}",
        limit=settings.auth_rate_limit_max,
        window_seconds=settings.auth_rate_limit_window_sec,
    )
    await request_password_reset(email=normalized_email)
    return MessageResponse(
        message=(
            "If an account exists for that email, a password reset link has been sent."
        )
    )


@router.post(
    "/reset-password",
    response_model=OkResponse,
    summary="Reset password using single-use reset token and revoke all sessions",
    operation_id="auth_reset_password",
    responses={
        401: {"model": ErrorEnvelope, "description": "Invalid or expired reset token"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
        429: {"model": ErrorEnvelope, "description": "Rate limited"},
    },
)
async def reset_password_endpoint(
    payload: ResetPasswordRequest,
    request: Request,
) -> OkResponse:
    settings = get_settings()
    ip = client_ip(request)
    rate_limiter.check(
        f"reset:{ip}",
        limit=settings.auth_rate_limit_max,
        window_seconds=settings.auth_rate_limit_window_sec,
    )
    await reset_password(raw_token=payload.token, new_password=payload.new_password)
    return OkResponse(ok=True)
