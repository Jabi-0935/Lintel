# pyright: strict
"""APScheduler (Asia/Kolkata) and append-only daily/cron job registry."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import asdict, dataclass
from datetime import date
from typing import Any
from zoneinfo import ZoneInfo

from apscheduler.schedulers.asyncio import (  # pyright: ignore[reportMissingTypeStubs]
    AsyncIOScheduler,
)
from apscheduler.triggers.cron import (  # pyright: ignore[reportMissingTypeStubs]
    CronTrigger,
)

from app.core import clock
from app.core.config import get_settings
from app.core.logging import get_logger
from app.jobs.status_job import run_status_transitions

logger = get_logger(__name__)

DailyJobFn = Callable[[date | None], Awaitable[Any]]
CronJobFn = Callable[[], Awaitable[Any]]


@dataclass(frozen=True, slots=True)
class _DailyJobEntry:
    name: str
    order: int
    fn: DailyJobFn


@dataclass(frozen=True, slots=True)
class _CronJobEntry:
    job_id: str
    hour: int
    minute: int
    fn: CronJobFn


_daily_jobs: dict[str, _DailyJobEntry] = {}
_cron_jobs: dict[str, _CronJobEntry] = {}
_scheduler: AsyncIOScheduler | None = None


def register_daily_job(name: str, fn: DailyJobFn, *, order: int = 100) -> None:
    """Register a daily post-status job (e.g. M4-BE rent_job at order=20)."""
    _daily_jobs[name] = _DailyJobEntry(name=name, order=order, fn=fn)


def register_cron_job(
    job_id: str,
    fn: CronJobFn,
    *,
    hour: int,
    minute: int,
) -> None:
    """Register an independent daily cron job (e.g. M7-BE cleanup_job)."""
    _cron_jobs[job_id] = _CronJobEntry(
        job_id=job_id,
        hour=hour,
        minute=minute,
        fn=fn,
    )


async def run_daily_jobs(as_of: date | None = None) -> dict[str, Any]:
    """Run status_job first, then all registered daily jobs in ascending order."""
    target_date = as_of or clock.today()
    status_summary = await run_status_transitions(target_date)

    ordered_hooks = sorted(
        _daily_jobs.values(),
        key=lambda entry: (entry.order, entry.name),
    )
    job_results: dict[str, Any] = {}
    for entry in ordered_hooks:
        result = await entry.fn(target_date)
        job_results[entry.name] = result

    return {
        "as_of": target_date.isoformat(),
        "status_transitions": {
            "activated_count": status_summary.activated_count,
            "ended_count": status_summary.ended_count,
            "activated_ids": status_summary.activated_ids,
            "ended_ids": status_summary.ended_ids,
        },
        "jobs": {
            k: (asdict(v) if hasattr(v, "__dataclass_fields__") else v)
            for k, v in job_results.items()
        },
    }


async def _scheduled_daily_runner() -> None:
    try:
        await run_daily_jobs()
    except Exception as exc:
        logger.exception("Scheduled daily job run failed", exc_info=exc)


def start_scheduler() -> AsyncIOScheduler:
    """Start the AsyncIOScheduler in TZ_BUSINESS (default Asia/Kolkata)."""
    global _scheduler
    if _scheduler is not None and _scheduler.running:
        return _scheduler

    settings = get_settings()
    tz = ZoneInfo(settings.tz_business)
    scheduler = AsyncIOScheduler(timezone=tz)

    # Daily status transitions + rent generation at 00:05 Asia/Kolkata
    scheduler.add_job(  # pyright: ignore[reportUnknownMemberType]
        _scheduled_daily_runner,
        trigger=CronTrigger(hour=0, minute=5, timezone=tz),
        id="daily_status_and_rent",
        replace_existing=True,
        misfire_grace_time=3600,
    )

    for entry in _cron_jobs.values():
        scheduler.add_job(  # pyright: ignore[reportUnknownMemberType]
            entry.fn,
            trigger=CronTrigger(hour=entry.hour, minute=entry.minute, timezone=tz),
            id=entry.job_id,
            replace_existing=True,
            misfire_grace_time=3600,
        )

    scheduler.start()
    _scheduler = scheduler
    ordered_daily = sorted(_daily_jobs.values(), key=lambda x: (x.order, x.name))
    logger.info(
        "APScheduler started",
        extra={
            "timezone": settings.tz_business,
            "daily_hooks": [e.name for e in ordered_daily],
            "cron_jobs": list(_cron_jobs.keys()),
        },
    )
    return scheduler


def stop_scheduler() -> None:
    """Shutdown the AsyncIOScheduler if running."""
    global _scheduler
    if _scheduler is not None:
        if _scheduler.running:
            _scheduler.shutdown(wait=False)
        _scheduler = None
        logger.info("APScheduler stopped")


def get_scheduler() -> AsyncIOScheduler | None:
    """Return active scheduler instance, if started."""
    return _scheduler
