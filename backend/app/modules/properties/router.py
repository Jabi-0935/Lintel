# pyright: strict
"""Properties FastAPI router (/properties)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, status

from app.core.errors import ErrorEnvelope
from app.core.pagination import DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT
from app.modules.auth.deps import CurrentUser, get_current_user
from app.modules.properties.schemas import (
    OkResponse,
    PropertyCreate,
    PropertyPage,
    PropertyRead,
    PropertyUpdate,
)
from app.modules.properties.service import (
    archive_property,
    create_property,
    delete_property,
    get_property_detail,
    list_properties,
    to_property_read,
    unarchive_property,
    update_property,
)

router = APIRouter(prefix="/properties", tags=["properties"])


@router.get(
    "",
    response_model=PropertyPage,
    summary="List owner-scoped properties (default sort: name ascending)",
    operation_id="properties_list",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def get_properties(
    q: str | None = Query(default=None, max_length=200),
    include_archived: bool = Query(default=False),
    limit: int = Query(default=DEFAULT_PAGE_LIMIT, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=1024),
    current_user: CurrentUser = Depends(get_current_user),
) -> PropertyPage:
    page, counts = await list_properties(
        owner_id=current_user.id,
        q=q,
        include_archived=include_archived,
        limit=limit,
        cursor=cursor,
    )
    items: list[PropertyRead] = []
    for doc in page.items:
        assert doc.id is not None
        unit_count, occupied_count = counts.get(doc.id, (0, 0))
        items.append(
            to_property_read(doc, unit_count=unit_count, occupied_count=occupied_count)
        )
    return PropertyPage(items=items, next_cursor=page.next_cursor)


@router.post(
    "",
    response_model=PropertyRead,
    status_code=status.HTTP_201_CREATED,
    summary="Create a property",
    operation_id="properties_create",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        409: {"model": ErrorEnvelope, "description": "Property name already taken"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def post_property(
    payload: PropertyCreate,
    current_user: CurrentUser = Depends(get_current_user),
) -> PropertyRead:
    return await create_property(
        owner_id=current_user.id,
        actor_id=current_user.id,
        payload=payload,
    )


@router.get(
    "/{property_id}",
    response_model=PropertyRead,
    summary="Get property details",
    operation_id="properties_get",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Property not found"},
    },
)
async def get_property(
    property_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> PropertyRead:
    return await get_property_detail(
        owner_id=current_user.id,
        property_id=property_id,
    )


@router.patch(
    "/{property_id}",
    response_model=PropertyRead,
    summary="Update a property",
    operation_id="properties_update",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Property not found"},
        409: {"model": ErrorEnvelope, "description": "Property name already taken"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def patch_property(
    property_id: str,
    payload: PropertyUpdate,
    current_user: CurrentUser = Depends(get_current_user),
) -> PropertyRead:
    return await update_property(
        owner_id=current_user.id,
        actor_id=current_user.id,
        property_id=property_id,
        payload=payload,
    )


@router.post(
    "/{property_id}/archive",
    response_model=PropertyRead,
    summary=(
        "Archive a property (hides units; blocked if any unit has an active tenancy)"
    ),
    operation_id="properties_archive",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Property not found"},
        409: {
            "model": ErrorEnvelope,
            "description": "Property has a unit with an active tenancy",
        },
    },
)
async def post_archive_property(
    property_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> PropertyRead:
    return await archive_property(
        owner_id=current_user.id,
        actor_id=current_user.id,
        property_id=property_id,
    )


@router.post(
    "/{property_id}/unarchive",
    response_model=PropertyRead,
    summary="Unarchive a property",
    operation_id="properties_unarchive",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Property not found"},
        409: {"model": ErrorEnvelope, "description": "Property name already taken"},
    },
)
async def post_unarchive_property(
    property_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> PropertyRead:
    return await unarchive_property(
        owner_id=current_user.id,
        actor_id=current_user.id,
        property_id=property_id,
    )


@router.delete(
    "/{property_id}",
    response_model=OkResponse,
    summary="Delete an unused property (zero units ever)",
    operation_id="properties_delete",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Property not found"},
        409: {"model": ErrorEnvelope, "description": "Property has units"},
    },
)
async def remove_property(
    property_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> OkResponse:
    await delete_property(
        owner_id=current_user.id,
        actor_id=current_user.id,
        property_id=property_id,
    )
    return OkResponse(ok=True)
