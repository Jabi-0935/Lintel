# pyright: strict
"""Daily tenancy status transitions job (P3-BE-06, P6-BE-04)."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date

from pymongo.errors import DuplicateKeyError

from app.core import clock
from app.core.db import transaction
from app.core.logging import get_logger
from app.domain.rent import LastPeriodMode
from app.modules.audit import service as audit_service
from app.modules.tenancies.models import Tenancy, TenancyStatus
from app.modules.tenancies.service import invoke_on_tenancy_ended, tenancy_snapshot

logger = get_logger(__name__)


def _empty_id_list() -> list[str]:
    return []


@dataclass(frozen=True, slots=True)
class StatusTransitionSummary:
    """Counts and IDs transitioned in a single status_job run."""

    as_of: date
    activated_count: int
    ended_count: int
    activated_ids: list[str] = field(default_factory=_empty_id_list)
    ended_ids: list[str] = field(default_factory=_empty_id_list)


async def run_status_transitions(
    as_of: date | None = None,
) -> StatusTransitionSummary:
    """Promote upcoming->active on start_date and active->ended on scheduled end_date.

    Must run BEFORE daily rent generation so tenancies starting today are active
    before billing and tenancies ending on/before today are closed before billing.
    """
    target_date = as_of or clock.today()
    activated_ids: list[str] = []
    ended_ids: list[str] = []

    # 1. Transition scheduled active -> ended FIRST so back-to-back upcoming
    #    tenancies on the same unit can be promoted cleanly on catch-up runs.
    ending_candidates = await Tenancy.find(
        Tenancy.status == TenancyStatus.ACTIVE,
        {"end_date": {"$ne": None, "$lte": target_date}},
        {"archived_at": None},
    ).to_list()

    for candidate in ending_candidates:
        if candidate.id is None:
            continue
        async with transaction() as session:
            locked = await Tenancy.find_one(
                Tenancy.id == candidate.id,
                Tenancy.owner_id == candidate.owner_id,
                session=session,
            )
            if (
                locked is None
                or locked.archived_at is not None
                or locked.status != TenancyStatus.ACTIVE
                or locked.end_date is None
                or locked.end_date > target_date
            ):
                continue
            before = tenancy_snapshot(locked)
            locked.status = TenancyStatus.ENDED
            await locked.replace(session=session)
            assert locked.id is not None
            await audit_service.record(
                owner_id=locked.owner_id,
                actor_id=locked.owner_id,
                entity_type="tenancy",
                entity_id=locked.id,
                action="update",
                before=before,
                after=tenancy_snapshot(locked),
                session=session,
            )
            await invoke_on_tenancy_ended(
                locked,
                locked.pending_last_period_mode or LastPeriodMode.PRORATED,
                session,
            )
            ended_ids.append(str(locked.id))

    # 2. Promote upcoming -> active where start_date <= target_date
    upcoming_candidates = await Tenancy.find(
        Tenancy.status == TenancyStatus.UPCOMING,
        Tenancy.start_date <= target_date,
        {"archived_at": None},
    ).to_list()

    for candidate in upcoming_candidates:
        if candidate.id is None:
            continue
        try:
            async with transaction() as session:
                locked = await Tenancy.find_one(
                    Tenancy.id == candidate.id,
                    Tenancy.owner_id == candidate.owner_id,
                    session=session,
                )
                if (
                    locked is None
                    or locked.archived_at is not None
                    or locked.status != TenancyStatus.UPCOMING
                    or locked.start_date > target_date
                ):
                    continue
                before = tenancy_snapshot(locked)
                locked.status = TenancyStatus.ACTIVE
                await locked.replace(session=session)
                assert locked.id is not None
                await audit_service.record(
                    owner_id=locked.owner_id,
                    actor_id=locked.owner_id,
                    entity_type="tenancy",
                    entity_id=locked.id,
                    action="update",
                    before=before,
                    after=tenancy_snapshot(locked),
                    session=session,
                )
                activated_ids.append(str(locked.id))
        except DuplicateKeyError:
            logger.warning(
                "Skipped upcoming->active promotion due to active unit conflict",
                extra={
                    "tenancy_id": str(candidate.id),
                    "unit_id": str(candidate.unit_id),
                },
            )

    summary = StatusTransitionSummary(
        as_of=target_date,
        activated_count=len(activated_ids),
        ended_count=len(ended_ids),
        activated_ids=activated_ids,
        ended_ids=ended_ids,
    )
    logger.info(
        "Tenancy status transition job completed",
        extra={
            "as_of": target_date.isoformat(),
            "activated_count": summary.activated_count,
            "ended_count": summary.ended_count,
        },
    )
    return summary
