# pyright: strict
"""Tenancies service layer (lifecycle, overlap guards, revisions, hooks, audit)."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable, Sequence
from datetime import date, datetime, timedelta
from typing import Any, Protocol

from beanie import PydanticObjectId
from motor.motor_asyncio import AsyncIOMotorClientSession
from pymongo.errors import DuplicateKeyError

from app.core import clock
from app.core.db import get_current_session, transaction
from app.core.errors import DomainError, ErrorCode
from app.core.pagination import DEFAULT_PAGE_LIMIT, PageResult, paginate
from app.domain.periods import first_period, next_period, period_for
from app.domain.rent import (
    LastPeriodMode,
    Revision,
    rent_charge_amount,
    rent_for_period,
)
from app.modules.audit import service as audit_service
from app.modules.properties import service as properties_service
from app.modules.tenancies.models import (
    EmbeddedDeposit,
    EmbeddedSettlement,
    PaymentMode,
    RentRevision,
    SettlementDeduction,
    Tenancy,
    TenancyStatus,
)
from app.modules.tenancies.schemas import (
    DepositRead,
    PeriodRead,
    RentRevisionCreate,
    RentRevisionRead,
    SettlementDeductionRead,
    SettlementRead,
    TenancyCreate,
    TenancyEndRequest,
    TenancyPreviewRequest,
    TenancyPreviewResponse,
    TenancyRead,
    TenancyTenantSummary,
    TenancyUnitSummary,
    TenancyUpdate,
)
from app.modules.tenants import service as tenants_service
from app.modules.units import service as units_service
from app.modules.units.schemas import CurrentTenancySummary

MAX_FUTURE_END_DAYS = 30

# ---------------------------------------------------------------------------
# Cross-module hook protocols for M4-BE (billing) and M6-BE (deposits)
# ---------------------------------------------------------------------------

OnTenancyCreatedHook = Callable[
    [Tenancy, AsyncIOMotorClientSession | None],
    Awaitable[None],
]
OnTenancyEndedHook = Callable[
    [Tenancy, LastPeriodMode, AsyncIOMotorClientSession | None],
    Awaitable[None],
]
HasGeneratedChargesChecker = Callable[
    [PydanticObjectId, PydanticObjectId, AsyncIOMotorClientSession | None],
    Awaitable[bool],
]
LatestRentPeriodEndChecker = Callable[
    [PydanticObjectId, PydanticObjectId, AsyncIOMotorClientSession | None],
    Awaitable[date | None],
]
SettlementRequiredChecker = Callable[
    [PydanticObjectId, PydanticObjectId, AsyncIOMotorClientSession | None],
    Awaitable[bool],
]


async def _default_on_tenancy_created(
    _tenancy: Tenancy,
    _session: AsyncIOMotorClientSession | None = None,
) -> None:
    return None


async def _default_on_tenancy_ended(
    _tenancy: Tenancy,
    _last_period_mode: LastPeriodMode,
    _session: AsyncIOMotorClientSession | None = None,
) -> None:
    return None


async def _default_has_generated_charges(
    _owner_id: PydanticObjectId,
    _tenancy_id: PydanticObjectId,
    _session: AsyncIOMotorClientSession | None = None,
) -> bool:
    return False


async def _default_latest_rent_period_end(
    _owner_id: PydanticObjectId,
    _tenancy_id: PydanticObjectId,
    _session: AsyncIOMotorClientSession | None = None,
) -> date | None:
    return None


async def _default_settlement_required(
    owner_id: PydanticObjectId,
    tenancy_id: PydanticObjectId,
    session: AsyncIOMotorClientSession | None = None,
) -> bool:
    tenancy = await Tenancy.find_one(
        Tenancy.id == tenancy_id,
        Tenancy.owner_id == owner_id,
        session=session,
    )
    if tenancy is None:
        return False
    return tenancy.deposit is not None and tenancy.deposit.received_on is not None


_on_tenancy_created: OnTenancyCreatedHook = _default_on_tenancy_created
_on_tenancy_ended: OnTenancyEndedHook = _default_on_tenancy_ended
_has_generated_charges: HasGeneratedChargesChecker = _default_has_generated_charges
_latest_rent_period_end: LatestRentPeriodEndChecker = _default_latest_rent_period_end
_settlement_required: SettlementRequiredChecker = _default_settlement_required


def register_on_tenancy_created(fn: OnTenancyCreatedHook | None) -> None:
    """Register callback invoked inside transaction after a tenancy is created."""
    global _on_tenancy_created
    _on_tenancy_created = fn or _default_on_tenancy_created


def register_on_tenancy_ended(fn: OnTenancyEndedHook | None) -> None:
    """Register callback invoked inside transaction when a tenancy ends."""
    global _on_tenancy_ended
    _on_tenancy_ended = fn or _default_on_tenancy_ended


def register_has_generated_charges_checker(
    fn: HasGeneratedChargesChecker | None,
) -> None:
    """Register callback checking whether any non-cancelled charge exists."""
    global _has_generated_charges
    _has_generated_charges = fn or _default_has_generated_charges


def register_latest_rent_period_end_checker(
    fn: LatestRentPeriodEndChecker | None,
) -> None:
    """Register callback returning latest non-cancelled rent period_end."""
    global _latest_rent_period_end
    _latest_rent_period_end = fn or _default_latest_rent_period_end


def register_settlement_required_checker(
    fn: SettlementRequiredChecker | None,
) -> None:
    """Register callback checking whether basic /end must defer to /settlement."""
    global _settlement_required
    _settlement_required = fn or _default_settlement_required


async def invoke_on_tenancy_ended(
    tenancy: Tenancy,
    last_period_mode: LastPeriodMode,
    session: AsyncIOMotorClientSession | None = None,
) -> None:
    """Invoke the registered tenancy-ended hook (used by status_job and /end)."""
    await _on_tenancy_ended(tenancy, last_period_mode, session)


# ---------------------------------------------------------------------------
# Internal & DTO helpers
# ---------------------------------------------------------------------------


def _dates_overlap(
    a_start: date,
    a_end: date | None,
    b_start: date,
    b_end: date | None,
) -> bool:
    """Return True if inclusive intervals [a_start, a_end] and [b_start, b_end] hit."""
    left_ok = a_end is None or b_start <= a_end
    right_ok = b_end is None or a_start <= b_end
    return left_ok and right_ok


def _to_domain_revisions(revisions: Sequence[RentRevision]) -> list[Revision]:
    return [
        Revision(
            effective_from=rev.effective_from,
            amount_paise=rev.amount_paise,
            reason=rev.reason,
        )
        for rev in revisions
    ]


def _resolve_current_and_next_rent(
    tenancy: Tenancy,
    *,
    as_of: date | None = None,
) -> tuple[int, RentRevisionRead | None]:
    biz_today = as_of or clock.today()
    revs = _to_domain_revisions(tenancy.rent_revisions)
    if tenancy.status == TenancyStatus.UPCOMING:
        lookup_date = tenancy.start_date
    elif tenancy.status == TenancyStatus.ENDED and tenancy.end_date is not None:
        lookup_date = max(tenancy.start_date, min(biz_today, tenancy.end_date))
    else:
        lookup_date = max(tenancy.start_date, biz_today)

    current_rent = rent_for_period(revs, lookup_date)

    next_rev_read: RentRevisionRead | None = None
    if tenancy.status != TenancyStatus.ENDED:
        anchor = max(biz_today, tenancy.start_date)
        future_revs = [
            rev for rev in tenancy.rent_revisions if rev.effective_from > anchor
        ]
        if future_revs:
            earliest = min(future_revs, key=lambda r: r.effective_from)
            next_rev_read = RentRevisionRead(
                effective_from=earliest.effective_from,
                amount_paise=earliest.amount_paise,
                reason=earliest.reason,
                created_at=earliest.created_at,
            )

    return current_rent, next_rev_read


def tenancy_snapshot(tenancy: Tenancy) -> dict[str, Any]:
    """Build an audit snapshot dictionary for a Tenancy."""
    return {
        "id": str(tenancy.id) if tenancy.id is not None else None,
        "unit_id": str(tenancy.unit_id),
        "tenant_id": str(tenancy.tenant_id),
        "status": tenancy.status.value,
        "start_date": tenancy.start_date.isoformat(),
        "end_date": tenancy.end_date.isoformat() if tenancy.end_date else None,
        "agreement_end_date": (
            tenancy.agreement_end_date.isoformat()
            if tenancy.agreement_end_date
            else None
        ),
        "billing_day": tenancy.billing_day,
        "grace_days": tenancy.grace_days,
        "first_period_mode": tenancy.first_period_mode.value,
        "pending_last_period_mode": (
            tenancy.pending_last_period_mode.value
            if tenancy.pending_last_period_mode
            else None
        ),
        "rent_revisions": [
            {
                "effective_from": rev.effective_from.isoformat(),
                "amount_paise": rev.amount_paise,
                "reason": rev.reason,
                "created_at": rev.created_at.isoformat(),
            }
            for rev in tenancy.rent_revisions
        ],
        "deposit": (
            tenancy.deposit.model_dump(mode="json") if tenancy.deposit else None
        ),
        "settlement": (
            tenancy.settlement.model_dump(mode="json") if tenancy.settlement else None
        ),
        "notes": tenancy.notes,
        "is_edited": tenancy.is_edited,
        "last_edited_at": (
            tenancy.last_edited_at.isoformat() if tenancy.last_edited_at else None
        ),
        "archived_at": (
            tenancy.archived_at.isoformat() if tenancy.archived_at else None
        ),
    }


def to_tenancy_read(
    tenancy: Tenancy,
    *,
    unit_summary: TenancyUnitSummary | None = None,
    tenant_summary: TenancyTenantSummary | None = None,
) -> TenancyRead:
    assert tenancy.id is not None
    current_rent, next_rev = _resolve_current_and_next_rent(tenancy)
    return TenancyRead(
        id=str(tenancy.id),
        owner_id=str(tenancy.owner_id),
        unit_id=str(tenancy.unit_id),
        tenant_id=str(tenancy.tenant_id),
        status=tenancy.status,
        start_date=tenancy.start_date,
        end_date=tenancy.end_date,
        agreement_end_date=tenancy.agreement_end_date,
        billing_day=tenancy.billing_day,
        grace_days=tenancy.grace_days,
        first_period_mode=tenancy.first_period_mode,
        rent_revisions=[
            RentRevisionRead(
                effective_from=rev.effective_from,
                amount_paise=rev.amount_paise,
                reason=rev.reason,
                created_at=rev.created_at,
            )
            for rev in tenancy.rent_revisions
        ],
        current_rent_paise=current_rent,
        next_revision=next_rev,
        deposit=(
            DepositRead(
                amount_paise=tenancy.deposit.amount_paise,
                received_on=tenancy.deposit.received_on,
                mode=tenancy.deposit.mode,
                notes=tenancy.deposit.notes,
            )
            if tenancy.deposit is not None
            else None
        ),
        settlement=(
            SettlementRead(
                deductions=[
                    SettlementDeductionRead(
                        reason=d.reason, amount_paise=d.amount_paise
                    )
                    for d in tenancy.settlement.deductions
                ],
                applied_to_dues_paise=tenancy.settlement.applied_to_dues_paise,
                refund_paise=tenancy.settlement.refund_paise,
                refunded_on=tenancy.settlement.refunded_on,
                mode=tenancy.settlement.mode,
                settled_at=tenancy.settlement.settled_at,
                notes=tenancy.settlement.notes,
            )
            if tenancy.settlement is not None
            else None
        ),
        unit_summary=unit_summary,
        tenant_summary=tenant_summary,
        notes=tenancy.notes,
        is_edited=tenancy.is_edited,
        last_edited_at=tenancy.last_edited_at,
        archived_at=tenancy.archived_at,
        created_at=tenancy.created_at,
        updated_at=tenancy.updated_at,
    )


async def _build_summaries(
    owner_id: PydanticObjectId,
    tenancies: Sequence[Tenancy],
    *,
    session: AsyncIOMotorClientSession | None = None,
) -> tuple[
    dict[PydanticObjectId, TenancyUnitSummary],
    dict[PydanticObjectId, TenancyTenantSummary],
]:
    if not tenancies:
        return {}, {}

    active_session = session or get_current_session()
    unit_ids = list(dict.fromkeys(t.unit_id for t in tenancies))
    tenant_ids = list(dict.fromkeys(t.tenant_id for t in tenancies))

    async def _safe_get_unit(uid: PydanticObjectId) -> Any:
        try:
            return await units_service.get_unit_or_404(
                owner_id, uid, include_archived=True, session=active_session
            )
        except DomainError:
            return None

    async def _safe_get_prop(pid: PydanticObjectId) -> Any:
        try:
            return await properties_service.get_property_or_404(
                owner_id, pid, include_archived=True, session=active_session
            )
        except DomainError:
            return None

    if active_session is not None:
        # Motor ClientSession must never be shared across concurrent tasks.
        tenants_map = await tenants_service.get_tenants_by_ids(
            owner_id, tenant_ids, session=active_session
        )
        unit_docs = [await _safe_get_unit(uid) for uid in unit_ids]
        valid_units = [u for u in unit_docs if u is not None and u.id is not None]
        prop_ids = list(dict.fromkeys(u.property_id for u in valid_units))
        prop_docs = [await _safe_get_prop(pid) for pid in prop_ids]
    else:
        tenants_task = tenants_service.get_tenants_by_ids(owner_id, tenant_ids)
        units_list_task = asyncio.gather(*(_safe_get_unit(uid) for uid in unit_ids))
        tenants_map, unit_docs = await asyncio.gather(tenants_task, units_list_task)
        valid_units = [u for u in unit_docs if u is not None and u.id is not None]
        prop_ids = list(dict.fromkeys(u.property_id for u in valid_units))
        prop_docs = await asyncio.gather(*(_safe_get_prop(pid) for pid in prop_ids))

    prop_map = {p.id: p for p in prop_docs if p is not None and p.id is not None}

    unit_summaries: dict[PydanticObjectId, TenancyUnitSummary] = {}
    for unit in valid_units:
        assert unit.id is not None
        prop = prop_map.get(unit.property_id)
        unit_summaries[unit.id] = TenancyUnitSummary(
            id=str(unit.id),
            property_id=str(unit.property_id),
            property_name=prop.name if prop is not None else "",
            name=unit.name,
        )

    tenant_summaries: dict[PydanticObjectId, TenancyTenantSummary] = {}
    for tid, tenant in tenants_map.items():
        tenant_summaries[tid] = TenancyTenantSummary(
            id=str(tid),
            full_name=tenant.full_name,
            phone=tenant.phone,
        )

    return unit_summaries, tenant_summaries


async def _enrich_tenancies(
    owner_id: PydanticObjectId,
    tenancies: Sequence[Tenancy],
    *,
    session: AsyncIOMotorClientSession | None = None,
) -> list[TenancyRead]:
    unit_summaries, tenant_summaries = await _build_summaries(
        owner_id, tenancies, session=session
    )
    return [
        to_tenancy_read(
            t,
            unit_summary=unit_summaries.get(t.unit_id),
            tenant_summary=tenant_summaries.get(t.tenant_id),
        )
        for t in tenancies
    ]


class TenancyRecordLike(Protocol):
    """Structural protocol for Tenancy records consumed by sibling modules."""

    id: PydanticObjectId | None
    owner_id: PydanticObjectId
    unit_id: PydanticObjectId
    tenant_id: PydanticObjectId
    status: TenancyStatus
    start_date: date
    end_date: date | None
    agreement_end_date: date | None
    billing_day: int
    grace_days: int
    first_period_mode: Any
    rent_revisions: list[RentRevision]
    deposit: EmbeddedDeposit | None
    settlement: EmbeddedSettlement | None
    notes: str | None
    is_edited: bool
    last_edited_at: datetime | None
    archived_at: datetime | None


# ---------------------------------------------------------------------------
# Exported cross-module helpers (consumed by units, billing, bills, deposits)
# ---------------------------------------------------------------------------


async def get_tenancy_or_404(
    owner_id: PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    *,
    include_archived: bool = True,
    session: AsyncIOMotorClientSession | None = None,
) -> Tenancy:
    """Fetch an owner-scoped Tenancy or raise 404."""
    return await Tenancy.get_owned_or_404(
        owner_id,
        tenancy_id,
        include_archived=include_archived,
        session=session,
        not_found_message="Tenancy not found",
    )


async def tenancy_owned_exists(
    owner_id: PydanticObjectId,
    tenancy_id: PydanticObjectId,
    *,
    session: AsyncIOMotorClientSession | None = None,
) -> bool:
    """Return True if a Tenancy with `tenancy_id` exists for `owner_id`."""
    count = await Tenancy.find_owned(
        owner_id,
        Tenancy.id == tenancy_id,
        include_archived=True,
        session=session,
    ).count()
    return count > 0


async def list_active_tenancies(
    owner_id: PydanticObjectId | None = None,
    *,
    session: AsyncIOMotorClientSession | None = None,
) -> list[Tenancy]:
    """Return all non-archived active tenancies (optionally scoped to one owner)."""
    if owner_id is not None:
        return await Tenancy.find_owned(
            owner_id,
            Tenancy.status == TenancyStatus.ACTIVE,
            include_archived=False,
            session=session,
        ).to_list()
    return await Tenancy.find(
        Tenancy.status == TenancyStatus.ACTIVE,
        {"archived_at": None},
        session=session,
    ).to_list()


async def list_tenancies_overlapping_period(
    owner_id: PydanticObjectId,
    unit_ids: Sequence[PydanticObjectId],
    period_start: date,
    period_end: date,
    *,
    session: AsyncIOMotorClientSession | None = None,
) -> list[Tenancy]:
    """Return owner-scoped non-archived tenancies active in [period_start, end]."""
    ids = list(dict.fromkeys(unit_ids))
    if not ids:
        return []
    candidates = await Tenancy.find_owned(
        owner_id,
        {"unit_id": {"$in": ids}},
        {"status": {"$in": [TenancyStatus.ACTIVE.value, TenancyStatus.ENDED.value]}},
        {"start_date": {"$lte": period_end}},
        include_archived=False,
        session=session,
    ).to_list()
    return [
        t
        for t in candidates
        if _dates_overlap(t.start_date, t.end_date, period_start, period_end)
    ]


async def active_tenancy_map(
    owner_id: PydanticObjectId,
    unit_ids: Sequence[PydanticObjectId],
) -> dict[PydanticObjectId, CurrentTenancySummary]:
    """Return active tenancy summaries keyed by unit_id (wired into units.service)."""
    ids = list(dict.fromkeys(unit_ids))
    if not ids:
        return {}
    tenancies = await Tenancy.find_owned(
        owner_id,
        Tenancy.status == TenancyStatus.ACTIVE,
        {"unit_id": {"$in": ids}},
        include_archived=False,
    ).to_list()
    if not tenancies:
        return {}
    tenants_map = await tenants_service.get_tenants_by_ids(
        owner_id, [t.tenant_id for t in tenancies]
    )
    today_date = clock.today()
    result: dict[PydanticObjectId, CurrentTenancySummary] = {}
    for tenancy in tenancies:
        assert tenancy.id is not None
        tenant = tenants_map.get(tenancy.tenant_id)
        tenant_name = tenant.full_name if tenant is not None else "Tenant"
        current_rent = rent_for_period(
            _to_domain_revisions(tenancy.rent_revisions),
            max(tenancy.start_date, today_date),
        )
        result[tenancy.unit_id] = CurrentTenancySummary(
            tenancy_id=str(tenancy.id),
            tenant_name=tenant_name,
            agreed_rent_paise=current_rent,
        )
    return result


async def has_active_tenancy_for_units(
    owner_id: PydanticObjectId,
    unit_ids: Sequence[PydanticObjectId],
) -> bool:
    """Return True if any given unit currently has an active tenancy."""
    ids = list(dict.fromkeys(unit_ids))
    if not ids:
        return False
    count = await Tenancy.find_owned(
        owner_id,
        Tenancy.status == TenancyStatus.ACTIVE,
        {"unit_id": {"$in": ids}},
        include_archived=False,
    ).count()
    return count > 0


async def has_any_tenancy_for_unit(
    owner_id: PydanticObjectId,
    unit_id: PydanticObjectId,
    session: AsyncIOMotorClientSession | None = None,
) -> bool:
    """Return True if unit has ever been referenced by any tenancy."""
    count = await Tenancy.find_owned(
        owner_id,
        Tenancy.unit_id == unit_id,
        include_archived=True,
        session=session,
    ).count()
    return count > 0


async def has_any_tenancy_for_tenant(
    owner_id: PydanticObjectId,
    tenant_id: PydanticObjectId,
    session: AsyncIOMotorClientSession | None = None,
) -> bool:
    """Return True if tenant has ever been referenced by any tenancy."""
    count = await Tenancy.find_owned(
        owner_id,
        Tenancy.tenant_id == tenant_id,
        include_archived=True,
        session=session,
    ).count()
    return count > 0


async def set_deposit(
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    *,
    amount_paise: int,
    received_on: date | None = None,
    mode: PaymentMode | None = None,
    notes: str | None = None,
    session: AsyncIOMotorClientSession | None = None,
) -> Tenancy:
    """Update or record a security deposit on a tenancy (exported for M6-BE)."""

    async def _apply(active_session: AsyncIOMotorClientSession) -> Tenancy:
        tenancy = await get_tenancy_or_404(
            owner_id, tenancy_id, include_archived=True, session=active_session
        )
        assert tenancy.id is not None
        if tenancy.settlement is not None or tenancy.status == TenancyStatus.ENDED:
            raise DomainError(
                409,
                ErrorCode.DEPOSIT_ALREADY_SETTLED,
                "Deposit cannot be modified after tenancy settlement or move-out.",
                details={"tenancy_id": str(tenancy.id)},
            )
        before = tenancy_snapshot(tenancy)
        tenancy.deposit = EmbeddedDeposit(
            amount_paise=amount_paise,
            received_on=received_on,
            mode=mode,
            notes=notes,
        )
        tenancy.is_edited = True
        tenancy.last_edited_at = clock.now_utc()
        await tenancy.replace(session=active_session)
        after = tenancy_snapshot(tenancy)
        if before != after:
            await audit_service.record(
                owner_id=owner_id,
                actor_id=actor_id,
                entity_type="tenancy",
                entity_id=tenancy.id,
                action="update",
                before=before,
                after=after,
                session=active_session,
            )
        return tenancy

    if session is not None:
        return await _apply(session)
    async with transaction() as new_session:
        return await _apply(new_session)


async def set_settlement_and_end(
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    *,
    end_date: date,
    deductions: list[SettlementDeduction],
    applied_to_dues_paise: int,
    refund_paise: int,
    refunded_on: date | None = None,
    mode: PaymentMode | None = None,
    notes: str | None = None,
    session: AsyncIOMotorClientSession | None = None,
) -> Tenancy:
    """Persist move-out settlement and transition tenancy to ended (M6-BE helper)."""

    async def _apply(active_session: AsyncIOMotorClientSession) -> Tenancy:
        tenancy = await get_tenancy_or_404(
            owner_id, tenancy_id, include_archived=True, session=active_session
        )
        assert tenancy.id is not None
        if tenancy.settlement is not None:
            raise DomainError(
                409,
                ErrorCode.DEPOSIT_ALREADY_SETTLED,
                "Tenancy has already been settled.",
                details={"tenancy_id": str(tenancy.id)},
            )
        if end_date < tenancy.start_date:
            raise DomainError(
                422,
                ErrorCode.SETTLEMENT_INVALID,
                "end_date cannot be before tenancy start_date.",
                details={"field": "end_date"},
            )
        if end_date > clock.today() + timedelta(days=MAX_FUTURE_END_DAYS):
            raise DomainError(
                422,
                ErrorCode.SETTLEMENT_INVALID,
                f"end_date cannot be more than {MAX_FUTURE_END_DAYS} "
                "days in the future.",
                details={"field": "end_date"},
            )

        before = tenancy_snapshot(tenancy)
        tenancy.end_date = end_date
        tenancy.status = TenancyStatus.ENDED
        tenancy.settlement = EmbeddedSettlement(
            deductions=deductions,
            applied_to_dues_paise=applied_to_dues_paise,
            refund_paise=refund_paise,
            refunded_on=refunded_on,
            mode=mode,
            settled_at=clock.now_utc(),
            notes=notes,
        )
        tenancy.is_edited = True
        tenancy.last_edited_at = clock.now_utc()
        await tenancy.replace(session=active_session)
        await audit_service.record(
            owner_id=owner_id,
            actor_id=actor_id,
            entity_type="tenancy",
            entity_id=tenancy.id,
            action="settle",
            before=before,
            after=tenancy_snapshot(tenancy),
            session=active_session,
        )
        return tenancy

    if session is not None:
        return await _apply(session)
    async with transaction() as new_session:
        return await _apply(new_session)


async def transition_tenancy_ended(
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    *,
    end_date: date,
    last_period_mode: LastPeriodMode | None = None,
    invoke_hook: bool = True,
    session: AsyncIOMotorClientSession | None = None,
) -> Tenancy:
    """Transition a tenancy to ENDED immediately (exported helper for M6-BE)."""

    async def _apply(active_session: AsyncIOMotorClientSession) -> Tenancy:
        tenancy = await get_tenancy_or_404(
            owner_id, tenancy_id, include_archived=True, session=active_session
        )
        assert tenancy.id is not None
        if tenancy.status == TenancyStatus.ENDED:
            raise DomainError(
                409,
                ErrorCode.CONFLICT,
                "Tenancy is already ended.",
                details={"tenancy_id": str(tenancy.id)},
            )
        if end_date < tenancy.start_date:
            raise DomainError(
                422,
                ErrorCode.VALIDATION_ERROR,
                "end_date cannot be before start_date.",
                details={"field": "end_date"},
            )
        before = tenancy_snapshot(tenancy)
        tenancy.end_date = end_date
        tenancy.status = TenancyStatus.ENDED
        if last_period_mode is not None:
            tenancy.pending_last_period_mode = last_period_mode
        tenancy.is_edited = True
        tenancy.last_edited_at = clock.now_utc()
        await tenancy.replace(session=active_session)
        await audit_service.record(
            owner_id=owner_id,
            actor_id=actor_id,
            entity_type="tenancy",
            entity_id=tenancy.id,
            action="update",
            before=before,
            after=tenancy_snapshot(tenancy),
            session=active_session,
        )
        if invoke_hook:
            await invoke_on_tenancy_ended(
                tenancy,
                last_period_mode or LastPeriodMode.PRORATED,
                active_session,
            )
        return tenancy

    if session is not None:
        return await _apply(session)
    async with transaction() as new_session:
        return await _apply(new_session)


# ---------------------------------------------------------------------------
# Tenancy Preview, CRUD, Revisions, End, History
# ---------------------------------------------------------------------------


def preview_tenancy_periods(payload: TenancyPreviewRequest) -> TenancyPreviewResponse:
    """Compute first period, first charge, and next 3 periods via domain math."""
    fp = first_period(
        payload.start_date,
        payload.billing_day,
        payload.first_period_mode,
    )
    containing_full = period_for(payload.billing_day, payload.start_date)
    first_charge = rent_charge_amount(
        fp,
        containing_full.days,
        payload.rent_paise,
        payload.first_period_mode,
    )
    p1 = next_period(fp)
    p2 = next_period(p1)
    p3 = next_period(p2)
    return TenancyPreviewResponse(
        first_period=PeriodRead(
            start=fp.start,
            end=fp.end,
            days=fp.days,
            is_stub=fp.is_stub,
        ),
        first_charge_paise=first_charge,
        next_periods=[
            PeriodRead(start=p.start, end=p.end, days=p.days, is_stub=p.is_stub)
            for p in (p1, p2, p3)
        ],
    )


async def list_tenancies(
    *,
    owner_id: PydanticObjectId,
    status_filter: TenancyStatus | None = None,
    unit_id: str | None = None,
    tenant_id: str | None = None,
    include_archived: bool = False,
    limit: int = DEFAULT_PAGE_LIMIT,
    cursor: str | None = None,
) -> tuple[list[TenancyRead], str | None]:
    """List owner-scoped tenancies newest first with unit & tenant summaries."""
    criteria: list[Any] = []
    if status_filter is not None:
        criteria.append(Tenancy.status == status_filter)
    if unit_id is not None:
        try:
            unit_oid = PydanticObjectId(unit_id)
        except Exception as exc:
            raise DomainError(
                422,
                ErrorCode.VALIDATION_ERROR,
                "Invalid unit_id",
                details={"field": "unit_id"},
            ) from exc
        criteria.append(Tenancy.unit_id == unit_oid)
    if tenant_id is not None:
        try:
            tenant_oid = PydanticObjectId(tenant_id)
        except Exception as exc:
            raise DomainError(
                422,
                ErrorCode.VALIDATION_ERROR,
                "Invalid tenant_id",
                details={"field": "tenant_id"},
            ) from exc
        criteria.append(Tenancy.tenant_id == tenant_oid)

    query = Tenancy.find_owned(
        owner_id,
        *criteria,
        include_archived=include_archived,
    )
    page: PageResult[Tenancy] = await paginate(
        query,
        limit=limit,
        cursor=cursor,
        sort=[("start_date", -1), ("_id", -1)],
    )
    items = await _enrich_tenancies(owner_id, page.items)
    return items, page.next_cursor


async def list_unit_tenancies(
    *,
    owner_id: PydanticObjectId,
    unit_id: str,
    limit: int = DEFAULT_PAGE_LIMIT,
    cursor: str | None = None,
) -> tuple[list[TenancyRead], str | None]:
    """List tenancy history for a unit (newest first); 404 if missing."""
    unit = await units_service.get_unit_or_404(owner_id, unit_id, include_archived=True)
    assert unit.id is not None
    return await list_tenancies(
        owner_id=owner_id,
        unit_id=str(unit.id),
        include_archived=True,
        limit=limit,
        cursor=cursor,
    )


async def list_tenant_tenancies(
    *,
    owner_id: PydanticObjectId,
    tenant_id: str,
    limit: int = DEFAULT_PAGE_LIMIT,
    cursor: str | None = None,
) -> tuple[list[TenancyRead], str | None]:
    """List tenancy history for a tenant (newest first); 404 if missing."""
    tenant = await tenants_service.get_tenant_or_404(
        owner_id, tenant_id, include_archived=True
    )
    assert tenant.id is not None
    return await list_tenancies(
        owner_id=owner_id,
        tenant_id=str(tenant.id),
        include_archived=True,
        limit=limit,
        cursor=cursor,
    )


async def create_tenancy(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    payload: TenancyCreate,
) -> TenancyRead:
    """Create a tenancy with ownership, active/overlap checks, and billing hooks."""
    unit = await units_service.get_unit_or_404(
        owner_id, payload.unit_id, include_archived=True
    )
    assert unit.id is not None
    if unit.archived_at is not None or await properties_service.is_property_archived(
        owner_id, unit.property_id
    ):
        raise DomainError(
            409,
            ErrorCode.CONFLICT,
            "Cannot create tenancy for an archived unit or property.",
            details={"unit_id": str(unit.id)},
        )
    if unit.under_maintenance:
        raise DomainError(
            409,
            ErrorCode.CONFLICT,
            "Cannot create tenancy while unit is under maintenance.",
            details={"unit_id": str(unit.id)},
        )

    tenant = await tenants_service.get_tenant_or_404(
        owner_id, payload.tenant_id, include_archived=True
    )
    assert tenant.id is not None
    if tenant.archived_at is not None:
        raise DomainError(
            409,
            ErrorCode.CONFLICT,
            "Cannot create tenancy for an archived tenant.",
            details={"tenant_id": str(tenant.id)},
        )

    biz_today = clock.today()
    initial_status = (
        TenancyStatus.UPCOMING
        if payload.start_date > biz_today
        else TenancyStatus.ACTIVE
    )
    created_ts = clock.now_utc()
    deposit_obj = (
        EmbeddedDeposit(amount_paise=payload.deposit_amount_paise)
        if payload.deposit_amount_paise is not None and payload.deposit_amount_paise > 0
        else None
    )

    tenancy = Tenancy(
        owner_id=owner_id,
        unit_id=unit.id,
        tenant_id=tenant.id,
        status=initial_status,
        start_date=payload.start_date,
        agreement_end_date=payload.agreement_end_date,
        billing_day=payload.billing_day,
        grace_days=payload.grace_days,
        first_period_mode=payload.first_period_mode,
        rent_revisions=[
            RentRevision(
                effective_from=payload.start_date,
                amount_paise=payload.agreed_rent_paise,
                reason="Initial agreed rent",
                created_at=created_ts,
            )
        ],
        deposit=deposit_obj,
        notes=payload.notes,
    )

    try:
        async with transaction() as session:
            existing_on_unit = await Tenancy.find_owned(
                owner_id,
                Tenancy.unit_id == unit.id,
                include_archived=False,
                session=session,
            ).to_list()

            if initial_status == TenancyStatus.ACTIVE:
                for existing in existing_on_unit:
                    if existing.status == TenancyStatus.ACTIVE:
                        raise DomainError(
                            409,
                            ErrorCode.UNIT_HAS_ACTIVE_TENANCY,
                            "Unit already has an active tenancy.",
                            details={"unit_id": str(unit.id)},
                        )

            for existing in existing_on_unit:
                if _dates_overlap(
                    existing.start_date,
                    existing.end_date,
                    payload.start_date,
                    None,
                ):
                    raise DomainError(
                        409,
                        ErrorCode.TENANCY_DATES_OVERLAP,
                        "Tenancy dates overlap with an existing tenancy on this unit.",
                        details={
                            "unit_id": str(unit.id),
                            "conflicting_tenancy_id": str(existing.id),
                        },
                    )

            await tenancy.insert(session=session)
            assert tenancy.id is not None
            await audit_service.record(
                owner_id=owner_id,
                actor_id=actor_id,
                entity_type="tenancy",
                entity_id=tenancy.id,
                action="create",
                before=None,
                after=tenancy_snapshot(tenancy),
                session=session,
            )
            await _on_tenancy_created(tenancy, session)
    except DuplicateKeyError as exc:
        raise DomainError(
            409,
            ErrorCode.UNIT_HAS_ACTIVE_TENANCY,
            "Unit already has an active tenancy.",
            details={"unit_id": str(unit.id)},
        ) from exc

    enriched = await _enrich_tenancies(owner_id, [tenancy])
    return enriched[0]


async def get_tenancy_detail(
    *,
    owner_id: PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    session: AsyncIOMotorClientSession | None = None,
) -> TenancyRead:
    tenancy = await get_tenancy_or_404(
        owner_id, tenancy_id, include_archived=True, session=session
    )
    enriched = await _enrich_tenancies(owner_id, [tenancy], session=session)
    return enriched[0]


async def update_tenancy(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    payload: TenancyUpdate,
) -> TenancyRead:
    """Update editable tenancy fields (billing_day locked once charges exist)."""
    non_nullable = ("billing_day", "grace_days")
    null_violations = [
        {"loc": f"body.{field}", "msg": f"{field} cannot be null"}
        for field in non_nullable
        if field in payload.model_fields_set and getattr(payload, field) is None
    ]
    if null_violations:
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "Validation failed",
            details={"fields": null_violations},
        )

    async with transaction() as session:
        tenancy = await get_tenancy_or_404(
            owner_id, tenancy_id, include_archived=True, session=session
        )
        assert tenancy.id is not None
        before = tenancy_snapshot(tenancy)

        if (
            "billing_day" in payload.model_fields_set
            and payload.billing_day is not None
            and payload.billing_day != tenancy.billing_day
        ):
            if tenancy.status == TenancyStatus.ENDED or await _has_generated_charges(
                owner_id, tenancy.id, session
            ):
                raise DomainError(
                    409,
                    ErrorCode.BILLING_DAY_LOCKED,
                    "billing_day cannot be changed after charges have been generated.",
                    details={"field": "billing_day"},
                )
            tenancy.billing_day = payload.billing_day

        if payload.grace_days is not None:
            tenancy.grace_days = payload.grace_days

        if "notes" in payload.model_fields_set:
            tenancy.notes = payload.notes

        if "agreement_end_date" in payload.model_fields_set:
            if (
                payload.agreement_end_date is not None
                and payload.agreement_end_date < tenancy.start_date
            ):
                raise DomainError(
                    422,
                    ErrorCode.VALIDATION_ERROR,
                    "agreement_end_date must be on or after start_date",
                    details={"field": "agreement_end_date"},
                )
            tenancy.agreement_end_date = payload.agreement_end_date

        after_candidate = tenancy_snapshot(tenancy)
        if before != after_candidate:
            tenancy.is_edited = True
            tenancy.last_edited_at = clock.now_utc()
            await tenancy.replace(session=session)
            await audit_service.record(
                owner_id=owner_id,
                actor_id=actor_id,
                entity_type="tenancy",
                entity_id=tenancy.id,
                action="update",
                before=before,
                after=tenancy_snapshot(tenancy),
                session=session,
            )

    enriched = await _enrich_tenancies(owner_id, [tenancy])
    return enriched[0]


async def add_rent_revision(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    payload: RentRevisionCreate,
) -> TenancyRead:
    """Append a strictly increasing dated rent revision to a tenancy."""
    async with transaction() as session:
        tenancy = await get_tenancy_or_404(
            owner_id, tenancy_id, include_archived=True, session=session
        )
        assert tenancy.id is not None
        if tenancy.status == TenancyStatus.ENDED:
            raise DomainError(
                409,
                ErrorCode.RENT_REVISION_INVALID,
                "Cannot add a rent revision to an ended tenancy.",
                details={"tenancy_id": str(tenancy.id)},
            )
        if payload.effective_from < tenancy.start_date:
            raise DomainError(
                422,
                ErrorCode.RENT_REVISION_INVALID,
                "effective_from must be on or after tenancy start_date.",
                details={"field": "effective_from"},
            )
        latest_existing = max(r.effective_from for r in tenancy.rent_revisions)
        if payload.effective_from <= latest_existing:
            raise DomainError(
                422,
                ErrorCode.RENT_REVISION_INVALID,
                "effective_from must be strictly greater than existing rent revisions.",
                details={
                    "field": "effective_from",
                    "latest_effective_from": latest_existing.isoformat(),
                },
            )

        latest_period_end = await _latest_rent_period_end(owner_id, tenancy.id, session)
        if (
            latest_period_end is not None
            and payload.effective_from <= latest_period_end
            and not payload.force
        ):
            raise DomainError(
                409,
                ErrorCode.RENT_REVISION_INVALID,
                "effective_from falls on or before already-generated rent periods; "
                "set force=true to confirm.",
                details={
                    "field": "effective_from",
                    "latest_generated_period_end": latest_period_end.isoformat(),
                },
            )

        before = tenancy_snapshot(tenancy)
        tenancy.rent_revisions.append(
            RentRevision(
                effective_from=payload.effective_from,
                amount_paise=payload.amount_paise,
                reason=payload.reason,
                created_at=clock.now_utc(),
            )
        )
        tenancy.is_edited = True
        tenancy.last_edited_at = clock.now_utc()
        await tenancy.replace(session=session)
        await audit_service.record(
            owner_id=owner_id,
            actor_id=actor_id,
            entity_type="tenancy",
            entity_id=tenancy.id,
            action="update",
            before=before,
            after=tenancy_snapshot(tenancy),
            session=session,
        )

    enriched = await _enrich_tenancies(owner_id, [tenancy])
    return enriched[0]


async def delete_rent_revision(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    index: int,
) -> TenancyRead:
    """Delete a future-dated, unused rent revision at `index`."""
    async with transaction() as session:
        tenancy = await get_tenancy_or_404(
            owner_id, tenancy_id, include_archived=True, session=session
        )
        assert tenancy.id is not None
        if tenancy.status == TenancyStatus.ENDED:
            raise DomainError(
                409,
                ErrorCode.RENT_REVISION_INVALID,
                "Cannot modify rent revisions on an ended tenancy.",
                details={"tenancy_id": str(tenancy.id)},
            )
        if index < 0 or index >= len(tenancy.rent_revisions):
            raise DomainError(404, ErrorCode.NOT_FOUND, "Rent revision not found")
        if index == 0:
            raise DomainError(
                422,
                ErrorCode.RENT_REVISION_INVALID,
                "Initial agreed rent revision cannot be deleted.",
                details={"index": index},
            )

        target = tenancy.rent_revisions[index]
        if target.effective_from <= clock.today():
            raise DomainError(
                422,
                ErrorCode.RENT_REVISION_INVALID,
                "Only future-dated rent revisions can be deleted.",
                details={"index": index},
            )
        latest_period_end = await _latest_rent_period_end(owner_id, tenancy.id, session)
        if latest_period_end is not None and target.effective_from <= latest_period_end:
            raise DomainError(
                409,
                ErrorCode.RENT_REVISION_INVALID,
                "Rent revision is already used by generated rent charges.",
                details={"index": index},
            )

        before = tenancy_snapshot(tenancy)
        tenancy.rent_revisions.pop(index)
        tenancy.is_edited = True
        tenancy.last_edited_at = clock.now_utc()
        await tenancy.replace(session=session)
        await audit_service.record(
            owner_id=owner_id,
            actor_id=actor_id,
            entity_type="tenancy",
            entity_id=tenancy.id,
            action="update",
            before=before,
            after=tenancy_snapshot(tenancy),
            session=session,
        )

    enriched = await _enrich_tenancies(owner_id, [tenancy])
    return enriched[0]


async def end_tenancy(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    payload: TenancyEndRequest,
) -> TenancyRead:
    """End a tenancy immediately or schedule move-out up to 30 days ahead."""
    async with transaction() as session:
        tenancy = await get_tenancy_or_404(
            owner_id, tenancy_id, include_archived=True, session=session
        )
        assert tenancy.id is not None

        if tenancy.status == TenancyStatus.ENDED:
            raise DomainError(
                409,
                ErrorCode.CONFLICT,
                "Tenancy has already ended.",
                details={"tenancy_id": str(tenancy.id)},
            )
        if payload.end_date < tenancy.start_date:
            raise DomainError(
                422,
                ErrorCode.VALIDATION_ERROR,
                "end_date cannot be before tenancy start_date.",
                details={"field": "end_date"},
            )
        biz_today = clock.today()
        if payload.end_date > biz_today + timedelta(days=MAX_FUTURE_END_DAYS):
            raise DomainError(
                422,
                ErrorCode.VALIDATION_ERROR,
                f"end_date cannot be more than {MAX_FUTURE_END_DAYS} "
                "days in the future.",
                details={"field": "end_date"},
            )

        if await _settlement_required(owner_id, tenancy.id, session):
            raise DomainError(
                409,
                ErrorCode.SETTLEMENT_INVALID,
                "Tenancy has a received deposit or open dues; "
                "complete move-out via /settlement.",
                details={"tenancy_id": str(tenancy.id)},
            )

        # Ensure end_date does not overlap any upcoming tenancy on the same unit
        other_tenancies = await Tenancy.find_owned(
            owner_id,
            Tenancy.unit_id == tenancy.unit_id,
            Tenancy.id != tenancy.id,
            include_archived=False,
            session=session,
        ).to_list()
        for other in other_tenancies:
            if _dates_overlap(
                other.start_date, other.end_date, tenancy.start_date, payload.end_date
            ):
                raise DomainError(
                    409,
                    ErrorCode.TENANCY_DATES_OVERLAP,
                    "End date overlaps with another tenancy on this unit.",
                    details={"conflicting_tenancy_id": str(other.id)},
                )

        before = tenancy_snapshot(tenancy)
        tenancy.end_date = payload.end_date
        tenancy.pending_last_period_mode = payload.last_period_mode
        tenancy.is_edited = True
        tenancy.last_edited_at = clock.now_utc()

        if payload.end_date <= biz_today:
            tenancy.status = TenancyStatus.ENDED
            await tenancy.replace(session=session)
            await audit_service.record(
                owner_id=owner_id,
                actor_id=actor_id,
                entity_type="tenancy",
                entity_id=tenancy.id,
                action="update",
                before=before,
                after=tenancy_snapshot(tenancy),
                session=session,
            )
            await invoke_on_tenancy_ended(tenancy, payload.last_period_mode, session)
        else:
            await tenancy.replace(session=session)
            await audit_service.record(
                owner_id=owner_id,
                actor_id=actor_id,
                entity_type="tenancy",
                entity_id=tenancy.id,
                action="update",
                before=before,
                after=tenancy_snapshot(tenancy),
                session=session,
            )

    enriched = await _enrich_tenancies(owner_id, [tenancy])
    return enriched[0]
