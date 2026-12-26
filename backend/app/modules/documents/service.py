# pyright: strict
"""Document storage orchestration, ownership checks, KYC checklist, and audit."""

from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Awaitable, Callable
from typing import Any

from beanie import PydanticObjectId
from beanie.odm.enums import SortDirection
from motor.motor_asyncio import AsyncIOMotorClientSession
from pymongo.errors import DuplicateKeyError

from app.core.clock import now_utc
from app.core.db import get_database, transaction
from app.core.errors import DomainError, ErrorCode
from app.core.pagination import PageResult, paginate
from app.core.storage import build_storage_key, get_storage_backend
from app.modules.audit import service as audit_service
from app.modules.documents.models import DocCategory, DocRef, DocRefKind, DocumentRecord
from app.modules.documents.schemas import (
    ALLOWED_CONTENT_TYPES,
    MAX_DOCUMENT_BYTES,
    PRESIGN_TTL_SECONDS,
    RECOMMENDED_TENANT_KYC_CATEGORIES,
    ChecklistItem,
    ConfirmDocumentRequest,
    DocRefSchema,
    DocumentRead,
    DownloadUrlResponse,
    TenantDocumentChecklistResponse,
    UploadUrlRequest,
    UploadUrlResponse,
)

RefCheckerFn = Callable[[PydanticObjectId, PydanticObjectId], Awaitable[bool]]

_COLLECTION_BY_KIND: dict[DocRefKind, str] = {
    "tenant": "tenants",
    "tenancy": "tenancies",
    "unit": "units",
    "property": "properties",
    "bill": "bills",
    "payment": "payments",
}

_STORAGE_KEY_RE = re.compile(
    r"^owners/([0-9a-fA-F]{24})/(tenant|tenancy|unit|property|bill|payment)/([0-9a-fA-F]{24})/([0-9a-f]{32})\.(jpg|png|pdf)$"
)

_ref_checkers: dict[DocRefKind, RefCheckerFn] = {}


def register_ref_checker(kind: DocRefKind, fn: RefCheckerFn) -> None:
    """Register a custom ownership checker callback for a DocRefKind."""
    _ref_checkers[kind] = fn


def clear_ref_checkers() -> None:
    """Clear registered ref checkers (primarily for tests)."""
    _ref_checkers.clear()


def _parse_object_id(raw_id: str | PydanticObjectId, message: str) -> PydanticObjectId:
    if isinstance(raw_id, PydanticObjectId):
        return raw_id
    try:
        return PydanticObjectId(str(raw_id))
    except Exception as exc:
        raise DomainError(404, ErrorCode.NOT_FOUND, message) from exc


def _validate_content_type_and_size(content_type: str, size_bytes: int) -> str:
    normalized = content_type.split(";", 1)[0].strip().lower()
    if normalized not in ALLOWED_CONTENT_TYPES:
        raise DomainError(
            422,
            ErrorCode.FILE_TYPE_NOT_ALLOWED,
            "Only JPEG, PNG, and PDF files are allowed",
            details={"content_type": normalized},
        )
    if size_bytes <= 0:
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "File size must be greater than 0 bytes",
            details={"field": "size_bytes"},
        )
    if size_bytes > MAX_DOCUMENT_BYTES:
        raise DomainError(
            422,
            ErrorCode.FILE_TOO_LARGE,
            f"File exceeds maximum allowed size of {MAX_DOCUMENT_BYTES} bytes",
            details={"max_bytes": MAX_DOCUMENT_BYTES, "size_bytes": size_bytes},
        )
    return normalized


