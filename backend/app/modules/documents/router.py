# pyright: strict
"""Documents FastAPI router (/documents and /tenants/{id}/document-checklist)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, status

from app.core.errors import ErrorEnvelope
from app.core.pagination import DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT
from app.modules.auth.deps import CurrentUser, get_current_user
from app.modules.documents.models import DocCategory, DocRefKind
from app.modules.documents.schemas import (
    ConfirmDocumentRequest,
    DocumentPage,
    DocumentRead,
    DownloadUrlResponse,
    TenantDocumentChecklistResponse,
    UploadUrlRequest,
    UploadUrlResponse,
)
from app.modules.documents.service import (
    archive_document,
    confirm_document,
    create_upload_url,
    get_download_url,
    get_tenant_document_checklist,
    list_documents,
    to_document_read,
)

router = APIRouter(tags=["documents"])


@router.post(
    "/documents/upload-url",
    response_model=UploadUrlResponse,
    summary="Issue a short-lived presigned PUT URL for private document upload",
    operation_id="documents_create_upload_url",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Referenced entity not found"},
        422: {
            "model": ErrorEnvelope,
            "description": "Invalid file type, file too large, or validation error",
        },
    },
)
async def post_upload_url(
    payload: UploadUrlRequest,
    current_user: CurrentUser = Depends(get_current_user),
) -> UploadUrlResponse:
    return await create_upload_url(owner_id=current_user.id, payload=payload)


@router.post(
    "/documents",
    response_model=DocumentRead,
    status_code=status.HTTP_201_CREATED,
    summary="Confirm an uploaded object in S3 storage and persist document metadata",
    operation_id="documents_confirm",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {
            "model": ErrorEnvelope,
            "description": "Upload or referenced entity not found",
        },
        409: {"model": ErrorEnvelope, "description": "Document already confirmed"},
        422: {
            "model": ErrorEnvelope,
            "description": "Validation error or file constraints violated",
        },
    },
)
async def post_confirm_document(
    payload: ConfirmDocumentRequest,
    current_user: CurrentUser = Depends(get_current_user),
) -> DocumentRead:
    return await confirm_document(
        owner_id=current_user.id,
        actor_id=current_user.id,
        payload=payload,
    )


@router.get(
    "/documents",
    response_model=DocumentPage,
    summary="List owner-scoped documents (never exposes storage_key)",
    operation_id="documents_list",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        422: {"model": ErrorEnvelope, "description": "Validation error"},
    },
)
async def get_documents(
    ref_kind: DocRefKind | None = Query(default=None),
    ref_id: str | None = Query(default=None, max_length=64),
    category: DocCategory | None = Query(default=None),
    include_archived: bool = Query(default=False),
    limit: int = Query(default=DEFAULT_PAGE_LIMIT, ge=1, le=MAX_PAGE_LIMIT),
    cursor: str | None = Query(default=None, max_length=1024),
    current_user: CurrentUser = Depends(get_current_user),
) -> DocumentPage:
    page = await list_documents(
        owner_id=current_user.id,
        ref_kind=ref_kind,
        ref_id=ref_id,
        category=category,
        include_archived=include_archived,
        limit=limit,
        cursor=cursor,
    )
    return DocumentPage(
        items=[to_document_read(doc) for doc in page.items],
        next_cursor=page.next_cursor,
    )


@router.get(
    "/documents/{document_id}/download-url",
    response_model=DownloadUrlResponse,
    summary="Get a 5-minute presigned GET URL for a document",
    operation_id="documents_get_download_url",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Document not found"},
    },
)
async def get_document_download_url(
    document_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> DownloadUrlResponse:
    return await get_download_url(
        owner_id=current_user.id,
        document_id=document_id,
    )


@router.post(
    "/documents/{document_id}/archive",
    response_model=DocumentRead,
    summary="Soft-archive a document (object retained for 30 days before purge)",
    operation_id="documents_archive",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Document not found"},
    },
)
async def post_archive_document(
    document_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> DocumentRead:
    return await archive_document(
        owner_id=current_user.id,
        actor_id=current_user.id,
        document_id=document_id,
    )


@router.get(
    "/tenants/{tenant_id}/document-checklist",
    response_model=TenantDocumentChecklistResponse,
    summary="Get KYC document checklist for a tenant",
    operation_id="documents_tenant_checklist",
    responses={
        401: {"model": ErrorEnvelope, "description": "Unauthorized"},
        404: {"model": ErrorEnvelope, "description": "Tenant not found"},
    },
)
async def get_tenant_checklist(
    tenant_id: str,
    current_user: CurrentUser = Depends(get_current_user),
) -> TenantDocumentChecklistResponse:
    return await get_tenant_document_checklist(
        owner_id=current_user.id,
        tenant_id=tenant_id,
    )
