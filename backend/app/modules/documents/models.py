# pyright: strict
"""Document Beanie model and domain enums."""

from __future__ import annotations

from typing import Literal

from beanie import PydanticObjectId
from pydantic import BaseModel
from pymongo import IndexModel

from app.core.db import ArchivableMixin, OwnedDocument

DocRefKind = Literal["tenant", "tenancy", "unit", "property", "bill", "payment"]

DocCategory = Literal[
    "aadhaar",
    "pan",
    "passport",
    "driving_license",
    "voter_id",
    "agreement",
    "police_verification",
    "bill",
    "payment_proof",
    "receipt",
    "photo",
    "other",
]


class DocRef(BaseModel):
    """Polymorphic entity reference attached to a document."""

    kind: DocRefKind
    id: PydanticObjectId


class DocumentRecord(ArchivableMixin, OwnedDocument):
    """Private S3-backed document metadata owned by a single owner."""

    ref: DocRef
    category: DocCategory
    file_name: str
    content_type: str
    size_bytes: int
    storage_key: str
    uploaded_by: PydanticObjectId
    note: str | None = None

    class Settings:
        name = "documents"
        indexes = [
            IndexModel(
                [("owner_id", 1), ("ref.kind", 1), ("ref.id", 1), ("archived_at", 1)],
                name="idx_docs_owner_ref_archived",
            ),
            IndexModel(
                [("owner_id", 1), ("category", 1), ("archived_at", 1)],
                name="idx_docs_owner_cat_archived",
            ),
            IndexModel(
                [("storage_key", 1)],
                unique=True,
                name="uniq_doc_storage_key",
            ),
            IndexModel(
                [("archived_at", 1)],
                name="idx_docs_archived_at",
            ),
        ]
