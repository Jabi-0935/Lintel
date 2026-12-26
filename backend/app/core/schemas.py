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


def sanitize_no_mongo_operators(val: Any) -> Any:
    """Recursively reject `$`-prefixed keys in user-supplied dictionaries."""
    if isinstance(val, dict):
        raw_dict = cast(dict[Any, Any], val)
        cleaned: dict[Any, Any] = {}
        for k, v in raw_dict.items():
            if isinstance(k, str) and (k.startswith("$") or "\x00" in k):
                raise ValueError(f"Disallowed key '{k}' in payload")
            cleaned[k] = sanitize_no_mongo_operators(v)
        return cleaned
    if isinstance(val, list):
        raw_list = cast(list[Any], val)
        return [sanitize_no_mongo_operators(item) for item in raw_list]
    if isinstance(val, tuple):
        raw_tuple = cast(tuple[Any, ...], val)
        return tuple(sanitize_no_mongo_operators(item) for item in raw_tuple)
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