async def verify_ref_ownership(
    owner_id: PydanticObjectId,
    kind: DocRefKind,
    ref_id: PydanticObjectId,
) -> None:
    """Verify that the referenced entity exists and belongs to `owner_id` (else 404)."""
    checker = _ref_checkers.get(kind)
    if checker is not None:
        exists = await checker(owner_id, ref_id)
        if not exists:
            raise DomainError(
                404,
                ErrorCode.NOT_FOUND,
                f"Referenced {kind} not found",
            )
        return

    db = get_database()
    collection_name = _COLLECTION_BY_KIND[kind]
    found = await db[collection_name].find_one(
        {"_id": ref_id, "owner_id": owner_id},
        {"_id": 1},
    )
    if found is None:
        raise DomainError(
            404,
            ErrorCode.NOT_FOUND,
            f"Referenced {kind} not found",
        )


def _validate_storage_key_for_owner_and_ref(
    storage_key: str,
    owner_id: PydanticObjectId,
    ref_kind: DocRefKind,
    ref_id: PydanticObjectId,
) -> None:
    match = _STORAGE_KEY_RE.match(storage_key)
    if match is None:
        if storage_key.startswith("owners/"):
            parts = storage_key.split("/")
            if len(parts) >= 2 and parts[1].lower() != str(owner_id).lower():
                raise DomainError(404, ErrorCode.NOT_FOUND, "Upload not found")
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "Invalid storage_key format",
            details={"field": "storage_key"},
        )

    key_owner, key_kind, key_ref_id, _, _ = match.groups()
    if key_owner.lower() != str(owner_id).lower():
        raise DomainError(404, ErrorCode.NOT_FOUND, "Upload not found")
    if key_kind != ref_kind or key_ref_id.lower() != str(ref_id).lower():
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "storage_key does not match document reference",
            details={"field": "storage_key"},
        )


def to_document_read(doc: DocumentRecord) -> DocumentRead:
    """Convert DocumentRecord to public DTO (omitting storage_key)."""
    assert doc.id is not None
    return DocumentRead(
        id=str(doc.id),
        ref=DocRefSchema(kind=doc.ref.kind, id=str(doc.ref.id)),
        category=doc.category,
        file_name=doc.file_name,
        content_type=doc.content_type,
        size_bytes=doc.size_bytes,
        uploaded_by=str(doc.uploaded_by),
        note=doc.note,
        created_at=doc.created_at,
        updated_at=doc.updated_at,
        archived_at=doc.archived_at,
    )


def _audit_snapshot(doc: DocumentRecord) -> dict[str, Any]:
    return {
        "ref": {"kind": doc.ref.kind, "id": str(doc.ref.id)},
        "category": doc.category,
        "file_name": doc.file_name,
        "content_type": doc.content_type,
        "size_bytes": doc.size_bytes,
        "note": doc.note,
        "archived_at": doc.archived_at.isoformat() if doc.archived_at else None,
    }


async def create_upload_url(
    *,
    owner_id: PydanticObjectId,
    payload: UploadUrlRequest,
) -> UploadUrlResponse:
    """Validate upload metadata & ref ownership, then issue a 5-minute presigned PUT."""
    normalized_ct = _validate_content_type_and_size(
        payload.content_type, payload.size_bytes
    )
    ref_oid = _parse_object_id(
        payload.ref.id, f"Referenced {payload.ref.kind} not found"
    )
    await verify_ref_ownership(owner_id, payload.ref.kind, ref_oid)

    storage_key = build_storage_key(
        owner_id=str(owner_id),
        ref_kind=payload.ref.kind,
        ref_id=str(ref_oid),
        file_name=payload.file_name,
        content_type=normalized_ct,
    )
    storage = get_storage_backend()
    presigned = await storage.presign_put(
        key=storage_key,
        content_type=normalized_ct,
        max_bytes=MAX_DOCUMENT_BYTES,
        expires_in=PRESIGN_TTL_SECONDS,
    )
    return UploadUrlResponse(
        upload_url=presigned.url,
        storage_key=presigned.key,
        headers=presigned.headers,
        expires_in=presigned.expires_in,
    )


