# pyright: strict
"""Deposits and move-out settlement FastAPI router."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, Header, Query, Response, status
from fastapi.responses import JSONResponse

from app.core.errors import DomainError, ErrorCode, ErrorEnvelope
from app.core.idempotency import (
    claim_idempotency,
    complete_idempotency,
    release_idempotency,
)
from app.domain.rent import LastPeriodMode
from app.modules.auth.deps import CurrentUser, get_current_user
from app.modules.deposits.schemas import (
    DepositStateRead,
    DepositUpsert,
    SettlementCommitRequest,
    SettlementPreviewRead,
    SettlementPreviewRequest,
    SettlementSummaryRead,
)
from app.modules.deposits.service import (
    commit_settlement,
    get_settlement_summary,
    preview_settlement,
    upsert_deposit,
)
from app.modules.tenancies.schemas import SettlementDeductionRead

router = APIRouter(tags=["deposits"])


@router.put(
    "/tenancies/{tenancy_id}/deposit",
    response_model=DepositStateRead,
    summary="Set expected security deposit or record deposit receipt on a tenancy",
    operation_id="tenancies_set_deposit",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenancy not found"},
        409: {
            "model": ErrorEnvelope,
            "description": "deposit_already_settled or archived tenancy",
        },
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def put_tenancy_deposit(
    tenancy_id: str,
    payload: DepositUpsert,
    current_user: CurrentUser = Depends(get_current_user),
) -> DepositStateRead:
    return await upsert_deposit(
        owner_id=current_user.id,
        actor_id=current_user.id,
        tenancy_id=tenancy_id,
        payload=payload,
    )


@router.get(
    "/tenancies/{tenancy_id}/settlement/preview",
    response_model=SettlementPreviewRead,
    summary="Preview move-out settlement calculations via query parameters",
    operation_id="tenancies_preview_settlement",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenancy not found"},
        409: {"model": ErrorEnvelope, "description": "deposit_already_settled"},
        422: {
            "model": ErrorEnvelope,
            "description": "settlement_invalid or validation_error",
        },
    },
)
async def get_settlement_preview(
    tenancy_id: str,
    end_date: date | None = Query(default=None),
    last_period_mode: LastPeriodMode = Query(default=LastPeriodMode.PRORATED),
    deductions_paise: int = Query(default=0, ge=0, le=9_000_000_000_000_000_000),
    apply_dues_from_deposit: bool = Query(default=True),
    current_user: CurrentUser = Depends(get_current_user),
) -> SettlementPreviewRead:
    deductions = (
        [
            SettlementDeductionRead(
                reason="Estimated deductions",
                amount_paise=deductions_paise,
            )
        ]
        if deductions_paise > 0
        else []
    )
    return await preview_settlement(
        owner_id=current_user.id,
        tenancy_id=tenancy_id,
        end_date=end_date,
        last_period_mode=last_period_mode,
        deductions=deductions,
        apply_dues_from_deposit=apply_dues_from_deposit,
    )


@router.post(
    "/tenancies/{tenancy_id}/settlement/preview",
    response_model=SettlementPreviewRead,
    summary="Preview move-out settlement calculations with itemized deductions",
    operation_id="tenancies_preview_settlement_post",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenancy not found"},
        409: {"model": ErrorEnvelope, "description": "deposit_already_settled"},
        422: {
            "model": ErrorEnvelope,
            "description": "settlement_invalid or validation_error",
        },
    },
)
async def post_settlement_preview(
    tenancy_id: str,
    payload: SettlementPreviewRequest,
    current_user: CurrentUser = Depends(get_current_user),
) -> SettlementPreviewRead:
    deductions = [
        SettlementDeductionRead(reason=d.reason, amount_paise=d.amount_paise)
        for d in payload.deductions
    ]
    return await preview_settlement(
        owner_id=current_user.id,
        tenancy_id=tenancy_id,
        end_date=payload.end_date,
        last_period_mode=payload.last_period_mode,
        deductions=deductions,
        apply_dues_from_deposit=payload.apply_dues_from_deposit,
    )


@router.post(
    "/tenancies/{tenancy_id}/settlement",
    response_model=SettlementSummaryRead,
    summary=("Commit move-out settlement atomically (supports Idempotency-Key header)"),
    operation_id="tenancies_commit_settlement",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenancy not found"},
        409: {
            "model": ErrorEnvelope,
            "description": (
                "deposit_already_settled, overlap, or idempotency conflict"
            ),
        },
        422: {
            "model": ErrorEnvelope,
            "description": "settlement_invalid or validation_error",
        },
    },
)
async def post_settlement_commit(
    tenancy_id: str,
    payload: SettlementCommitRequest,
    idempotency_key: str | None = Header(
        default=None, alias="Idempotency-Key", max_length=256
    ),
    current_user: CurrentUser = Depends(get_current_user),
) -> SettlementSummaryRead | Response:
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
            endpoint=f"POST:/api/v1/tenancies/{tenancy_id}/settlement",
            key=cleaned_key,
            payload=payload.model_dump(mode="json"),
        )
        if claim.replayed:
            return JSONResponse(
                status_code=claim.response_status or status.HTTP_200_OK,
                content=claim.response_body,
            )
        record_id = claim.record_id

    try:
        summary = await commit_settlement(
            owner_id=current_user.id,
            actor_id=current_user.id,
            tenancy_id=tenancy_id,
            payload=payload,
        )
    except Exception:
        if record_id is not None:
            await release_idempotency(record_id)
        raise

    if record_id is not None:
        await complete_idempotency(
            record_id,
            response_status=status.HTTP_200_OK,
            response_body=summary.model_dump(mode="json"),
        )
    return summary


@router.get(
    "/tenancies/{tenancy_id}/settlement",
    response_model=SettlementSummaryRead,
    summary="Get shareable move-out settlement summary for a settled tenancy",
    operation_id="tenancies_get_settlement",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenancy or settlement not found"},
    },
)
async def get_tenancy_settlement(
    tenancy_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> SettlementSummaryRead:
    return await get_settlement_summary(
        owner_id=current_user.id,
        tenancy_id=tenancy_id,
    )
