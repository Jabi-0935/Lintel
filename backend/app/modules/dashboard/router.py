# pyright: strict
"""Owner dashboard FastAPI router (read-only endpoints under /dashboard/*)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from app.core.errors import ErrorEnvelope
from app.core.pagination import DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT
from app.modules.auth.deps import CurrentUser, get_current_user
from app.modules.dashboard.schemas import (
    DashboardSummaryRead,
    OverduePage,
    OverdueSort,
    RecentPaymentsResponse,
    UpcomingDuesResponse,
    VacantUnitsResponse,
    WhoOwesPage,
    WhoOwesSort,
)
from app.modules.dashboard.service import (
    get_dashboard_summary,
    get_recent_payments,
    get_upcoming_dues,
    get_vacant_units,
    list_overdue_tenancies,
    list_who_owes,
)

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


@router.get(
    "/summary",
    response_model=DashboardSummaryRead,
    summary="Get owner dashboard summary metrics and occupancy breakdown",
    operation_id="dashboard_summary",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Property not found"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def get_summary(
    property_id: str | None = Query(default=None, max_length=64),
    month: str | None = Query(
        default=None,
        max_length=16,
        description="Month in YYYY-MM (default current Asia/Kolkata month)",
    ),
    current_user: CurrentUser = Depends(get_current_user),
) -> DashboardSummaryRead:
    return await get_dashboard_summary(
        owner_id=current_user.id,
        property_id=property_id,
        month=month,
    )


@router.get(
    "/overdue",
    response_model=OverduePage,
    summary="List overdue tenancies with days overdue and contact labels",
    operation_id="dashboard_overdue",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Property not found"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def get_overdue(
    property_id: str | None = Query(default=None, max_length=64),
    sort: OverdueSort = Query(default=OverdueSort.OVERDUE_DESC),
    limit: int = Query(default=DEFAULT_PAGE_LIMIT, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=1024),
    current_user: CurrentUser = Depends(get_current_user),
) -> OverduePage:
    items, next_cursor = await list_overdue_tenancies(
        owner_id=current_user.id,
        property_id=property_id,
        sort=sort,
        limit=limit,
        cursor=cursor,
    )
    return OverduePage(items=items, next_cursor=next_cursor)


@router.get(
    "/who-owes",
    response_model=WhoOwesPage,
    summary="List tenancies with outstanding balance > 0",
    operation_id="dashboard_who_owes",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Property not found"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def get_who_owes(
    property_id: str | None = Query(default=None, max_length=64),
    sort: WhoOwesSort = Query(default=WhoOwesSort.OUTSTANDING_DESC),
    limit: int = Query(default=DEFAULT_PAGE_LIMIT, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=1024),
    current_user: CurrentUser = Depends(get_current_user),
) -> WhoOwesPage:
    items, next_cursor = await list_who_owes(
        owner_id=current_user.id,
        property_id=property_id,
        sort=sort,
        limit=limit,
        cursor=cursor,
    )
    return WhoOwesPage(items=items, next_cursor=next_cursor)


@router.get(
    "/recent-payments",
    response_model=RecentPaymentsResponse,
    summary="List newest confirmed payments with unit/property/tenant labels",
    operation_id="dashboard_recent_payments",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Property not found"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def get_recent_payments_route(
    property_id: str | None = Query(default=None, max_length=64),
    limit: int = Query(default=10, ge=1, le=50),
    current_user: CurrentUser = Depends(get_current_user),
) -> RecentPaymentsResponse:
    return await get_recent_payments(
        owner_id=current_user.id,
        property_id=property_id,
        limit=limit,
    )


@router.get(
    "/upcoming-dues",
    response_model=UpcomingDuesResponse,
    summary="List open charges due within the next N days (default 7)",
    operation_id="dashboard_upcoming_dues",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Property not found"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def get_upcoming_dues_route(
    property_id: str | None = Query(default=None, max_length=64),
    days: int = Query(default=7, ge=1, le=90),
    current_user: CurrentUser = Depends(get_current_user),
) -> UpcomingDuesResponse:
    return await get_upcoming_dues(
        owner_id=current_user.id,
        property_id=property_id,
        days=days,
    )


@router.get(
    "/vacant-units",
    response_model=VacantUnitsResponse,
    summary="List vacant non-archived units with listed rent and vacant-since date",
    operation_id="dashboard_vacant_units",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Property not found"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def get_vacant_units_route(
    property_id: str | None = Query(default=None, max_length=64),
    current_user: CurrentUser = Depends(get_current_user),
) -> VacantUnitsResponse:
    return await get_vacant_units(
        owner_id=current_user.id,
        property_id=property_id,
    )
