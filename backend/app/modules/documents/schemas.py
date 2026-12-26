# pyright: strict
"""Pydantic v2 request and response schemas for the documents module."""

from __future__ import annotations

from datetime import datetime

from pydantic import Field, field_validator

from app.core.pagination import CursorPage
from app.core.schemas import ObjectIdStr, StrictBaseModel
from app.modules.documents.models import DocCategory, DocRefKind

ALLOWED_CONTENT_TYPES: frozenset[str] = frozenset(
    {
        "image/jpeg",
        "image/png",
        "application/pdf",
    }
)
MAX_DOCUMENT_BYTES = 5 * 1024 * 1024
PRESIGN_TTL_SECONDS = 300
RECOMMENDED_TENANT_KYC_CATEGORIES: tuple[DocCategory, ...] = (
    "aadhaar",
    "pan",
    "agreement",
    "police_verification",
)


def _clean_file_name(value: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("file_name cannot be empty")
    if "/" in cleaned or "\\" in cleaned or "\x00" in cleaned:
        raise ValueError("file_name cannot contain path separators")
    return cleaned


class DocRefSchema(StrictBaseModel):
    """Reference to an owner-scoped domain entity."""

    kind: DocRefKind
    id: ObjectIdStr


class UploadUrlRequest(StrictBaseModel):
    """Request a short-lived presigned PUT URL for private document upload."""

    ref: DocRefSchema
    category: DocCategory
    file_name: str = Field(min_length=1, max_length=255)
    content_type: str = Field(min_length=1, max_length=120)
    size_bytes: int = Field(gt=0)

    @field_validator("file_name")
    @classmethod
    def _validate_file_name(cls, v: str) -> str:
        return _clean_file_name(v)

    @field_validator("content_type")
    @classmethod
    def _normalize_content_type(cls, v: str) -> str:
        return v.strip().lower()


class UploadUrlResponse(StrictBaseModel):
    """Presigned PUT instruction returned to the client."""

    upload_url: str
    storage_key: str
    headers: dict[str, str]
    expires_in: int


class ConfirmDocumentRequest(StrictBaseModel):
    """Confirm a completed direct-to-S3 upload and persist metadata."""

    storage_key: str = Field(min_length=1, max_length=512)
    ref: DocRefSchema
    category: DocCategory
    file_name: str = Field(min_length=1, max_length=255)
    content_type: str = Field(min_length=1, max_length=120)
    size_bytes: int = Field(gt=0)
    note: str | None = Field(default=None, max_length=500)

    @field_validator("file_name")
    @classmethod
    def _validate_file_name(cls, v: str) -> str:
        return _clean_file_name(v)

    @field_validator("content_type")
    @classmethod
    def _normalize_content_type(cls, v: str) -> str:
        return v.strip().lower()


class DocumentRead(StrictBaseModel):
    """Public document metadata DTO (never exposes internal storage_key)."""

    id: str
    ref: DocRefSchema
    category: DocCategory
    file_name: str
    content_type: str
    size_bytes: int
    uploaded_by: str
    note: str | None = None
    created_at: datetime
    updated_at: datetime
    archived_at: datetime | None = None


DocumentPage = CursorPage[DocumentRead]


class DownloadUrlResponse(StrictBaseModel):
    """Short-lived signed GET URL for viewing or downloading a document."""

    download_url: str
    expires_in: int
    file_name: str
    content_type: str


class ChecklistItem(StrictBaseModel):
    """Single recommended KYC category status for a tenant."""

    category: DocCategory
    present: bool
    documents: list[DocumentRead]


class TenantDocumentChecklistResponse(StrictBaseModel):
    """Tenant KYC document checklist summary."""

    tenant_id: str
    recommended: list[ChecklistItem]
    missing_categories: list[DocCategory]
    complete: bool
