# pyright: strict
"""Billing FastAPI router (/charges, /payments, /tenancies/{id}/ledger, /jobs/*)."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, Header, Query, Response, status
from fastapi.responses import JSONResponse

from app.core.deps import require_internal_job_secret
from app.core.errors import DomainError, ErrorCode, ErrorEnvelope
from app.core.idempotency import (
    claim_idempotency,
    complete_idempotency,
    release_idempotency,
)
from app.core.pagination import DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT
from app.domain.dues import ChargeStatus
from app.jobs.scheduler import run_daily_jobs
from app.modules.auth.deps import CurrentUser, get_current_user
from app.modules.billing.models import ChargeType, PaymentMode
from app.modules.billing.schemas import (
    CancelRequest,
    ChargeCreate,
    ChargePage,
    ChargeRead,
    ChargeUpdate,
    DailyJobRunResponse,
    GenerateRentResponse,
    PaymentCreate,
    PaymentPage,
    PaymentRead,
    PaymentUpdate,
    TenancyBalanceRead,
    TenancyLedgerRead,
)
from app.modules.billing.service import (
    cancel_charge,
    cancel_payment,
    create_manual_charge,
    create_payment,
    generate_rent_for_tenancy_id,
    get_charge_detail,
    get_payment_detail,
    get_tenancy_ledger,
    list_charges,
    list_payments,
    tenancy_balance,
    update_charge,
    update_payment,
)

router = APIRouter(tags=["billing"])


@router.get(
    "/tenancies/{tenancy_id}/ledger",
    response_model=TenancyLedgerRead,
    summary="Get full tenancy ledger (balance, charges, payments, merged timeline)",
    operation_id="tenancies_get_ledger",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenancy not found"},
    },
)
async def get_ledger(
    tenancy_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> TenancyLedgerRead:
    return await get_tenancy_ledger(
        owner_id=current_user.id,
        tenancy_id=tenancy_id,
    )


@router.get(
    "/tenancies/{tenancy_id}/balance",
    response_model=TenancyBalanceRead,
    summary="Get derived tenancy balance, overdue total, and next due",
    operation_id="tenancies_get_balance",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenancy not found"},
    },
)
async def get_balance(
    tenancy_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> TenancyBalanceRead:
    return await tenancy_balance(
        owner_id=current_user.id,
        tenancy_id=tenancy_id,
    )


@router.post(
    "/tenancies/{tenancy_id}/generate-rent",
    response_model=GenerateRentResponse,
    summary="Idempotently generate due/catch-up rent charges for a tenancy",
    operation_id="tenancies_generate_rent",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenancy not found"},
    },
)
async def post_generate_rent(
    tenancy_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> GenerateRentResponse:
    as_of, created = await generate_rent_for_tenancy_id(
        owner_id=current_user.id,
        actor_id=current_user.id,
        tenancy_id=tenancy_id,
    )
    return GenerateRentResponse(
        tenancy_id=tenancy_id,
        as_of=as_of,
        charges_created=len(created),
        charges=created,
    )


@router.get(
    "/charges",
    response_model=ChargePage,
    summary="List owner-scoped charges (default sort: due_date descending)",
    operation_id="charges_list",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def get_charges(
    tenancy_id: str | None = Query(default=None, max_length=64),
    property_id: str | None = Query(default=None, max_length=64),
    charge_type: ChargeType | None = Query(default=None, alias="type"),
    status_filter: ChargeStatus | None = Query(default=None, alias="status"),
    overdue: bool | None = Query(default=None),
    period: str | None = Query(
        default=None, max_length=16, description="Month filter YYYY-MM"
    ),
    limit: int = Query(default=DEFAULT_PAGE_LIMIT, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=1024),
    current_user: CurrentUser = Depends(get_current_user),
) -> ChargePage:
    items, next_cursor = await list_charges(
        owner_id=current_user.id,
        tenancy_id=tenancy_id,
        property_id=property_id,
        charge_type=charge_type,
        status_filter=status_filter,
        overdue=overdue,
        period=period,
        limit=limit,
        cursor=cursor,
    )
    return ChargePage(items=items, next_cursor=next_cursor)


@router.post(
    "/charges",
    response_model=ChargeRead,
    status_code=status.HTTP_201_CREATED,
    summary="Create a manual charge (late_fee or other) and auto-apply credit FIFO",
    operation_id="charges_create",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenancy not found"},
        409: {"model": ErrorEnvelope, "description": "Archived tenancy"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def post_charge(
    payload: ChargeCreate,
    current_user: CurrentUser = Depends(get_current_user),
) -> ChargeRead:
    return await create_manual_charge(
        owner_id=current_user.id,
        actor_id=current_user.id,
        payload=payload,
    )


@router.get(
    "/charges/{charge_id}",
    response_model=ChargeRead,
    summary="Get charge details with allocation breakdown",
    operation_id="charges_get",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Charge not found"},
    },
)
async def get_charge(
    charge_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> ChargeRead:
    return await get_charge_detail(
        owner_id=current_user.id,
        charge_id=charge_id,
    )


@router.patch(
    "/charges/{charge_id}",
    response_model=ChargeRead,
    summary="Edit a charge and deterministically reallocate tenancy payments",
    operation_id="charges_update",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Charge not found"},
        409: {"model": ErrorEnvelope, "description": "charge_cancelled"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def patch_charge(
    charge_id: str,
    payload: ChargeUpdate,
    current_user: CurrentUser = Depends(get_current_user),
) -> ChargeRead:
    return await update_charge(
        owner_id=current_user.id,
        actor_id=current_user.id,
        charge_id=charge_id,
        payload=payload,
    )


@router.post(
    "/charges/{charge_id}/cancel",
    response_model=ChargeRead,
    summary="Cancel a charge and reallocate freed payments",
    operation_id="charges_cancel",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Charge not found"},
        409: {"model": ErrorEnvelope, "description": "charge_cancelled"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def post_cancel_charge(
    charge_id: str,
    payload: CancelRequest,
    current_user: CurrentUser = Depends(get_current_user),
) -> ChargeRead:
    return await cancel_charge(
        owner_id=current_user.id,
        actor_id=current_user.id,
        charge_id=charge_id,
        payload=payload,
    )


@router.get(
    "/payments",
    response_model=PaymentPage,
    summary="List owner-scoped payments (default sort: paid_on descending)",
    operation_id="payments_list",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def get_payments(
    tenancy_id: str | None = Query(default=None, max_length=64),
    property_id: str | None = Query(default=None, max_length=64),
    mode: PaymentMode | None = Query(default=None),
    include_cancelled: bool = Query(default=False),
    limit: int = Query(default=DEFAULT_PAGE_LIMIT, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=1024),
    current_user: CurrentUser = Depends(get_current_user),
) -> PaymentPage:
    items, next_cursor = await list_payments(
        owner_id=current_user.id,
        tenancy_id=tenancy_id,
        property_id=property_id,
        mode=mode,
        include_cancelled=include_cancelled,
        limit=limit,
        cursor=cursor,
    )
    return PaymentPage(items=items, next_cursor=next_cursor)


@router.post(
    "/payments",
    response_model=PaymentRead,
    status_code=status.HTTP_201_CREATED,
    summary="Record a payment (FIFO or explicit allocations; supports Idempotency-Key)",
    operation_id="payments_create",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {
            "model": ErrorEnvelope,
            "description": "Tenancy or proof document not found",
        },
        409: {
            "model": ErrorEnvelope,
            "description": "Idempotency conflict or archived tenancy",
        },
        422: {
            "model": ErrorEnvelope,
            "description": "Validation or allocation error",
        },
    },
)
async def post_payment(
    payload: PaymentCreate,
    idempotency_key: str | None = Header(
        default=None, alias="Idempotency-Key", max_length=256
    ),
    current_user: CurrentUser = Depends(get_current_user),
) -> PaymentRead | Response:
    record_id = None
    if idempotency_key is not None:
        cleaned_key = idempotency_key.strip()
        if not cleaned_key:
            raise DomainError(
                422,
                ErrorCode.VALIDATION_ERROR,
                "Idempotency-Key header cannot be blank",
                details={"field": "Idempotency-Key"},
            )
        claim = await claim_idempotency(
            owner_id=current_user.id,
            endpoint="POST:/api/v1/payments",
            key=cleaned_key,
            payload=payload.model_dump(mode="json"),
        )
        if claim.replayed:
            return JSONResponse(
                status_code=claim.response_status or status.HTTP_201_CREATED,
                content=claim.response_body,
            )
        record_id = claim.record_id

    try:
        created = await create_payment(
            owner_id=current_user.id,
            actor_id=current_user.id,
            payload=payload,
        )
    except Exception:
        if record_id is not None:
            await release_idempotency(record_id)
        raise

    if record_id is not None:
        await complete_idempotency(
            record_id,
            response_status=status.HTTP_201_CREATED,
            response_body=created.model_dump(mode="json"),
        )
    return created


@router.get(
    "/payments/{payment_id}",
    response_model=PaymentRead,
    summary="Get payment details with allocation breakdown",
    operation_id="payments_get",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Payment not found"},
    },
)
async def get_payment(
    payment_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> PaymentRead:
    return await get_payment_detail(
        owner_id=current_user.id,
        payment_id=payment_id,
    )


@router.patch(
    "/payments/{payment_id}",
    response_model=PaymentRead,
    summary="Edit a payment and deterministically reallocate tenancy payments",
    operation_id="payments_update",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {
            "model": ErrorEnvelope,
            "description": "Payment or proof document not found",
        },
        409: {"model": ErrorEnvelope, "description": "Payment already cancelled"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def patch_payment(
    payment_id: str,
    payload: PaymentUpdate,
    current_user: CurrentUser = Depends(get_current_user),
) -> PaymentRead:
    return await update_payment(
        owner_id=current_user.id,
        actor_id=current_user.id,
        payment_id=payment_id,
        payload=payload,
    )


@router.post(
    "/payments/{payment_id}/cancel",
    response_model=PaymentRead,
    summary="Cancel a payment and recompute tenancy allocations",
    operation_id="payments_cancel",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Payment not found"},
        409: {"model": ErrorEnvelope, "description": "Payment already cancelled"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def post_cancel_payment(
    payment_id: str,
    payload: CancelRequest,
    current_user: CurrentUser = Depends(get_current_user),
) -> PaymentRead:
    return await cancel_payment(
        owner_id=current_user.id,
        actor_id=current_user.id,
        payment_id=payment_id,
        payload=payload,
    )


@router.post(
    "/internal/jobs/generate-rent",
    response_model=DailyJobRunResponse,
    summary="Internal cron trigger: runs status transitions then rent generation",
    operation_id="internal_jobs_generate_rent",
    responses={
        401: {"model": ErrorEnvelope, "description": "Invalid X-Job-Secret"},
    },
)
async def post_internal_generate_rent(
    as_of: date | None = Query(default=None),
    _: None = Depends(require_internal_job_secret),
) -> DailyJobRunResponse:
    summary = await run_daily_jobs(as_of)
    return DailyJobRunResponse(**summary)


@router.post(
    "/internal/jobs/run-daily",
    response_model=DailyJobRunResponse,
    summary="Internal cron trigger: runs daily status transitions and all daily jobs",
    operation_id="internal_jobs_run_daily",
    responses={
        401: {"model": ErrorEnvelope, "description": "Invalid X-Job-Secret"},
    },
)
async def post_internal_run_daily(
    as_of: date | None = Query(default=None),
    _: None = Depends(require_internal_job_secret),
) -> DailyJobRunResponse:
    summary = await run_daily_jobs(as_of)
    return DailyJobRunResponse(**summary)