async def confirm_document(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    payload: ConfirmDocumentRequest,
) -> DocumentRead:
    """Verify uploaded object in storage via HEAD, persist DocumentRecord, and audit."""
    normalized_ct = _validate_content_type_and_size(
        payload.content_type, payload.size_bytes
    )
    ref_oid = _parse_object_id(
        payload.ref.id, f"Referenced {payload.ref.kind} not found"
    )
    _validate_storage_key_for_owner_and_ref(
        payload.storage_key, owner_id, payload.ref.kind, ref_oid
    )
    await verify_ref_ownership(owner_id, payload.ref.kind, ref_oid)

    storage = get_storage_backend()
    head = await storage.head_object(payload.storage_key)
    if head is None:
        raise DomainError(
            404,
            ErrorCode.UPLOAD_NOT_FOUND,
            "Uploaded object was not found in storage",
        )

    if head.size_bytes <= 0:
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "Uploaded object is empty",
            details={"field": "size_bytes"},
        )
    if head.size_bytes > MAX_DOCUMENT_BYTES:
        raise DomainError(
            422,
            ErrorCode.FILE_TOO_LARGE,
            f"Uploaded file exceeds maximum allowed size of {MAX_DOCUMENT_BYTES} bytes",
            details={"max_bytes": MAX_DOCUMENT_BYTES, "size_bytes": head.size_bytes},
        )
    if head.content_type not in ALLOWED_CONTENT_TYPES:
        raise DomainError(
            422,
            ErrorCode.FILE_TYPE_NOT_ALLOWED,
            "Uploaded object content type is not allowed",
            details={"content_type": head.content_type},
        )
    if head.content_type != normalized_ct:
        raise DomainError(
            422,
            ErrorCode.FILE_TYPE_NOT_ALLOWED,
            "Uploaded object content type does not match declared content_type",
            details={
                "declared": normalized_ct,
                "actual": head.content_type,
            },
        )
    if head.size_bytes != payload.size_bytes:
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "Uploaded object size does not match declared size_bytes",
            details={
                "declared": payload.size_bytes,
                "actual": head.size_bytes,
            },
        )

    existing = await DocumentRecord.find_one(
        DocumentRecord.storage_key == payload.storage_key
    )
    if existing is not None:
        if existing.owner_id != owner_id:
            raise DomainError(404, ErrorCode.NOT_FOUND, "Upload not found")
        raise DomainError(
            409,
            ErrorCode.CONFLICT,
            "Document has already been confirmed for this storage_key",
        )

    doc = DocumentRecord(
        owner_id=owner_id,
        ref=DocRef(kind=payload.ref.kind, id=ref_oid),
        category=payload.category,
        file_name=payload.file_name,
        content_type=normalized_ct,
        size_bytes=head.size_bytes,
        storage_key=payload.storage_key,
        uploaded_by=actor_id,
        note=payload.note,
    )

    try:
        async with transaction() as session:
            await doc.insert(session=session)
            assert doc.id is not None
            await audit_service.record(
                owner_id=owner_id,
                actor_id=actor_id,
                entity_type="document",
                entity_id=doc.id,
                action="create",
                after=_audit_snapshot(doc),
                session=session,
            )
    except DuplicateKeyError as exc:
        raise DomainError(
            409,
            ErrorCode.CONFLICT,
            "Document has already been confirmed for this storage_key",
        ) from exc

    return to_document_read(doc)


async def list_documents(
    *,
    owner_id: PydanticObjectId,
    ref_kind: DocRefKind | None = None,
    ref_id: str | None = None,
    category: DocCategory | None = None,
    include_archived: bool = False,
    limit: int = 20,
    cursor: str | None = None,
) -> PageResult[DocumentRecord]:
    """List owner-scoped documents with optional filters and cursor pagination."""
    criteria: list[Any] = []
    if ref_kind is not None:
        criteria.append({"ref.kind": ref_kind})
    if ref_id is not None:
        try:
            ref_oid = PydanticObjectId(ref_id)
        except Exception as exc:
            raise DomainError(
                422,
                ErrorCode.VALIDATION_ERROR,
                "Invalid ref_id ObjectId",
                details={"field": "ref_id"},
            ) from exc
        criteria.append({"ref.id": ref_oid})
    if category is not None:
        criteria.append(DocumentRecord.category == category)

    query = DocumentRecord.find_owned(
        owner_id,
        *criteria,
        include_archived=include_archived,
    )
    return await paginate(
        query,
        limit=limit,
        cursor=cursor,
        sort=[("created_at", -1), ("_id", -1)],
    )


