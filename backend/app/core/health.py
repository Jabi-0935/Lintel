# pyright: strict
"""Health check registry and /health + /version endpoints."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Literal

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from app.core.config import get_settings
from app.core.db import ping_db
from app.core.schemas import StrictBaseModel

StorageCheckFn = Callable[[], Awaitable[bool]]

_storage_health_check: StorageCheckFn | None = None


def register_storage_health_check(fn: StorageCheckFn | None) -> None:
    """Register an async storage check callback (used by core.storage in M7-BE)."""
    global _storage_health_check
    _storage_health_check = fn


class HealthResponse(StrictBaseModel):
    status: Literal["ok", "degraded"]
    db: Literal["ok", "error"]
    storage: Literal["ok", "error", "unconfigured"]
    env: str


class VersionResponse(StrictBaseModel):
    name: str
    version: str
    env: str


router = APIRouter(tags=["system"])


@router.get(
    "/health",
    response_model=HealthResponse,
    summary="Deep health check (MongoDB + storage hook)",
    operation_id="system_health",
)
async def get_health() -> JSONResponse:
    settings = get_settings()
    db_ok = await ping_db()
    storage_status: Literal["ok", "error", "unconfigured"] = "unconfigured"
    if _storage_health_check is not None:
        try:
            storage_ok = await _storage_health_check()
            storage_status = "ok" if storage_ok else "error"
        except Exception:
            storage_status = "error"

    overall_ok = db_ok and storage_status != "error"
    payload = HealthResponse(
        status="ok" if overall_ok else "degraded",
        db="ok" if db_ok else "error",
        storage=storage_status,
        env=settings.app_env,
    )
    return JSONResponse(
        status_code=200 if overall_ok else 503,
        content=payload.model_dump(),
    )


@router.get(
    "/version",
    response_model=VersionResponse,
    summary="API version metadata",
    operation_id="system_version",
)
async def get_version() -> VersionResponse:
    settings = get_settings()
    return VersionResponse(
        name="house-api",
        version=settings.app_version,
        env=settings.app_env,
    )
