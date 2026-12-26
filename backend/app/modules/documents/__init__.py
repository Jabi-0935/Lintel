# pyright: strict
"""Documents module (private S3 storage, metadata, KYC checklist, validation)."""

from app.modules.documents.models import DocCategory, DocRef, DocRefKind, DocumentRecord
from app.modules.documents.router import router
from app.modules.documents.service import (
    ensure_owned_document,
    register_ref_checker,
)

__all__ = [
    "DocCategory",
    "DocRef",
    "DocRefKind",
    "DocumentRecord",
    "ensure_owned_document",
    "register_ref_checker",
    "router",
]
