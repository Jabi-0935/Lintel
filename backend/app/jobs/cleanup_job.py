# pyright: strict
"""Daily orphan S3 object and expired-archive document cleanup job (P7-BE-05)."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from app.core.clock import now_utc
from app.core.logging import get_logger
from app.core.storage import get_storage_backend
from app.modules.documents.models import DocumentRecord

logger = get_logger(__name__)

DEFAULT_ORPHAN_AFTER_HOURS = 24
DEFAULT_ARCHIVE_RETENTION_DAYS = 30
_BATCH_SIZE = 200


def _empty_str_list() -> list[str]:
    return []


@dataclass(frozen=True, slots=True)
class CleanupSummary:
    """Result counts from a document cleanup run."""

    dry_run: bool
    orphan_keys_found: int
    orphan_keys_deleted: int
    archived_docs_found: int
    archived_docs_purged: int
    orphan_keys: list[str] = field(default_factory=_empty_str_list)
    purged_document_ids: list[str] = field(default_factory=_empty_str_list)


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


async def run_document_cleanup(
    dry_run: bool = False,
    *,
    orphan_after_hours: int = DEFAULT_ORPHAN_AFTER_HOURS,
    archive_retention_days: int = DEFAULT_ARCHIVE_RETENTION_DAYS,
) -> CleanupSummary:
    """Delete unconfirmed orphan S3 objects (>24h) and purge archived docs (>30d)."""
    current = now_utc()
    orphan_cutoff = current - timedelta(hours=orphan_after_hours)
    archive_cutoff = current - timedelta(days=archive_retention_days)
    storage = get_storage_backend()

    # 1. Purge documents archived longer than retention window
    expired_archived = await DocumentRecord.find(
        {"archived_at": {"$ne": None, "$lte": archive_cutoff}}
    ).to_list()

    purged_ids: list[str] = []
    purged_count = 0
    for doc in expired_archived:
        doc_id = str(doc.id) if doc.id is not None else ""
        purged_ids.append(doc_id)
        if not dry_run:
            await storage.delete_object(doc.storage_key)
            await doc.delete()
            purged_count += 1

    # 2. Delete unconfirmed orphan objects in storage older than orphan_cutoff
    objects = await storage.list_objects("owners/")
    aged_keys = [
        obj.key for obj in objects if _ensure_utc(obj.last_modified) <= orphan_cutoff
    ]

    known_keys: set[str] = set()
    for i in range(0, len(aged_keys), _BATCH_SIZE):
        batch = aged_keys[i : i + _BATCH_SIZE]
        existing_docs = await DocumentRecord.find(
            {"storage_key": {"$in": batch}}
        ).to_list()
        for existing in existing_docs:
            known_keys.add(existing.storage_key)

    orphan_keys = [k for k in aged_keys if k not in known_keys]
    deleted_orphans = 0
    if not dry_run:
        for key in orphan_keys:
            await storage.delete_object(key)
            deleted_orphans += 1

    summary = CleanupSummary(
        dry_run=dry_run,
        orphan_keys_found=len(orphan_keys),
        orphan_keys_deleted=deleted_orphans,
        archived_docs_found=len(expired_archived),
        archived_docs_purged=purged_count,
        orphan_keys=orphan_keys,
        purged_document_ids=purged_ids,
    )
    logger.info(
        "Document cleanup completed",
        extra={
            "dry_run": dry_run,
            "orphan_keys_found": summary.orphan_keys_found,
            "orphan_keys_deleted": summary.orphan_keys_deleted,
            "archived_docs_found": summary.archived_docs_found,
            "archived_docs_purged": summary.archived_docs_purged,
        },
    )
    return summary