async def get_download_url(
    *,
    owner_id: PydanticObjectId,
    document_id: str,
) -> DownloadUrlResponse:
    """Re-verify ownership and return a 5-minute presigned GET URL."""
    doc = await DocumentRecord.get_owned_or_404(
        owner_id,
        document_id,
        include_archived=True,
        not_found_message="Document not found",
    )
    storage = get_storage_backend()
    presigned = await storage.presign_get(
        key=doc.storage_key,
        file_name=doc.file_name,
        content_type=doc.content_type,
        expires_in=PRESIGN_TTL_SECONDS,
    )
    return DownloadUrlResponse(
        download_url=presigned.url,
        expires_in=presigned.expires_in,
        file_name=doc.file_name,
        content_type=doc.content_type,
    )


async def archive_document(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    document_id: str,
) -> DocumentRead:
    """Soft-archive an active document (object retained for 30 days) and audit."""
    doc = await DocumentRecord.get_owned_or_404(
        owner_id,
        document_id,
        include_archived=False,
        not_found_message="Document not found",
    )
    before = _audit_snapshot(doc)
    doc.archived_at = now_utc()

    async with transaction() as session:
        await doc.save(session=session)
        assert doc.id is not None
        await audit_service.record(
            owner_id=owner_id,
            actor_id=actor_id,
            entity_type="document",
            entity_id=doc.id,
            action="archive",
            before=before,
            after=_audit_snapshot(doc),
            session=session,
        )

    return to_document_read(doc)


async def get_tenant_document_checklist(
    *,
    owner_id: PydanticObjectId,
    tenant_id: str,
) -> TenantDocumentChecklistResponse:
    """Return recommended KYC document categories vs present non-archived docs."""
    tenant_oid = _parse_object_id(tenant_id, "Referenced tenant not found")
    await verify_ref_ownership(owner_id, "tenant", tenant_oid)

    docs = (
        await DocumentRecord.find_owned(
            owner_id,
            {"ref.kind": "tenant"},
            {"ref.id": tenant_oid},
            include_archived=False,
        )
        .sort(
            ("created_at", SortDirection.DESCENDING),
            ("_id", SortDirection.DESCENDING),
        )
        .to_list()
    )

    by_category: dict[DocCategory, list[DocumentRead]] = defaultdict(list)
    for doc in docs:
        by_category[doc.category].append(to_document_read(doc))

    recommended: list[ChecklistItem] = []
    missing: list[DocCategory] = []
    for cat in RECOMMENDED_TENANT_KYC_CATEGORIES:
        cat_docs = by_category.get(cat, [])
        present = len(cat_docs) > 0
        if not present:
            missing.append(cat)
        recommended.append(
            ChecklistItem(category=cat, present=present, documents=cat_docs)
        )

    return TenantDocumentChecklistResponse(
        tenant_id=str(tenant_oid),
        recommended=recommended,
        missing_categories=missing,
        complete=len(missing) == 0,
    )


async def ensure_owned_document(
    owner_id: PydanticObjectId,
    document_id: str | PydanticObjectId,
    *,
    session: AsyncIOMotorClientSession | None = None,
) -> DocumentRecord:
    """Validate that a document exists, is not archived, and belongs to `owner_id`.

    Exported for M4-BE (payments.proof_document_id) and M5-BE (bills.bill_document_id).
    Raises DomainError(404, ErrorCode.NOT_FOUND) when missing, archived, or foreign.
    """
    return await DocumentRecord.get_owned_or_404(
        owner_id,
        document_id,
        include_archived=False,
        session=session,
        not_found_message="Document not found",
    )
