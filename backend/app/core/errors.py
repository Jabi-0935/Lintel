# pyright: strict
"""Standardized API error codes, DomainError, and FastAPI exception handlers."""

from __future__ import annotations

from enum import StrEnum
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.logging import get_logger, redact_pii, request_id_var
from app.domain.money import DomainValidationError

logger = get_logger(__name__)


class ErrorCode(StrEnum):
    """Contract error codes (01-contracts.md §6 + platform codes)."""

    # Standard HTTP / Platform
    UNAUTHORIZED = "unauthorized"
    FORBIDDEN = "forbidden"
    NOT_FOUND = "not_found"
    CONFLICT = "conflict"
    VALIDATION_ERROR = "validation_error"
    RATE_LIMITED = "rate_limited"
    INTERNAL_ERROR = "internal_error"

    # Idempotency & Auth / P9
    IDEMPOTENCY_IN_FLIGHT = "idempotency_in_flight"
    IDEMPOTENCY_KEY_REUSED = "idempotency_key_reused"
    INVALID_CREDENTIALS = "invalid_credentials"
    EMAIL_TAKEN = "email_taken"
    TOKEN_REUSED = "token_reused"  # noqa: S105
    RESET_TOKEN_INVALID = "reset_token_invalid"  # noqa: S105

    # Domain / Entities (Phases 2-7)
    UNIT_NAME_TAKEN = "unit_name_taken"
    PROPERTY_NAME_TAKEN = "property_name_taken"
    UNIT_HAS_ACTIVE_TENANCY = "unit_has_active_tenancy"
    TENANCY_DATES_OVERLAP = "tenancy_dates_overlap"
    TENANT_ALREADY_HAS_ACTIVE_TENANCY = "tenant_already_has_active_tenancy"
    BILLING_DAY_LOCKED = "billing_day_locked"
    RENT_REVISION_INVALID = "rent_revision_invalid"
    PAYMENT_EXCEEDS_ALLOCATION = "payment_exceeds_allocation"
    ALLOCATION_INVALID = "allocation_invalid"
    CHARGE_CANCELLED = "charge_cancelled"
    BILL_SPLIT_INVALID = "bill_split_invalid"
    BILL_PERIOD_INVALID = "bill_period_invalid"
    DEPOSIT_ALREADY_SETTLED = "deposit_already_settled"
    SETTLEMENT_INVALID = "settlement_invalid"
    FILE_TYPE_NOT_ALLOWED = "file_type_not_allowed"
    FILE_TOO_LARGE = "file_too_large"
    UPLOAD_NOT_FOUND = "upload_not_found"
    ENTITY_IN_USE = "entity_in_use"


class ErrorBody(BaseModel):
    code: str
    message: str
    details: dict[str, Any] = {}
    request_id: str


class ErrorEnvelope(BaseModel):
    error: ErrorBody


class DomainError(Exception):
    """Application/domain exception mapped cleanly to the standard error envelope."""

    def __init__(
        self,
        status_code: int,
        code: ErrorCode | str,
        message: str,
        details: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = str(code)
        self.message = message
        self.details = details or {}
        self.headers = headers


def _error_response(
    status_code: int,
    code: str,
    message: str,
    details: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    req_id = request_id_var.get("-")
    payload = {
        "error": {
            "code": code,
            "message": message,
            "details": redact_pii(details or {}),
            "request_id": req_id,
        }
    }
    return JSONResponse(status_code=status_code, content=payload, headers=headers)


def _status_to_default_code(status_code: int) -> str:
    mapping = {
        401: ErrorCode.UNAUTHORIZED,
        403: ErrorCode.FORBIDDEN,
        404: ErrorCode.NOT_FOUND,
        409: ErrorCode.CONFLICT,
        422: ErrorCode.VALIDATION_ERROR,
        429: ErrorCode.RATE_LIMITED,
    }
    return str(
        mapping.get(
            status_code, ErrorCode.INTERNAL_ERROR if status_code >= 500 else "error"
        )
    )


def register_exception_handlers(app: FastAPI) -> None:
    """Attach global FastAPI exception handlers returning the standard error shape."""

    @app.exception_handler(DomainError)
    async def _domain_error_handler(
        _request: Request, exc: DomainError
    ) -> JSONResponse:
        return _error_response(
            status_code=exc.status_code,
            code=exc.code,
            message=exc.message,
            details=exc.details,
            headers=exc.headers,
        )

    @app.exception_handler(DomainValidationError)
    async def _domain_validation_handler(
        _request: Request, exc: DomainValidationError
    ) -> JSONResponse:
        return _error_response(
            status_code=422,
            code=exc.code,
            message=exc.message,
            details=dict(exc.details),
        )

    @app.exception_handler(RequestValidationError)
    async def _request_validation_handler(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        fields: list[dict[str, str]] = []
        for err in exc.errors():
            loc_parts = [str(part) for part in err.get("loc", ())]
            fields.append(
                {
                    "loc": ".".join(loc_parts),
                    "msg": str(err.get("msg", "Invalid value")),
                }
            )
        return _error_response(
            status_code=422,
            code=ErrorCode.VALIDATION_ERROR,
            message="Validation failed",
            details={"fields": fields},
        )

    @app.exception_handler(StarletteHTTPException)
    async def _http_exception_handler(
        _request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        code = _status_to_default_code(exc.status_code)
        detail_msg = exc.detail or "Request failed"
        return _error_response(
            status_code=exc.status_code,
            code=code,
            message=detail_msg,
            headers=dict(exc.headers) if exc.headers else None,
        )

    @app.exception_handler(Exception)
    async def _unhandled_exception_handler(
        request: Request, exc: Exception
    ) -> JSONResponse:
        logger.exception(
            "Unhandled server exception",
            extra={"method": request.method, "path": request.url.path},
            exc_info=exc,
        )
        return _error_response(
            status_code=500,
            code=ErrorCode.INTERNAL_ERROR,
            message="An internal error occurred.",
            details={},
        )
