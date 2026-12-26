# pyright: strict
"""Tenants FastAPI router (/tenants)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, status

from app.core.errors import ErrorEnvelope
from app.core.pagination import DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT
from app.modules.auth.deps import CurrentUser, get_current_user
from app.modules.tenants.schemas import (
    OkResponse,
    TenantCreate,
    TenantPage,
    TenantRead,
    TenantUpdate,
)
from app.modules.tenants.service import (
    archive_tenant,
    create_tenant,
    delete_tenant,
    get_tenant_detail,
    list_tenants,
    unarchive_tenant,
    update_tenant,
)

router = APIRouter(prefix="/tenants", tags=["tenants"])


@router.get(
    "",
    response_model=TenantPage,
    summary=(
        "List owner-scoped tenants with masked id_number "
        "(default sort: full_name ascending)"
    ),
    operation_id="tenants_list",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def get_tenants(
    q: str | None = Query(default=None, max_length=200),
    include_archived: bool = Query(default=False),
    limit: int = Query(default=DEFAULT_PAGE_LIMIT, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=1024),
    current_user: CurrentUser = Depends(get_current_user),
) -> TenantPage:
    items, next_cursor = await list_tenants(
        owner_id=current_user.id,
        q=q,
        include_archived=include_archived,
        limit=limit,
        cursor=cursor,
    )
    return TenantPage(items=items, next_cursor=next_cursor)


@router.post(
    "",
    response_model=TenantRead,
    status_code=status.HTTP_201_CREATED,
    summary="Create an offline tenant record",
    operation_id="tenants_create",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def post_tenant(
    payload: TenantCreate,
    current_user: CurrentUser = Depends(get_current_user),
) -> TenantRead:
    return await create_tenant(
        owner_id=current_user.id,
        actor_id=current_user.id,
        payload=payload,
    )


@router.get(
    "/{tenant_id}",
    response_model=TenantRead,
    summary="Get tenant details (decrypts id_number for owner)",
    operation_id="tenants_get",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenant not found"},
    },
)
async def get_tenant(
    tenant_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> TenantRead:
    return await get_tenant_detail(
        owner_id=current_user.id,
        tenant_id=tenant_id,
    )


@router.patch(
    "/{tenant_id}",
    response_model=TenantRead,
    summary="Update a tenant",
    operation_id="tenants_update",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenant not found"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def patch_tenant(
    tenant_id: str,
    payload: TenantUpdate,
    current_user: CurrentUser = Depends(get_current_user),
) -> TenantRead:
    return await update_tenant(
        owner_id=current_user.id,
        actor_id=current_user.id,
        tenant_id=tenant_id,
        payload=payload,
    )


@router.post(
    "/{tenant_id}/archive",
    response_model=TenantRead,
    summary="Archive a tenant",
    operation_id="tenants_archive",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenant not found"},
    },
)
async def post_archive_tenant(
    tenant_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> TenantRead:
    return await archive_tenant(
        owner_id=current_user.id,
        actor_id=current_user.id,
        tenant_id=tenant_id,
    )


@router.post(
    "/{tenant_id}/unarchive",
    response_model=TenantRead,
    summary="Unarchive a tenant",
    operation_id="tenants_unarchive",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenant not found"},
    },
)
async def post_unarchive_tenant(
    tenant_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> TenantRead:
    return await unarchive_tenant(
        owner_id=current_user.id,
        actor_id=current_user.id,
        tenant_id=tenant_id,
    )


@router.delete(
    "/{tenant_id}",
    response_model=OkResponse,
    summary="Delete an unused tenant (never referenced by a tenancy)",
    operation_id="tenants_delete",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenant not found"},
        409: {"model": ErrorEnvelope, "description": "Tenant has tenancy history"},
    },
)
async def remove_tenant(
    tenant_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> OkResponse:
    await delete_tenant(
        owner_id=current_user.id,
        actor_id=current_user.id,
        tenant_id=tenant_id,
    )
    return OkResponse(ok=True)
