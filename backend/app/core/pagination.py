# pyright: strict
"""Opaque base64 cursor pagination helpers."""

from __future__ import annotations

import base64
import json
import math
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, cast

from beanie import Document, PydanticObjectId
from beanie.odm.enums import SortDirection
from beanie.odm.queries.find import FindMany
from pydantic import Field

from app.core.errors import DomainError, ErrorCode
from app.core.schemas import StrictBaseModel

DEFAULT_PAGE_LIMIT = 20
MAX_PAGE_LIMIT = 100


class CursorPage[T](StrictBaseModel):
    """Standard cursor-paginated response envelope."""

    items: list[T]
    next_cursor: str | None = Field(default=None)


@dataclass(slots=True)
class PageResult[DocT: Document]:
    """Internal pagination result containing Beanie documents and next_cursor."""

    items: list[DocT]
    next_cursor: str | None


def clamp_limit(limit: int) -> int:
    if limit < 1:
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "limit must be >= 1",
            details={"field": "limit"},
        )
    if limit > MAX_PAGE_LIMIT:
        return MAX_PAGE_LIMIT
    return limit


def _encode_value(val: Any) -> Any:
    if isinstance(val, datetime):
        return {"__type": "dt", "v": val.isoformat()}
    if isinstance(val, date):
        return {"__type": "d", "v": val.isoformat()}
    if isinstance(val, PydanticObjectId):
        return {"__type": "oid", "v": str(val)}
    if isinstance(val, (str, int, float, bool)) or val is None:
        return val
    return str(val)


def _decode_value(raw: Any) -> Any:
    if isinstance(raw, dict):
        raw_dict = cast(dict[str, Any], raw)
        if set(raw_dict.keys()) == {"__type", "v"} and isinstance(
            raw_dict["__type"], str
        ):
            kind = raw_dict["__type"]
            val = raw_dict["v"]
            if not isinstance(val, str):
                raise ValueError("Invalid typed cursor value")
            if kind == "dt":
                return datetime.fromisoformat(val)
            if kind == "d":
                return date.fromisoformat(val)
            if kind == "oid":
                return PydanticObjectId(val)
        raise ValueError("Disallowed dict in pagination cursor")
    if isinstance(raw, float) and not math.isfinite(raw):
        raise ValueError("Non-finite float in pagination cursor")
    if isinstance(raw, (str, int, float, bool)) or raw is None:
        return raw
    raise ValueError("Disallowed type in pagination cursor")


def _extract_field(doc: Document, field_name: str) -> Any:
    if field_name == "_id":
        return doc.id
    current: Any = doc
    for part in field_name.split("."):
        if isinstance(current, dict):
            current_dict = cast(dict[str, Any], current)
            current = current_dict.get(part)
        else:
            current = getattr(current, part, None)
    return current


def _reject_json_constant(value: str) -> Any:
    raise ValueError(f"Invalid JSON constant in cursor: {value}")


def encode_cursor(values: list[Any]) -> str:
    payload = json.dumps(
        [_encode_value(v) for v in values],
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
    ).encode("utf-8")
    return base64.urlsafe_b64encode(payload).decode("ascii").rstrip("=")


def decode_cursor(cursor: str, expected_len: int) -> list[Any]:
    try:
        if len(cursor) > 1024:
            raise ValueError("Cursor exceeds maximum length")
        padded = cursor + "=" * (-len(cursor) % 4)
        raw = base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8")
        decoded: Any = json.loads(raw, parse_constant=_reject_json_constant)
        if not isinstance(decoded, list):
            raise ValueError("Cursor payload is not a list")
        decoded_list = cast(list[Any], decoded)
        if len(decoded_list) != expected_len:
            raise ValueError("Cursor length mismatch")
        return [_decode_value(item) for item in decoded_list]
    except Exception as exc:
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "Invalid pagination cursor",
            details={"field": "cursor"},
        ) from exc


def _build_keyset_filter(
    sort_spec: list[tuple[str, int]],
    cursor_values: list[Any],
) -> dict[str, Any]:
    clauses: list[dict[str, Any]] = []
    for idx, (field_name, direction) in enumerate(sort_spec):
        op = "$gt" if direction >= 0 else "$lt"
        clause: dict[str, Any] = {}
        for prev_idx in range(idx):
            prev_field = sort_spec[prev_idx][0]
            clause[prev_field] = cursor_values[prev_idx]
        clause[field_name] = {op: cursor_values[idx]}
        clauses.append(clause)
    if len(clauses) == 1:
        return clauses[0]
    return {"$or": clauses}


async def paginate[DocT: Document](
    query: FindMany[DocT],
    *,
    limit: int = DEFAULT_PAGE_LIMIT,
    cursor: str | None = None,
    sort: Sequence[tuple[str, int]] | None = None,
) -> PageResult[DocT]:
    """Execute keyset cursor pagination on a Beanie FindMany query."""
    effective_limit = clamp_limit(limit)

    sort_spec: list[tuple[str, int]] = list(sort) if sort else [("_id", -1)]
    has_id = any(field in ("_id", "id") for field, _ in sort_spec)
    if not has_id:
        last_dir = sort_spec[-1][1]
        sort_spec.append(("_id", last_dir))

    normalized_sort: list[tuple[str, int]] = [
        ("_id" if field == "id" else field, 1 if direction >= 0 else -1)
        for field, direction in sort_spec
    ]

    effective_query = query
    if cursor is not None and cursor != "":
        cursor_vals = decode_cursor(cursor, len(normalized_sort))
        keyset_filter = _build_keyset_filter(normalized_sort, cursor_vals)
        effective_query = effective_query.find(keyset_filter)

    beanie_sort: list[tuple[str, SortDirection]] = [
        (
            field,
            SortDirection.ASCENDING if direction >= 0 else SortDirection.DESCENDING,
        )
        for field, direction in normalized_sort
    ]
    docs = await effective_query.sort(*beanie_sort).limit(effective_limit + 1).to_list()

    next_cursor: str | None = None
    if len(docs) > effective_limit:
        docs = docs[:effective_limit]
        last_doc = docs[-1]
        next_cursor = encode_cursor(
            [_extract_field(last_doc, field) for field, _ in normalized_sort]
        )

    return PageResult(items=docs, next_cursor=next_cursor)
