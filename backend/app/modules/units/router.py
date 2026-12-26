# pyright: strict
"""Units FastAPI router (/properties/{property_id}/units and /units)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, status

from app.core.errors import ErrorEnvelope
from app.core.pagination import DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT
from app.modules.auth.deps import CurrentUser, get_current_user
from app.modules.properties.schemas import OkResponse
from app.modules.units.schemas import (
    OccupancyStatus,
    UnitBulkCreate,
    UnitBulkCreateResponse,
    UnitCreate,
    UnitPage,
    UnitRead,
    UnitUpdate,
)
from app.modules.units.service import (
    archive_unit,
    bulk_create_units,
    create_unit,
    delete_unit,
    get_unit_detail,
    list_property_units,
    list_units,
    unarchive_unit,
    update_unit,
)

router = APIRouter(tags=["units"])


@router.get(
    "/properties/{property_id}/units",
    response_model=UnitPage,
    summary="List units of a property (default sort: name ascending)",
    operation_id="units_list_for_property",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Property not found"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def get_property_units(
    property_id: str,
    occupancy: OccupancyStatus | None = Query(default=None),
    q: str | None = Query(default=None, max_length=200),
    include_archived: bool = Query(default=False),
    limit: int = Query(default=DEFAULT_PAGE_LIMIT, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=1024),
    current_user: CurrentUser = Depends(get_current_user),
) -> UnitPage:
    items, next_cursor = await list_property_units(
        owner_id=current_user.id,
        property_id=property_id,
        occupancy=occupancy,
        q=q,
        include_archived=include_archived,
        limit=limit,
        cursor=cursor,
    )
    return UnitPage(items=items, next_cursor=next_cursor)


@router.post(
    "/properties/{property_id}/units",
    response_model=UnitRead,
    status_code=status.HTTP_201_CREATED,
    summary="Create a unit under a property",
    operation_id="units_create",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Property not found"},
        409: {
            "model": ErrorEnvelope,
            "description": "Unit name taken or property archived",
        },
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def post_property_unit(
    property_id: str,
    payload: UnitCreate,
    current_user: CurrentUser = Depends(get_current_user),
) -> UnitRead:
    return await create_unit(
        owner_id=current_user.id,
        actor_id=current_user.id,
        property_id=property_id,
        payload=payload,
    )


@router.post(
    "/properties/{property_id}/units/bulk",
    response_model=UnitBulkCreateResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Bulk create units with shared attributes under a property",
    operation_id="units_bulk_create",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Property not found"},
        409: {
            "model": ErrorEnvelope,
            "description": "One or more unit names taken or property archived",
        },
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def post_property_units_bulk(
    property_id: str,
    payload: UnitBulkCreate,
    current_user: CurrentUser = Depends(get_current_user),
) -> UnitBulkCreateResponse:
    items = await bulk_create_units(
        owner_id=current_user.id,
        actor_id=current_user.id,
        property_id=property_id,
        payload=payload,
    )
    return UnitBulkCreateResponse(items=items)


@router.get(
    "/units",
    response_model=UnitPage,
    summary="List owner-scoped units across properties (default sort: name ascending)",
    operation_id="units_list",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def get_units(
    property_id: str | None = Query(default=None, max_length=64),
    occupancy: OccupancyStatus | None = Query(default=None),
    q: str | None = Query(default=None, max_length=200),
    include_archived: bool = Query(default=False),
    limit: int = Query(default=DEFAULT_PAGE_LIMIT, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=1024),
    current_user: CurrentUser = Depends(get_current_user),
) -> UnitPage:
    items, next_cursor = await list_units(
        owner_id=current_user.id,
        property_id=property_id,
        occupancy=occupancy,
        q=q,
        include_archived=include_archived,
        limit=limit,
        cursor=cursor,
    )
    return UnitPage(items=items, next_cursor=next_cursor)


@router.get(
    "/units/{unit_id}",
    response_model=UnitRead,
    summary="Get unit details",
    operation_id="units_get",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Unit not found"},
    },
)
async def get_unit(
    unit_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> UnitRead:
    return await get_unit_detail(
        owner_id=current_user.id,
        unit_id=unit_id,
    )


@router.patch(
    "/units/{unit_id}",
    response_model=UnitRead,
    summary="Update a unit",
    operation_id="units_update",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Unit not found"},
        409: {"model": ErrorEnvelope, "description": "Unit name already taken"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def patch_unit(
    unit_id: str,
    payload: UnitUpdate,
    current_user: CurrentUser = Depends(get_current_user),
) -> UnitRead:
    return await update_unit(
        owner_id=current_user.id,
        actor_id=current_user.id,
        unit_id=unit_id,
        payload=payload,
    )


@router.post(
    "/units/{unit_id}/archive",
    response_model=UnitRead,
    summary="Archive a unit (blocked if unit has an active tenancy)",
    operation_id="units_archive",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Unit not found"},
        409: {"model": ErrorEnvelope, "description": "Unit has active tenancy"},
    },
)
async def post_archive_unit(
    unit_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> UnitRead:
    return await archive_unit(
        owner_id=current_user.id,
        actor_id=current_user.id,
        unit_id=unit_id,
    )


@router.post(
    "/units/{unit_id}/unarchive",
    response_model=UnitRead,
    summary="Unarchive a unit",
    operation_id="units_unarchive",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Unit not found"},
        409: {"model": ErrorEnvelope, "description": "Unit name already taken"},
    },
)
async def post_unarchive_unit(
    unit_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> UnitRead:
    return await unarchive_unit(
        owner_id=current_user.id,
        actor_id=current_user.id,
        unit_id=unit_id,
    )


@router.delete(
    "/units/{unit_id}",
    response_model=OkResponse,
    summary="Delete an unused unit (never referenced by a tenancy)",
    operation_id="units_delete",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Unit not found"},
        409: {"model": ErrorEnvelope, "description": "Unit has tenancy history"},
    },
)
async def remove_unit(
    unit_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> OkResponse:
    await delete_unit(
        owner_id=current_user.id,
        actor_id=current_user.id,
        unit_id=unit_id,
    )
    return OkResponse(ok=True)
