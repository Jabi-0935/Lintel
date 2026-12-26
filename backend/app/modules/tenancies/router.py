# pyright: strict
"""Tenancies FastAPI router (/tenancies and history endpoints)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, status

from app.core.errors import ErrorEnvelope
from app.core.pagination import DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT
from app.modules.auth.deps import CurrentUser, get_current_user
from app.modules.tenancies.models import TenancyStatus
from app.modules.tenancies.schemas import (
    RentRevisionCreate,
    TenancyCreate,
    TenancyEndRequest,
    TenancyPage,
    TenancyPreviewRequest,
    TenancyPreviewResponse,
    TenancyRead,
    TenancyUpdate,
)
from app.modules.tenancies.service import (
    add_rent_revision,
    create_tenancy,
    delete_rent_revision,
    end_tenancy,
    get_tenancy_detail,
    list_tenancies,
    list_tenant_tenancies,
    list_unit_tenancies,
    preview_tenancy_periods,
    update_tenancy,
)

router = APIRouter(tags=["tenancies"])


@router.post(
    "/tenancies/preview",
    response_model=TenancyPreviewResponse,
    summary=(
        "Preview first billing period, prorated/full first charge, and next 3 periods"
    ),
    operation_id="tenancies_preview",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def post_tenancies_preview(
    payload: TenancyPreviewRequest,
    _current_user: CurrentUser = Depends(get_current_user),
) -> TenancyPreviewResponse:
    return preview_tenancy_periods(payload)


@router.get(
    "/tenancies",
    response_model=TenancyPage,
    summary="List owner-scoped tenancies (default sort: start_date descending)",
    operation_id="tenancies_list",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def get_tenancies(
    status_filter: TenancyStatus | None = Query(default=None, alias="status"),
    unit_id: str | None = Query(default=None, max_length=64),
    tenant_id: str | None = Query(default=None, max_length=64),
    include_archived: bool = Query(default=False),
    limit: int = Query(default=DEFAULT_PAGE_LIMIT, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=1024),
    current_user: CurrentUser = Depends(get_current_user),
) -> TenancyPage:
    items, next_cursor = await list_tenancies(
        owner_id=current_user.id,
        status_filter=status_filter,
        unit_id=unit_id,
        tenant_id=tenant_id,
        include_archived=include_archived,
        limit=limit,
        cursor=cursor,
    )
    return TenancyPage(items=items, next_cursor=next_cursor)


@router.post(
    "/tenancies",
    response_model=TenancyRead,
    status_code=status.HTTP_201_CREATED,
    summary="Create a tenancy",
    operation_id="tenancies_create",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Unit or tenant not found"},
        409: {
            "model": ErrorEnvelope,
            "description": (
                "Unit has active tenancy, dates overlap, or entity archived/maintenance"
            ),
        },
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def post_tenancy(
    payload: TenancyCreate,
    current_user: CurrentUser = Depends(get_current_user),
) -> TenancyRead:
    return await create_tenancy(
        owner_id=current_user.id,
        actor_id=current_user.id,
        payload=payload,
    )


@router.get(
    "/tenancies/{tenancy_id}",
    response_model=TenancyRead,
    summary="Get tenancy details with resolved current rent and next revision",
    operation_id="tenancies_get",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenancy not found"},
    },
)
async def get_tenancy(
    tenancy_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> TenancyRead:
    return await get_tenancy_detail(
        owner_id=current_user.id,
        tenancy_id=tenancy_id,
    )


@router.patch(
    "/tenancies/{tenancy_id}",
    response_model=TenancyRead,
    summary="Update tenancy terms (billing_day editable only before first charge)",
    operation_id="tenancies_update",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenancy not found"},
        409: {"model": ErrorEnvelope, "description": "billing_day_locked"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def patch_tenancy(
    tenancy_id: str,
    payload: TenancyUpdate,
    current_user: CurrentUser = Depends(get_current_user),
) -> TenancyRead:
    return await update_tenancy(
        owner_id=current_user.id,
        actor_id=current_user.id,
        tenancy_id=tenancy_id,
        payload=payload,
    )


@router.post(
    "/tenancies/{tenancy_id}/rent-revisions",
    response_model=TenancyRead,
    summary="Add a strictly increasing dated rent revision",
    operation_id="tenancies_add_rent_revision",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenancy not found"},
        409: {"model": ErrorEnvelope, "description": "rent_revision_invalid"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def post_rent_revision(
    tenancy_id: str,
    payload: RentRevisionCreate,
    current_user: CurrentUser = Depends(get_current_user),
) -> TenancyRead:
    return await add_rent_revision(
        owner_id=current_user.id,
        actor_id=current_user.id,
        tenancy_id=tenancy_id,
        payload=payload,
    )


@router.delete(
    "/tenancies/{tenancy_id}/rent-revisions/{index}",
    response_model=TenancyRead,
    summary="Delete a future-dated, unused rent revision",
    operation_id="tenancies_delete_rent_revision",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenancy or revision not found"},
        409: {"model": ErrorEnvelope, "description": "rent_revision_invalid"},
        422: {"model": ErrorEnvelope, "description": "rent_revision_invalid"},
    },
)
async def remove_rent_revision(
    tenancy_id: str,
    index: int,
    current_user: CurrentUser = Depends(get_current_user),
) -> TenancyRead:
    return await delete_rent_revision(
        owner_id=current_user.id,
        actor_id=current_user.id,
        tenancy_id=tenancy_id,
        index=index,
    )


@router.post(
    "/tenancies/{tenancy_id}/end",
    response_model=TenancyRead,
    summary="End a tenancy immediately or schedule move-out up to 30 days ahead",
    operation_id="tenancies_end",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenancy not found"},
        409: {
            "model": ErrorEnvelope,
            "description": "Tenancy already ended, overlap, or settlement required",
        },
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def post_end_tenancy(
    tenancy_id: str,
    payload: TenancyEndRequest,
    current_user: CurrentUser = Depends(get_current_user),
) -> TenancyRead:
    return await end_tenancy(
        owner_id=current_user.id,
        actor_id=current_user.id,
        tenancy_id=tenancy_id,
        payload=payload,
    )


@router.get(
    "/units/{unit_id}/tenancies",
    response_model=TenancyPage,
    summary="List tenancy history for a unit (newest first)",
    operation_id="units_tenancies_list",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Unit not found"},
    },
)
async def get_unit_tenancies(
    unit_id: str,
    limit: int = Query(default=DEFAULT_PAGE_LIMIT, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=1024),
    current_user: CurrentUser = Depends(get_current_user),
) -> TenancyPage:
    items, next_cursor = await list_unit_tenancies(
        owner_id=current_user.id,
        unit_id=unit_id,
        limit=limit,
        cursor=cursor,
    )
    return TenancyPage(items=items, next_cursor=next_cursor)


@router.get(
    "/tenants/{tenant_id}/tenancies",
    response_model=TenancyPage,
    summary="List tenancy history for a tenant (newest first)",
    operation_id="tenants_tenancies_list",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenant not found"},
    },
)
async def get_tenant_tenancies(
    tenant_id: str,
    limit: int = Query(default=DEFAULT_PAGE_LIMIT, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=1024),
    current_user: CurrentUser = Depends(get_current_user),
) -> TenancyPage:
    items, next_cursor = await list_tenant_tenancies(
        owner_id=current_user.id,
        tenant_id=tenant_id,
        limit=limit,
        cursor=cursor,
    )
    return TenancyPage(items=items, next_cursor=next_cursor)
