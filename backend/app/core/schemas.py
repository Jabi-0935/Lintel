# pyright: strict
"""Shared strict Pydantic schemas, types, and NoSQL operator sanitization."""

from __future__ import annotations

import re
from datetime import date
from typing import Annotated, Any, cast

from beanie import PydanticObjectId
from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    model_validator,
)

_OBJECT_ID_HEX_RE = re.compile(r"^[0-9a-fA-F]{24}$")
MAX_PAYLOAD_DEPTH = 64


def sanitize_no_mongo_operators(val: Any, *, max_depth: int = MAX_PAYLOAD_DEPTH) -> Any:
    """Iteratively reject `$`-prefixed keys and excessive nesting in payloads."""
    stack: list[tuple[Any, int]] = [(val, 0)]
    while stack:
        current, depth = stack.pop()
        if isinstance(current, dict):
            if depth > max_depth:
                raise ValueError("Maximum payload nesting depth exceeded")
            raw_dict = cast(dict[Any, Any], current)
            for k, v in raw_dict.items():
                if isinstance(k, str) and (k.startswith("$") or "\x00" in k):
                    raise ValueError(f"Disallowed key '{k}' in payload")
                if isinstance(v, (dict, list, tuple)):
                    stack.append((cast(Any, v), depth + 1))
        elif isinstance(current, (list, tuple)):
            if depth > max_depth:
                raise ValueError("Maximum payload nesting depth exceeded")
            seq = cast(list[Any] | tuple[Any, ...], current)
            for item in seq:
                if isinstance(item, (dict, list, tuple)):
                    stack.append((cast(Any, item), depth + 1))
    return val


def _validate_strict_int_paise(v: Any) -> int:
    if isinstance(v, bool) or not isinstance(v, int):
        raise ValueError("Paise amount must be an integer")
    return v


def _validate_object_id_str(v: Any) -> str:
    if isinstance(v, PydanticObjectId):
        return str(v)
    if isinstance(v, str) and _OBJECT_ID_HEX_RE.match(v):
        return v.lower()
    raise ValueError("Invalid ObjectId hex string")


def _validate_business_date(v: Any) -> date:
    if isinstance(v, date):
        return v
    if isinstance(v, str):
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", v):
            raise ValueError("Date must be in YYYY-MM-DD format")
        return date.fromisoformat(v)
    raise ValueError("Date must be in YYYY-MM-DD format")


_MAX_BSON_PAISE = 9_000_000_000_000_000_000

PaiseInt = Annotated[
    int,
    BeforeValidator(_validate_strict_int_paise),
    Field(
        gt=0,
        le=_MAX_BSON_PAISE,
        description="Strictly positive monetary amount in integer paise",
    ),
]

NonNegativePaiseInt = Annotated[
    int,
    BeforeValidator(_validate_strict_int_paise),
    Field(
        ge=0,
        le=_MAX_BSON_PAISE,
        description="Non-negative monetary amount in integer paise",
    ),
]

BusinessDate = Annotated[
    date,
    BeforeValidator(_validate_business_date),
    Field(description="Business date in YYYY-MM-DD (evaluated in Asia/Kolkata)"),
]

ObjectIdStr = Annotated[
    str,
    BeforeValidator(_validate_object_id_str),
    AfterValidator(lambda s: s),
    Field(description="24-character Mongo ObjectId hex string"),
]


class StrictBaseModel(BaseModel):
    """Base model forbidding extra fields and rejecting Mongo `$`-operator keys."""

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
        str_strip_whitespace=False,
    )

    @model_validator(mode="before")
    @classmethod
    def _reject_mongo_operators(cls, data: Any) -> Any:
        if isinstance(data, dict):
            return sanitize_no_mongo_operators(data)
        return data
