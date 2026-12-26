# pyright: strict
"""Utility Bills FastAPI router (/bills)."""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends, Query, status

from app.core.errors import ErrorEnvelope
from app.core.pagination import DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT
from app.modules.auth.deps import CurrentUser, get_current_user
from app.modules.bills.schemas import (
    BillCancelRequest,
    BillCreate,
    BillPage,
    BillPreviewSplitRequest,
    BillPreviewSplitResponse,
    BillRead,
    BillUpdate,
)
from app.modules.bills.service import (
    cancel_bill,
    create_bill,
    get_bill_detail,
    list_bills,
    preview_bill_split,
    update_bill,
)
from app.modules.properties.schemas import UtilityType

router = APIRouter(prefix="/bills", tags=["bills"])


@router.post(
    "/preview-split",
    response_model=BillPreviewSplitResponse,
    summary="Preview property-scope utility bill split without saving",
    operation_id="bills_preview_split",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Property not found"},
        422: {
            "model": ErrorEnvelope,
            "description": (
                "bill_period_invalid, bill_split_invalid, or validation_error"
            ),
        },
    },
)
async def post_preview_split(
    payload: BillPreviewSplitRequest,
    current_user: CurrentUser = Depends(get_current_user),
) -> BillPreviewSplitResponse:
    return await preview_bill_split(
        owner_id=current_user.id,
        payload=payload,
    )


@router.get(
    "",
    response_model=BillPage,
    summary="List owner-scoped utility bills (default sort: period_start descending)",
    operation_id="bills_list",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def get_bills(
    property_id: str | None = Query(default=None, max_length=64),
    unit_id: str | None = Query(default=None, max_length=64),
    tenancy_id: str | None = Query(default=None, max_length=64),
    bill_type: UtilityType | None = Query(default=None, alias="type"),
    period: str | None = Query(
        default=None, max_length=16, description="Month filter YYYY-MM"
    ),
    include_cancelled: bool = Query(default=True),
    limit: int = Query(default=DEFAULT_PAGE_LIMIT, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=1024),
    current_user: CurrentUser = Depends(get_current_user),
) -> BillPage:
    items, next_cursor = await list_bills(
        owner_id=current_user.id,
        property_id=property_id,
        unit_id=unit_id,
        tenancy_id=tenancy_id,
        bill_type=bill_type,
        period=period,
        include_cancelled=include_cancelled,
        limit=limit,
        cursor=cursor,
    )
    return BillPage(items=items, next_cursor=next_cursor)


@router.post(
    "",
    response_model=BillRead,
    status_code=status.HTTP_201_CREATED,
    summary="Create a unit- or property-scope utility bill and generate linked charges",
    operation_id="bills_create",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {
            "model": ErrorEnvelope,
            "description": "Property, unit, or bill document not found",
        },
        422: {
            "model": ErrorEnvelope,
            "description": (
                "bill_period_invalid, bill_split_invalid, or validation_error"
            ),
        },
    },
)
async def post_bill(
    payload: BillCreate,
    current_user: CurrentUser = Depends(get_current_user),
) -> BillRead:
    return await create_bill(
        owner_id=current_user.id,
        actor_id=current_user.id,
        payload=payload,
    )


@router.get(
    "/{bill_id}",
    response_model=BillRead,
    summary="Get utility bill details with per-unit shares and charge status summaries",
    operation_id="bills_get",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Bill not found"},
    },
)
async def get_bill(
    bill_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> BillRead:
    return await get_bill_detail(
        owner_id=current_user.id,
        bill_id=bill_id,
    )


@router.patch(
    "/{bill_id}",
    response_model=BillRead,
    summary="Edit a utility bill, transactionally replace linked charges, and audit",
    operation_id="bills_update",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {
            "model": ErrorEnvelope,
            "description": "Bill or bill document not found",
        },
        409: {"model": ErrorEnvelope, "description": "Bill already cancelled"},
        422: {
            "model": ErrorEnvelope,
            "description": (
                "bill_period_invalid, bill_split_invalid, or validation_error"
            ),
        },
    },
)
async def patch_bill(
    bill_id: str,
    payload: BillUpdate,
    current_user: CurrentUser = Depends(get_current_user),
) -> BillRead:
    return await update_bill(
        owner_id=current_user.id,
        actor_id=current_user.id,
        bill_id=bill_id,
        payload=payload,
    )


@router.post(
    "/{bill_id}/cancel",
    response_model=BillRead,
    summary="Cancel a utility bill and cancel its linked charges",
    operation_id="bills_cancel",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Bill not found"},
        409: {"model": ErrorEnvelope, "description": "Bill already cancelled"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def post_cancel_bill(
    bill_id: str,
    payload: BillCancelRequest | None = Body(default=None),
    current_user: CurrentUser = Depends(get_current_user),
) -> BillRead:
    return await cancel_bill(
        owner_id=current_user.id,
        actor_id=current_user.id,
        bill_id=bill_id,
        payload=payload,
    )
