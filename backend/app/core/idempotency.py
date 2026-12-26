# pyright: strict
"""Idempotency-Key persistence, atomic claim, and payload hash verification."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Literal

from beanie import Document, PydanticObjectId
from pydantic import Field
from pymongo import IndexModel
from pymongo.errors import DuplicateKeyError

from app.core.clock import now_utc
from app.core.errors import DomainError, ErrorCode

IDEMPOTENCY_TTL_HOURS = 24


class IdempotencyRecord(Document):
    """Stores idempotency state per (owner_id, endpoint, key) with 24h TTL."""

    owner_id: PydanticObjectId
    endpoint: str
    key: str
    request_hash: str
    status: Literal["in_flight", "completed"] = "in_flight"
    response_status: int | None = None
    response_body: dict[str, Any] | list[Any] | None = None
    created_at: datetime = Field(default_factory=now_utc)
    expires_at: datetime = Field(
        default_factory=lambda: now_utc() + timedelta(hours=IDEMPOTENCY_TTL_HOURS)
    )

    class Settings:
        name = "idempotency_keys"
        indexes = [
            IndexModel(
                [("owner_id", 1), ("endpoint", 1), ("key", 1)],
                unique=True,
                name="uniq_owner_endpoint_key",
            ),
            IndexModel(
                [("expires_at", 1)],
                expireAfterSeconds=0,
                name="ttl_idempotency_expires_at",
            ),
        ]


@dataclass(slots=True)
class IdempotencyClaim:
    """Result of attempting to claim an idempotency key."""

    replayed: bool
    record_id: PydanticObjectId | None = None
    response_status: int | None = None
    response_body: dict[str, Any] | list[Any] | None = None


def compute_request_hash(payload: Any) -> str:
    """Return deterministic SHA-256 hex digest of request payload."""
    canonical = json.dumps(
        payload,
        sort_keys=True,
        separators=(",", ":"),
        default=str,
        ensure_ascii=False,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


async def claim_idempotency(
    *,
    owner_id: PydanticObjectId,
    endpoint: str,
    key: str,
    payload: Any,
) -> IdempotencyClaim:
    """Atomically claim an idempotency key or replay/conflict on existing records."""
    req_hash = compute_request_hash(payload)
    created = now_utc()
    expires = created + timedelta(hours=IDEMPOTENCY_TTL_HOURS)

    for _attempt in range(2):
        record = IdempotencyRecord(
            owner_id=owner_id,
            endpoint=endpoint,
            key=key,
            request_hash=req_hash,
            status="in_flight",
            created_at=created,
            expires_at=expires,
        )
        try:
            inserted = await record.insert()
            return IdempotencyClaim(replayed=False, record_id=inserted.id)
        except DuplicateKeyError:
            existing = await IdempotencyRecord.find_one(
                IdempotencyRecord.owner_id == owner_id,
                IdempotencyRecord.endpoint == endpoint,
                IdempotencyRecord.key == key,
            )
            if existing is None:
                continue
            if existing.request_hash != req_hash:
                raise DomainError(
                    409,
                    ErrorCode.IDEMPOTENCY_KEY_REUSED,
                    "Idempotency-Key already used with a different payload.",
                    details={"idempotency_key": key},
                ) from None
            if existing.status == "in_flight":
                raise DomainError(
                    409,
                    ErrorCode.IDEMPOTENCY_IN_FLIGHT,
                    "A request with this Idempotency-Key is already in progress.",
                    details={"idempotency_key": key},
                ) from None
            return IdempotencyClaim(
                replayed=True,
                record_id=existing.id,
                response_status=existing.response_status or 200,
                response_body=existing.response_body,
            )

    raise DomainError(
        409,
        ErrorCode.IDEMPOTENCY_IN_FLIGHT,
        "Unable to claim Idempotency-Key due to concurrent contention.",
    )


async def complete_idempotency(
    record_id: PydanticObjectId,
    *,
    response_status: int,
    response_body: dict[str, Any] | list[Any] | None,
) -> None:
    """Mark an in-flight idempotency record completed with its response payload."""
    record = await IdempotencyRecord.get(record_id)
    if record is None:
        return
    record.status = "completed"
    record.response_status = response_status
    record.response_body = response_body
    await record.save()


async def release_idempotency(record_id: PydanticObjectId) -> None:
    """Delete an in-flight idempotency record when execution fails before completion."""
    record = await IdempotencyRecord.get(record_id)
    if record is not None and record.status == "in_flight":
        await record.delete()
