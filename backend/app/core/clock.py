# pyright: strict
"""Mockable business clock in Asia/Kolkata (TZ_BUSINESS) and UTC."""

from __future__ import annotations

from collections.abc import Generator
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import UTC, date, datetime, time
from zoneinfo import ZoneInfo

from app.core.config import get_settings

_clock_override: ContextVar[datetime | None] = ContextVar(
    "_clock_override", default=None
)


def business_tz() -> ZoneInfo:
    """Return configured business ZoneInfo (default Asia/Kolkata)."""
    return ZoneInfo(get_settings().tz_business)


def now_utc() -> datetime:
    """Return current timezone-aware UTC datetime (respects test override)."""
    override = _clock_override.get()
    if override is not None:
        return override
    return datetime.now(UTC)


def today() -> date:
    """Return current business date evaluated in TZ_BUSINESS."""
    return now_utc().astimezone(business_tz()).date()


def set_clock_override(value: datetime | date | None) -> None:
    """Override clock for tests. Pass None to clear."""
    if value is None:
        _clock_override.set(None)
        return
    if isinstance(value, datetime):
        dt = value if value.tzinfo is not None else value.replace(tzinfo=UTC)
        _clock_override.set(dt.astimezone(UTC))
        return
    # Business date -> noon in business timezone so UTC conversion cannot drift date
    dt = datetime.combine(value, time(12, 0), tzinfo=business_tz()).astimezone(UTC)
    _clock_override.set(dt)


def reset_clock_override() -> None:
    """Clear any active clock override."""
    _clock_override.set(None)


@contextmanager
def freeze_clock(at: datetime | date) -> Generator[None]:
    """Context manager that freezes clock to `at` and restores previous state."""
    previous = _clock_override.get()
    set_clock_override(at)
    try:
        yield
    finally:
        _clock_override.set(previous)
