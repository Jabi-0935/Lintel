# pyright: strict
"""Billing service: charges, payments, allocation, rent generation, hooks, ledger."""

from __future__ import annotations

import asyncio
import calendar
import re
from collections import defaultdict
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import TYPE_CHECKING, Any

from beanie import PydanticObjectId
from beanie.odm.enums import SortDirection
from motor.motor_asyncio import AsyncIOMotorClientSession
from pymongo.errors import (
    ConnectionFailure,
    DuplicateKeyError,
    OperationFailure,
    PyMongoError,
)

from app.core import clock
from app.core.db import get_current_session, get_database, transaction
from app.core.errors import DomainError, ErrorCode
from app.core.pagination import (
    DEFAULT_PAGE_LIMIT,
    PageResult,
    clamp_limit,
    encode_cursor,
    paginate,
)
from app.domain.allocation import (
    AllocLine,
    OpenCharge,
    OpenPayment,
    allocate_fifo,
    reallocate_all,
    validate_manual_allocation,
)
from app.domain.dues import (
    ChargeStatus,
    charge_status,
    is_overdue,
)
from app.domain.dues import tenancy_balance as domain_tenancy_balance
from app.domain.periods import FirstPeriodMode, Period, period_for, periods_between
from app.domain.rent import (
    LastPeriodMode,
    Revision,
    last_period_adjustment,
    rent_charge_amount,
    rent_for_period,
)
from app.modules.audit import service as audit_service
from app.modules.billing.models import (
    Allocation,
    Charge,
    ChargeSource,
    ChargeType,
    Payment,
    PaymentMode,
)
from app.modules.billing.schemas import (
    MANUAL_CHARGE_TYPES,
    CancelRequest,
    ChargeAllocationRead,
    ChargeCreate,
    ChargeRead,
    ChargeUpdate,
    DuesSummaryRead,
    NextDueRead,
    PaymentAllocationRead,
    PaymentCreate,
    PaymentRead,
    PaymentUpdate,
    TenancyBalanceRead,
    TenancyLedgerRead,
    TimelineEntryRead,
)
from app.modules.documents import service as documents_service
from app.modules.tenancies import service as tenancies_service
from app.modules.tenancies.schemas import TenancyRead
from app.modules.units import service as units_service

if TYPE_CHECKING:
    from app.modules.tenancies.models import Tenancy

_PERIOD_YM_RE = re.compile(r"^(\d{4})-(0[1-9]|1[0-2])$")
_UTILITY_CHARGE_TYPES: frozenset[ChargeType] = frozenset(
    {ChargeType.ELECTRICITY, ChargeType.WATER, ChargeType.MUNICIPAL}
)


@dataclass(frozen=True, slots=True)
class BillChargeSpec:
    """Charge creation specification passed by M5-BE (utility bills)."""

    tenancy_id: PydanticObjectId
    charge_type: ChargeType
    label: str
    amount_paise: int
    due_date: date
    period_start: date | None = None
    period_end: date | None = None
    notes: str | None = None


@dataclass(frozen=True, slots=True)
class LastPeriodAdjustmentPreview:
    """Preview of last_period_adjustment for M6-BE settlement preview."""

    charge_id: str | None
    original_amount_paise: int
    adjusted_amount_paise: int
    delta_paise: int
    will_cancel: bool


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _parse_object_id(
    raw_id: str | PydanticObjectId, field_name: str
) -> PydanticObjectId:
    if isinstance(raw_id, PydanticObjectId):
        return raw_id
    try:
        return PydanticObjectId(str(raw_id))
    except Exception as exc:
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            f"Invalid {field_name}",
            details={"field": field_name},
        ) from exc


def _parse_period_ym(period: str) -> tuple[date, date]:
    match = _PERIOD_YM_RE.match(period.strip())
    if match is None:
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "period must be in YYYY-MM format",
            details={"field": "period"},
        )
    year = int(match.group(1))
    month = int(match.group(2))
    last_day = calendar.monthrange(year, month)[1]
    return date(year, month, 1), date(year, month, last_day)


def _is_transient_txn_error(exc: PyMongoError) -> bool:
    if isinstance(exc, (OperationFailure, ConnectionFailure)):
        return exc.has_error_label("TransientTransactionError") or exc.has_error_label(
            "UnknownTransactionCommitResult"
        )
    return False


async def _ensure_tenancy_lock(
    owner_id: PydanticObjectId,
    tenancy_id: PydanticObjectId,
) -> None:
    db = get_database()
    try:
        await db["tenancy_ledger_locks"].update_one(
            {"tenancy_id": tenancy_id},
            {
                "$setOnInsert": {
                    "tenancy_id": tenancy_id,
                    "owner_id": owner_id,
                    "version": 0,
                    "updated_at": clock.now_utc(),
                }
            },
            upsert=True,
        )
    except DuplicateKeyError:
        pass


async def _acquire_tenancy_lock(
    owner_id: PydanticObjectId,
    tenancy_id: PydanticObjectId,
    session: AsyncIOMotorClientSession,
) -> None:
    db = get_database()
    await db["tenancy_ledger_locks"].find_one_and_update(
        {"tenancy_id": tenancy_id, "owner_id": owner_id},
        {"$inc": {"version": 1}, "$set": {"updated_at": clock.now_utc()}},
        session=session,
    )


async def _run_tenancy_transaction[ResultT](
    owner_id: PydanticObjectId,
    tenancy_id: PydanticObjectId,
    fn: Callable[[AsyncIOMotorClientSession], Awaitable[ResultT]],
    *,
    session: AsyncIOMotorClientSession | None = None,
    max_attempts: int = 12,
) -> ResultT:
    """Serialize writes per tenancy using TenancyLedgerLock inside Mongo transaction."""
    await _ensure_tenancy_lock(owner_id, tenancy_id)
    active_session = session or get_current_session()
    if active_session is not None:
        await _acquire_tenancy_lock(owner_id, tenancy_id, active_session)
        return await fn(active_session)

    for attempt in range(1, max_attempts + 1):
        try:
            async with transaction() as new_session:
                await _acquire_tenancy_lock(owner_id, tenancy_id, new_session)
                return await fn(new_session)
        except PyMongoError as exc:
            if _is_transient_txn_error(exc) and attempt < max_attempts:
                await asyncio.sleep(0.01 * attempt)
                continue
            raise
    raise RuntimeError("Tenancy transaction retry loop exhausted unexpectedly")


def _charge_snapshot(ch: Charge) -> dict[str, Any]:
    return {
        "id": str(ch.id) if ch.id is not None else None,
        "tenancy_id": str(ch.tenancy_id),
        "unit_id": str(ch.unit_id) if ch.unit_id is not None else None,
        "tenant_id": str(ch.tenant_id) if ch.tenant_id is not None else None,
        "type": ch.type.value,
        "label": ch.label,
        "period_start": ch.period_start.isoformat() if ch.period_start else None,
        "period_end": ch.period_end.isoformat() if ch.period_end else None,
        "amount_paise": ch.amount_paise,
        "due_date": ch.due_date.isoformat(),
        "source": ch.source.value,
        "bill_id": str(ch.bill_id) if ch.bill_id is not None else None,
        "notes": ch.notes,
        "is_edited": ch.is_edited,
        "last_edited_at": ch.last_edited_at.isoformat() if ch.last_edited_at else None,
        "cancelled_at": ch.cancelled_at.isoformat() if ch.cancelled_at else None,
        "cancel_reason": ch.cancel_reason,
    }


def _payment_snapshot(p: Payment) -> dict[str, Any]:
    return {
        "id": str(p.id) if p.id is not None else None,
        "tenancy_id": str(p.tenancy_id),
        "tenant_id": str(p.tenant_id) if p.tenant_id is not None else None,
        "amount_paise": p.amount_paise,
        "paid_on": p.paid_on.isoformat(),
        "mode": p.mode.value,
        "reference": p.reference,
        "notes": p.notes,
        "proof_document_id": (
            str(p.proof_document_id) if p.proof_document_id is not None else None
        ),
        "status": p.status,
        "is_edited": p.is_edited,
        "last_edited_at": p.last_edited_at.isoformat() if p.last_edited_at else None,
        "cancelled_at": p.cancelled_at.isoformat() if p.cancelled_at else None,
        "cancel_reason": p.cancel_reason,
    }


# ---------------------------------------------------------------------------
# Allocation engine persistence helpers
# ---------------------------------------------------------------------------


def _to_open_charge(ch: Charge, allocated_paise: int = 0) -> OpenCharge:
    assert ch.id is not None
    return OpenCharge(
        charge_id=str(ch.id),
        due_date=ch.due_date,
        created_at=_ensure_utc(ch.created_at),
        amount_paise=ch.amount_paise,
        allocated_paise=allocated_paise,
        cancelled=ch.cancelled_at is not None,
    )


def _to_open_payment(p: Payment) -> OpenPayment:
    assert p.id is not None
    return OpenPayment(
        payment_id=str(p.id),
        paid_on=p.paid_on,
        created_at=_ensure_utc(p.created_at),
        amount_paise=p.amount_paise,
        cancelled=p.cancelled_at is not None,
    )


async def _run_reallocate_all(
    owner_id: PydanticObjectId,
    tenancy_id: PydanticObjectId,
    session: AsyncIOMotorClientSession,
) -> list[Allocation]:
    """Recompute all allocations for a tenancy deterministically inside transaction."""
    charges = await Charge.find_owned(
        owner_id,
        Charge.tenancy_id == tenancy_id,
        session=session,
    ).to_list()
    payments = await Payment.find_owned(
        owner_id,
        Payment.tenancy_id == tenancy_id,
        session=session,
    ).to_list()

    open_charges = [_to_open_charge(ch) for ch in charges]
    open_payments = [_to_open_payment(p) for p in payments]
    lines = reallocate_all(open_charges, open_payments)

    await Allocation.find(
        Allocation.owner_id == owner_id,
        Allocation.tenancy_id == tenancy_id,
        session=session,
    ).delete(session=session)

    if not lines:
        return []

    ts = clock.now_utc()
    docs = [
        Allocation(
            owner_id=owner_id,
            payment_id=PydanticObjectId(line.payment_id),
            charge_id=PydanticObjectId(line.charge_id),
            tenancy_id=tenancy_id,
            amount_paise=line.amount_paise,
            created_at=ts,
            updated_at=ts,
        )
        for line in lines
    ]
    await Allocation.insert_many(docs, session=session)
    return docs


async def _apply_available_credit_fifo(
    owner_id: PydanticObjectId,
    tenancy_id: PydanticObjectId,
    session: AsyncIOMotorClientSession,
) -> list[Allocation]:
    """Apply any existing unallocated payment credit FIFO to open charges."""
    charges = await Charge.find_owned(
        owner_id,
        Charge.tenancy_id == tenancy_id,
        {"cancelled_at": None},
        session=session,
    ).to_list()
    payments = await Payment.find_owned(
        owner_id,
        Payment.tenancy_id == tenancy_id,
        {"cancelled_at": None},
        session=session,
    ).to_list()
    if not charges or not payments:
        return []

    existing_allocs = await Allocation.find_owned(
        owner_id,
        Allocation.tenancy_id == tenancy_id,
        session=session,
    ).to_list()

    alloc_by_charge: dict[str, int] = defaultdict(int)
    alloc_by_payment: dict[str, int] = defaultdict(int)
    for alloc in existing_allocs:
        alloc_by_charge[str(alloc.charge_id)] += alloc.amount_paise
        alloc_by_payment[str(alloc.payment_id)] += alloc.amount_paise

    open_charges_by_id: dict[str, OpenCharge] = {}
    for ch in charges:
        assert ch.id is not None
        cid = str(ch.id)
        open_charges_by_id[cid] = _to_open_charge(
            ch, allocated_paise=alloc_by_charge.get(cid, 0)
        )

    ordered_payments = sorted(
        payments,
        key=lambda p: (p.paid_on, _ensure_utc(p.created_at), str(p.id)),
    )

    new_docs: list[Allocation] = []
    ts = clock.now_utc()
    for p in ordered_payments:
        assert p.id is not None
        pid = str(p.id)
        remaining_credit = p.amount_paise - alloc_by_payment.get(pid, 0)
        if remaining_credit <= 0:
            continue

        open_list = list(open_charges_by_id.values())
        lines = allocate_fifo(open_list, remaining_credit, payment_id=pid)
        for line in lines:
            prev = open_charges_by_id[line.charge_id]
            open_charges_by_id[line.charge_id] = OpenCharge(
                charge_id=prev.charge_id,
                due_date=prev.due_date,
                created_at=prev.created_at,
                amount_paise=prev.amount_paise,
                allocated_paise=prev.allocated_paise + line.amount_paise,
                cancelled=prev.cancelled,
            )
            new_docs.append(
                Allocation(
                    owner_id=owner_id,
                    payment_id=p.id,
                    charge_id=PydanticObjectId(line.charge_id),
                    tenancy_id=tenancy_id,
                    amount_paise=line.amount_paise,
                    created_at=ts,
                    updated_at=ts,
                )
            )

    if new_docs:
        await Allocation.insert_many(new_docs, session=session)
    return new_docs


# ---------------------------------------------------------------------------
# Read enrichment helpers
# ---------------------------------------------------------------------------


async def _fetch_tenancy_details_map(
    owner_id: PydanticObjectId,
    tenancy_ids: Sequence[PydanticObjectId],
    *,
    session: AsyncIOMotorClientSession | None = None,
) -> dict[PydanticObjectId, TenancyRead]:
    unique_ids = list(dict.fromkeys(tenancy_ids))
    if not unique_ids:
        return {}

    async def _safe_get(
        tid: PydanticObjectId,
    ) -> tuple[PydanticObjectId, TenancyRead | None]:
        try:
            detail = await tenancies_service.get_tenancy_detail(
                owner_id=owner_id, tenancy_id=tid
            )
            return tid, detail
        except DomainError:
            return tid, None

    active_session = session or get_current_session()
    if active_session is not None:
        result: dict[PydanticObjectId, TenancyRead] = {}
        for tid in unique_ids:
            fetched_tid, detail = await _safe_get(tid)
            if detail is not None:
                result[fetched_tid] = detail
        return result

    pairs = await asyncio.gather(*(_safe_get(tid) for tid in unique_ids))
    return {tid: detail for tid, detail in pairs if detail is not None}


async def _enrich_charges(
    owner_id: PydanticObjectId,
    charges: Sequence[Charge],
    *,
    as_of: date | None = None,
    tenancy_map: dict[PydanticObjectId, TenancyRead] | None = None,
    session: AsyncIOMotorClientSession | None = None,
) -> list[ChargeRead]:
    if not charges:
        return []

    target_date = as_of or clock.today()
    charge_ids = [ch.id for ch in charges if ch.id is not None]
    tenancy_ids = [ch.tenancy_id for ch in charges]
    active_session = session or get_current_session()

    if tenancy_map is None:
        if active_session is not None:
            resolved_t_map = await _fetch_tenancy_details_map(
                owner_id, tenancy_ids, session=active_session
            )
            allocs = await Allocation.find_owned(
                owner_id,
                {"charge_id": {"$in": charge_ids}},
                session=active_session,
            ).to_list()
        else:
            t_map_task = _fetch_tenancy_details_map(owner_id, tenancy_ids)
            allocs_task = Allocation.find_owned(
                owner_id,
                {"charge_id": {"$in": charge_ids}},
            ).to_list()
            resolved_t_map, allocs = await asyncio.gather(t_map_task, allocs_task)
    else:
        resolved_t_map = tenancy_map
        allocs = await Allocation.find_owned(
            owner_id,
            {"charge_id": {"$in": charge_ids}},
            session=active_session,
        ).to_list()

    payment_ids = list(dict.fromkeys(a.payment_id for a in allocs))
    payments_map: dict[PydanticObjectId, Payment] = {}
    if payment_ids:
        pay_docs = await Payment.find_owned(
            owner_id,
            {"_id": {"$in": payment_ids}},
            session=active_session,
        ).to_list()
        payments_map = {p.id: p for p in pay_docs if p.id is not None}

    allocs_by_charge: dict[PydanticObjectId, list[ChargeAllocationRead]] = defaultdict(
        list
    )
    for alloc in allocs:
        pay = payments_map.get(alloc.payment_id)
        if pay is None or pay.cancelled_at is not None:
            continue
        allocs_by_charge[alloc.charge_id].append(
            ChargeAllocationRead(
                payment_id=str(alloc.payment_id),
                amount_paise=alloc.amount_paise,
                paid_on=pay.paid_on,
                mode=pay.mode,
            )
        )

    results: list[ChargeRead] = []
    for ch in charges:
        assert ch.id is not None
        is_cancelled = ch.cancelled_at is not None
        ch_allocs = [] if is_cancelled else allocs_by_charge.get(ch.id, [])
        allocated_paise = sum(a.amount_paise for a in ch_allocs)
        st = charge_status(ch.amount_paise, allocated_paise, is_cancelled)
        outstanding_paise = (
            0 if is_cancelled else max(0, ch.amount_paise - allocated_paise)
        )

        t_detail = resolved_t_map.get(ch.tenancy_id)
        grace_days = t_detail.grace_days if t_detail is not None else 0
        overdue = is_overdue(ch.due_date, grace_days, target_date, st)

        unit_name = (
            t_detail.unit_summary.name
            if t_detail is not None and t_detail.unit_summary is not None
            else None
        )
        property_id = (
            t_detail.unit_summary.property_id
            if t_detail is not None and t_detail.unit_summary is not None
            else None
        )
        property_name = (
            t_detail.unit_summary.property_name
            if t_detail is not None and t_detail.unit_summary is not None
            else None
        )
        tenant_name = (
            t_detail.tenant_summary.full_name
            if t_detail is not None and t_detail.tenant_summary is not None
            else None
        )

        results.append(
            ChargeRead(
                id=str(ch.id),
                owner_id=str(ch.owner_id),
                tenancy_id=str(ch.tenancy_id),
                unit_id=str(ch.unit_id) if ch.unit_id is not None else None,
                tenant_id=str(ch.tenant_id) if ch.tenant_id is not None else None,
                type=ch.type,
                label=ch.label,
                period_start=ch.period_start,
                period_end=ch.period_end,
                amount_paise=ch.amount_paise,
                due_date=ch.due_date,
                source=ch.source,
                bill_id=str(ch.bill_id) if ch.bill_id is not None else None,
                notes=ch.notes,
                allocated_paise=allocated_paise,
                outstanding_paise=outstanding_paise,
                status=st,
                is_overdue=overdue,
                is_edited=ch.is_edited,
                last_edited_at=ch.last_edited_at,
                cancelled_at=ch.cancelled_at,
                cancel_reason=ch.cancel_reason,
                allocations=ch_allocs,
                unit_name=unit_name,
                tenant_name=tenant_name,
                property_id=property_id,
                property_name=property_name,
                created_at=ch.created_at,
                updated_at=ch.updated_at,
            )
        )
    return results


async def _enrich_payments(
    owner_id: PydanticObjectId,
    payments: Sequence[Payment],
    *,
    tenancy_map: dict[PydanticObjectId, TenancyRead] | None = None,
    session: AsyncIOMotorClientSession | None = None,
) -> list[PaymentRead]:
    if not payments:
        return []

    payment_ids = [p.id for p in payments if p.id is not None]
    tenancy_ids = [p.tenancy_id for p in payments]
    active_session = session or get_current_session()

    if tenancy_map is None:
        if active_session is not None:
            resolved_t_map = await _fetch_tenancy_details_map(
                owner_id, tenancy_ids, session=active_session
            )
            allocs = await Allocation.find_owned(
                owner_id,
                {"payment_id": {"$in": payment_ids}},
                session=active_session,
            ).to_list()
        else:
            t_map_task = _fetch_tenancy_details_map(owner_id, tenancy_ids)
            allocs_task = Allocation.find_owned(
                owner_id,
                {"payment_id": {"$in": payment_ids}},
            ).to_list()
            resolved_t_map, allocs = await asyncio.gather(t_map_task, allocs_task)
    else:
        resolved_t_map = tenancy_map
        allocs = await Allocation.find_owned(
            owner_id,
            {"payment_id": {"$in": payment_ids}},
            session=active_session,
        ).to_list()

    charge_ids = list(dict.fromkeys(a.charge_id for a in allocs))
    charges_map: dict[PydanticObjectId, Charge] = {}
    if charge_ids:
        ch_docs = await Charge.find_owned(
            owner_id,
            {"_id": {"$in": charge_ids}},
            session=active_session,
        ).to_list()
        charges_map = {ch.id: ch for ch in ch_docs if ch.id is not None}

    allocs_by_payment: dict[PydanticObjectId, list[PaymentAllocationRead]] = (
        defaultdict(list)
    )
    for alloc in allocs:
        ch = charges_map.get(alloc.charge_id)
        if ch is None or ch.cancelled_at is not None:
            continue
        allocs_by_payment[alloc.payment_id].append(
            PaymentAllocationRead(
                charge_id=str(alloc.charge_id),
                amount_paise=alloc.amount_paise,
                charge_label=ch.label,
                charge_type=ch.type,
                due_date=ch.due_date,
            )
        )

    results: list[PaymentRead] = []
    for p in payments:
        assert p.id is not None
        is_cancelled = p.cancelled_at is not None
        p_allocs = [] if is_cancelled else allocs_by_payment.get(p.id, [])
        allocated_paise = sum(a.amount_paise for a in p_allocs)
        unallocated_paise = (
            0 if is_cancelled else max(0, p.amount_paise - allocated_paise)
        )

        t_detail = resolved_t_map.get(p.tenancy_id)
        warnings: list[str] = []
        if t_detail is not None and p.paid_on < t_detail.start_date:
            warnings.append("paid_before_tenancy_start")

        unit_name = (
            t_detail.unit_summary.name
            if t_detail is not None and t_detail.unit_summary is not None
            else None
        )
        property_id = (
            t_detail.unit_summary.property_id
            if t_detail is not None and t_detail.unit_summary is not None
            else None
        )
        property_name = (
            t_detail.unit_summary.property_name
            if t_detail is not None and t_detail.unit_summary is not None
            else None
        )
        tenant_name = (
            t_detail.tenant_summary.full_name
            if t_detail is not None and t_detail.tenant_summary is not None
            else None
        )

        results.append(
            PaymentRead(
                id=str(p.id),
                owner_id=str(p.owner_id),
                tenancy_id=str(p.tenancy_id),
                tenant_id=str(p.tenant_id) if p.tenant_id is not None else None,
                amount_paise=p.amount_paise,
                paid_on=p.paid_on,
                mode=p.mode,
                reference=p.reference,
                notes=p.notes,
                proof_document_id=(
                    str(p.proof_document_id)
                    if p.proof_document_id is not None
                    else None
                ),
                status=p.status,
                allocated_paise=allocated_paise,
                unallocated_paise=unallocated_paise,
                warnings=warnings,
                is_edited=p.is_edited,
                last_edited_at=p.last_edited_at,
                cancelled_at=p.cancelled_at,
                cancel_reason=p.cancel_reason,
                allocations=p_allocs,
                unit_name=unit_name,
                tenant_name=tenant_name,
                property_id=property_id,
                property_name=property_name,
                created_at=p.created_at,
                updated_at=p.updated_at,
            )
        )
    return results


async def _resolve_tenancy_ids_for_property(
    owner_id: PydanticObjectId,
    property_id: str,
) -> list[PydanticObjectId]:
    prop_oid = _parse_object_id(property_id, "property_id")
    unit_oids: set[PydanticObjectId] = set()
    u_cursor: str | None = None
    while True:
        units, u_cursor = await units_service.list_units(
            owner_id=owner_id,
            property_id=str(prop_oid),
            include_archived=True,
            limit=100,
            cursor=u_cursor,
        )
        for u in units:
            unit_oids.add(PydanticObjectId(u.id))
        if u_cursor is None:
            break

    if not unit_oids:
        return []

    tenancy_oids: list[PydanticObjectId] = []
    t_cursor: str | None = None
    while True:
        tenancies, t_cursor = await tenancies_service.list_tenancies(
            owner_id=owner_id,
            include_archived=True,
            limit=100,
            cursor=t_cursor,
        )
        for t in tenancies:
            if PydanticObjectId(t.unit_id) in unit_oids:
                tenancy_oids.append(PydanticObjectId(t.id))
        if t_cursor is None:
            break

    return tenancy_oids


# ---------------------------------------------------------------------------
# Charge service (P4-BE-02)
# ---------------------------------------------------------------------------


async def create_manual_charge(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    payload: ChargeCreate,
) -> ChargeRead:
    """Create manual charge (late_fee/other), apply credit FIFO, and audit."""
    if payload.type not in MANUAL_CHARGE_TYPES:
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "Manual charges only support type 'late_fee' or 'other'",
            details={"field": "type"},
        )

    tenancy = await tenancies_service.get_tenancy_or_404(
        owner_id, payload.tenancy_id, include_archived=True
    )
    assert tenancy.id is not None
    tenancy_oid = tenancy.id
    if tenancy.archived_at is not None:
        raise DomainError(
            409,
            ErrorCode.CONFLICT,
            "Cannot add charges to an archived tenancy.",
            details={"tenancy_id": str(tenancy_oid)},
        )

    async def _apply(session: AsyncIOMotorClientSession) -> Charge:
        charge = Charge(
            owner_id=owner_id,
            tenancy_id=tenancy_oid,
            unit_id=tenancy.unit_id,
            tenant_id=tenancy.tenant_id,
            type=payload.type,
            label=payload.label,
            amount_paise=payload.amount_paise,
            due_date=payload.due_date,
            source=ChargeSource.MANUAL,
            notes=payload.notes,
        )
        await charge.insert(session=session)
        assert charge.id is not None
        await _apply_available_credit_fifo(owner_id, tenancy_oid, session)
        await audit_service.record(
            owner_id=owner_id,
            actor_id=actor_id,
            entity_type="charge",
            entity_id=charge.id,
            action="create",
            before=None,
            after=_charge_snapshot(charge),
            session=session,
        )
        return charge

    created = await _run_tenancy_transaction(owner_id, tenancy_oid, _apply)
    enriched = await _enrich_charges(owner_id, [created])
    return enriched[0]


async def get_charge_detail(
    *,
    owner_id: PydanticObjectId,
    charge_id: str | PydanticObjectId,
) -> ChargeRead:
    charge = await Charge.get_owned_or_404(
        owner_id,
        charge_id,
        include_archived=True,
        not_found_message="Charge not found",
    )
    enriched = await _enrich_charges(owner_id, [charge])
    return enriched[0]


async def list_charges(
    *,
    owner_id: PydanticObjectId,
    tenancy_id: str | None = None,
    property_id: str | None = None,
    charge_type: ChargeType | None = None,
    status_filter: ChargeStatus | None = None,
    overdue: bool | None = None,
    period: str | None = None,
    limit: int = DEFAULT_PAGE_LIMIT,
    cursor: str | None = None,
) -> tuple[list[ChargeRead], str | None]:
    """List owner-scoped charges with derived status/overdue filters and cursor."""
    effective_limit = clamp_limit(limit)
    criteria: list[Any] = []

    if tenancy_id is not None:
        tenancy_oid = _parse_object_id(tenancy_id, "tenancy_id")
        criteria.append(Charge.tenancy_id == tenancy_oid)

    if property_id is not None:
        prop_tenancy_oids = await _resolve_tenancy_ids_for_property(
            owner_id, property_id
        )
        if not prop_tenancy_oids:
            return [], None
        criteria.append({"tenancy_id": {"$in": prop_tenancy_oids}})

    if charge_type is not None:
        criteria.append(Charge.type == charge_type)

    if period is not None:
        month_start, month_end = _parse_period_ym(period)
        criteria.append(
            {
                "$or": [
                    {"period_start": {"$gte": month_start, "$lte": month_end}},
                    {
                        "period_start": None,
                        "due_date": {"$gte": month_start, "$lte": month_end},
                    },
                ]
            }
        )

    target_date = clock.today()
    if status_filter == ChargeStatus.CANCELLED:
        if overdue is True:
            return [], None
        criteria.append({"cancelled_at": {"$ne": None}})
    elif status_filter in (
        ChargeStatus.UNPAID,
        ChargeStatus.PARTIAL,
        ChargeStatus.PAID,
    ):
        criteria.append({"cancelled_at": None})
        if status_filter == ChargeStatus.PAID and overdue is True:
            return [], None
    elif overdue is True:
        criteria.append({"cancelled_at": None})
        criteria.append(Charge.due_date < target_date)

    base_query = Charge.find_owned(owner_id, *criteria)
    sort_spec: list[tuple[str, int]] = [("due_date", -1), ("_id", -1)]

    if status_filter is None and overdue is None:
        page: PageResult[Charge] = await paginate(
            base_query,
            limit=effective_limit,
            cursor=cursor,
            sort=sort_spec,
        )
        items = await _enrich_charges(owner_id, page.items, as_of=target_date)
        return items, page.next_cursor

    matched_reads: list[ChargeRead] = []
    matched_docs: list[Charge] = []
    batch_cursor = cursor
    batch_size = max(effective_limit * 2, 50)

    while True:
        batch = await paginate(
            base_query,
            limit=batch_size,
            cursor=batch_cursor,
            sort=sort_spec,
        )
        if not batch.items:
            break
        enriched = await _enrich_charges(owner_id, batch.items, as_of=target_date)
        for doc, read_item in zip(batch.items, enriched, strict=True):
            if status_filter is not None and read_item.status != status_filter:
                continue
            if overdue is not None and read_item.is_overdue != overdue:
                continue
            matched_docs.append(doc)
            matched_reads.append(read_item)
            if len(matched_reads) > effective_limit:
                break
        if len(matched_reads) > effective_limit or batch.next_cursor is None:
            break
        batch_cursor = batch.next_cursor

    next_cursor: str | None = None
    if len(matched_reads) > effective_limit:
        matched_reads = matched_reads[:effective_limit]
        last_doc = matched_docs[effective_limit - 1]
        assert last_doc.id is not None
        next_cursor = encode_cursor([last_doc.due_date, last_doc.id])

    return matched_reads, next_cursor


async def update_charge(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    charge_id: str | PydanticObjectId,
    payload: ChargeUpdate,
) -> ChargeRead:
    """Edit charge fields, re-run tenancy reallocation deterministically, and audit."""
    non_nullable = ("amount_paise", "due_date", "label")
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

    existing = await Charge.get_owned_or_404(
        owner_id, charge_id, include_archived=True, not_found_message="Charge not found"
    )
    assert existing.id is not None
    charge_oid = existing.id

    async def _apply(session: AsyncIOMotorClientSession) -> Charge:
        charge = await Charge.get_owned_or_404(
            owner_id,
            charge_oid,
            include_archived=True,
            session=session,
            not_found_message="Charge not found",
        )
        assert charge.id is not None
        if charge.cancelled_at is not None:
            raise DomainError(
                409,
                ErrorCode.CHARGE_CANCELLED,
                "Cancelled charge cannot be edited.",
                details={"charge_id": str(charge.id)},
            )

        before = _charge_snapshot(charge)
        if payload.amount_paise is not None:
            charge.amount_paise = payload.amount_paise
        if payload.due_date is not None:
            charge.due_date = payload.due_date
        if payload.label is not None:
            charge.label = payload.label
        if "notes" in payload.model_fields_set:
            charge.notes = payload.notes

        if before != _charge_snapshot(charge):
            charge.last_edited_at = clock.now_utc()
            await charge.replace(session=session)
            await _run_reallocate_all(owner_id, charge.tenancy_id, session)
            await audit_service.record(
                owner_id=owner_id,
                actor_id=actor_id,
                entity_type="charge",
                entity_id=charge.id,
                action="update",
                before=before,
                after=_charge_snapshot(charge),
                session=session,
            )
        return charge

    updated = await _run_tenancy_transaction(owner_id, existing.tenancy_id, _apply)
    enriched = await _enrich_charges(owner_id, [updated])
    return enriched[0]


async def cancel_charge(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    charge_id: str | PydanticObjectId,
    payload: CancelRequest,
) -> ChargeRead:
    """Cancel a charge, free its allocations via reallocate_all, and audit."""
    existing = await Charge.get_owned_or_404(
        owner_id, charge_id, include_archived=True, not_found_message="Charge not found"
    )
    assert existing.id is not None
    charge_oid = existing.id

    async def _apply(session: AsyncIOMotorClientSession) -> Charge:
        charge = await Charge.get_owned_or_404(
            owner_id,
            charge_oid,
            include_archived=True,
            session=session,
            not_found_message="Charge not found",
        )
        assert charge.id is not None
        if charge.cancelled_at is not None:
            raise DomainError(
                409,
                ErrorCode.CHARGE_CANCELLED,
                "Charge is already cancelled.",
                details={"charge_id": str(charge.id)},
            )

        before = _charge_snapshot(charge)
        charge.cancelled_at = clock.now_utc()
        charge.cancel_reason = payload.reason
        await charge.replace(session=session)
        await _run_reallocate_all(owner_id, charge.tenancy_id, session)
        await audit_service.record(
            owner_id=owner_id,
            actor_id=actor_id,
            entity_type="charge",
            entity_id=charge.id,
            action="cancel",
            before=before,
            after=_charge_snapshot(charge),
            session=session,
        )
        return charge

    cancelled = await _run_tenancy_transaction(owner_id, existing.tenancy_id, _apply)
    enriched = await _enrich_charges(owner_id, [cancelled])
    return enriched[0]


# ---------------------------------------------------------------------------
# Payment service (P4-BE-03)
# ---------------------------------------------------------------------------


async def create_payment(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    payload: PaymentCreate,
    session: AsyncIOMotorClientSession | None = None,
) -> PaymentRead:
    """Record a confirmed payment with FIFO or explicit manual allocation, and audit."""
    tenancy = await tenancies_service.get_tenancy_or_404(
        owner_id, payload.tenancy_id, include_archived=True, session=session
    )
    assert tenancy.id is not None
    tenancy_oid = tenancy.id
    if tenancy.archived_at is not None:
        raise DomainError(
            409,
            ErrorCode.CONFLICT,
            "Cannot record payments on an archived tenancy.",
            details={"tenancy_id": str(tenancy_oid)},
        )

    proof_oid: PydanticObjectId | None = None
    if payload.proof_document_id is not None:
        proof_doc = await documents_service.ensure_owned_document(
            owner_id, payload.proof_document_id, session=session
        )
        proof_oid = proof_doc.id

    async def _apply(active_session: AsyncIOMotorClientSession) -> Payment:
        payment = Payment(
            owner_id=owner_id,
            tenancy_id=tenancy_oid,
            tenant_id=tenancy.tenant_id,
            amount_paise=payload.amount_paise,
            paid_on=payload.paid_on,
            mode=payload.mode,
            reference=payload.reference,
            notes=payload.notes,
            proof_document_id=proof_oid,
            status="confirmed",
        )
        await payment.insert(session=active_session)
        assert payment.id is not None

        tenancy_charges = await Charge.find_owned(
            owner_id,
            Charge.tenancy_id == tenancy_oid,
            session=active_session,
        ).to_list()
        existing_allocs = await Allocation.find_owned(
            owner_id,
            Allocation.tenancy_id == tenancy_oid,
            session=active_session,
        ).to_list()

        alloc_by_charge: dict[str, int] = defaultdict(int)
        for alloc in existing_allocs:
            alloc_by_charge[str(alloc.charge_id)] += alloc.amount_paise

        open_charges = [
            _to_open_charge(
                ch,
                allocated_paise=0
                if ch.cancelled_at is not None
                else alloc_by_charge.get(str(ch.id), 0),
            )
            for ch in tenancy_charges
        ]

        lines: list[AllocLine]
        if payload.allocations is not None:
            requested = [
                (item.charge_id, item.amount_paise) for item in payload.allocations
            ]
            lines = validate_manual_allocation(
                open_charges,
                payload.amount_paise,
                requested,
                payment_id=str(payment.id),
            )
        else:
            lines = allocate_fifo(
                open_charges,
                payload.amount_paise,
                payment_id=str(payment.id),
            )

        if lines:
            ts = clock.now_utc()
            alloc_docs = [
                Allocation(
                    owner_id=owner_id,
                    payment_id=payment.id,
                    charge_id=PydanticObjectId(line.charge_id),
                    tenancy_id=tenancy_oid,
                    amount_paise=line.amount_paise,
                    created_at=ts,
                    updated_at=ts,
                )
                for line in lines
            ]
            await Allocation.insert_many(alloc_docs, session=active_session)

        await audit_service.record(
            owner_id=owner_id,
            actor_id=actor_id,
            entity_type="payment",
            entity_id=payment.id,
            action="create",
            before=None,
            after=_payment_snapshot(payment),
            session=active_session,
        )
        return payment

    created = await _run_tenancy_transaction(
        owner_id, tenancy_oid, _apply, session=session
    )
    enriched = await _enrich_payments(owner_id, [created])
    return enriched[0]


async def get_payment_detail(
    *,
    owner_id: PydanticObjectId,
    payment_id: str | PydanticObjectId,
) -> PaymentRead:
    payment = await Payment.get_owned_or_404(
        owner_id,
        payment_id,
        include_archived=True,
        not_found_message="Payment not found",
    )
    enriched = await _enrich_payments(owner_id, [payment])
    return enriched[0]


async def list_payments(
    *,
    owner_id: PydanticObjectId,
    tenancy_id: str | None = None,
    property_id: str | None = None,
    mode: PaymentMode | None = None,
    include_cancelled: bool = False,
    limit: int = DEFAULT_PAGE_LIMIT,
    cursor: str | None = None,
) -> tuple[list[PaymentRead], str | None]:
    """List owner-scoped payments ordered by paid_on descending."""
    criteria: list[Any] = []
    if tenancy_id is not None:
        tenancy_oid = _parse_object_id(tenancy_id, "tenancy_id")
        criteria.append(Payment.tenancy_id == tenancy_oid)

    if property_id is not None:
        prop_tenancy_oids = await _resolve_tenancy_ids_for_property(
            owner_id, property_id
        )
        if not prop_tenancy_oids:
            return [], None
        criteria.append({"tenancy_id": {"$in": prop_tenancy_oids}})

    if mode is not None:
        criteria.append(Payment.mode == mode)

    if not include_cancelled:
        criteria.append({"cancelled_at": None})

    query = Payment.find_owned(owner_id, *criteria)
    page: PageResult[Payment] = await paginate(
        query,
        limit=limit,
        cursor=cursor,
        sort=[("paid_on", -1), ("_id", -1)],
    )
    items = await _enrich_payments(owner_id, page.items)
    return items, page.next_cursor


async def update_payment(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    payment_id: str | PydanticObjectId,
    payload: PaymentUpdate,
) -> PaymentRead:
    """Edit payment details, re-run tenancy reallocation, and audit."""
    non_nullable = ("amount_paise", "paid_on", "mode")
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

    existing = await Payment.get_owned_or_404(
        owner_id,
        payment_id,
        include_archived=True,
        not_found_message="Payment not found",
    )
    assert existing.id is not None
    payment_oid = existing.id

    proof_oid_set = "proof_document_id" in payload.model_fields_set
    new_proof_oid: PydanticObjectId | None = None
    if proof_oid_set and payload.proof_document_id is not None:
        doc = await documents_service.ensure_owned_document(
            owner_id, payload.proof_document_id
        )
        new_proof_oid = doc.id

    async def _apply(session: AsyncIOMotorClientSession) -> Payment:
        payment = await Payment.get_owned_or_404(
            owner_id,
            payment_oid,
            include_archived=True,
            session=session,
            not_found_message="Payment not found",
        )
        assert payment.id is not None
        if payment.cancelled_at is not None:
            raise DomainError(
                409,
                ErrorCode.CONFLICT,
                "Cancelled payment cannot be edited.",
                details={"payment_id": str(payment.id)},
            )

        before = _payment_snapshot(payment)
        if payload.amount_paise is not None:
            payment.amount_paise = payload.amount_paise
        if payload.paid_on is not None:
            payment.paid_on = payload.paid_on
        if payload.mode is not None:
            payment.mode = payload.mode
        if "reference" in payload.model_fields_set:
            payment.reference = payload.reference
        if "notes" in payload.model_fields_set:
            payment.notes = payload.notes
        if proof_oid_set:
            payment.proof_document_id = new_proof_oid

        if before != _payment_snapshot(payment):
            payment.last_edited_at = clock.now_utc()
            await payment.replace(session=session)
            await _run_reallocate_all(owner_id, payment.tenancy_id, session)
            await audit_service.record(
                owner_id=owner_id,
                actor_id=actor_id,
                entity_type="payment",
                entity_id=payment.id,
                action="update",
                before=before,
                after=_payment_snapshot(payment),
                session=session,
            )
        return payment

    updated = await _run_tenancy_transaction(owner_id, existing.tenancy_id, _apply)
    enriched = await _enrich_payments(owner_id, [updated])
    return enriched[0]


async def cancel_payment(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    payment_id: str | PydanticObjectId,
    payload: CancelRequest,
) -> PaymentRead:
    """Cancel a payment, recompute tenancy allocations via reallocate_all, and audit."""
    existing = await Payment.get_owned_or_404(
        owner_id,
        payment_id,
        include_archived=True,
        not_found_message="Payment not found",
    )
    assert existing.id is not None
    payment_oid = existing.id

    async def _apply(session: AsyncIOMotorClientSession) -> Payment:
        payment = await Payment.get_owned_or_404(
            owner_id,
            payment_oid,
            include_archived=True,
            session=session,
            not_found_message="Payment not found",
        )
        assert payment.id is not None
        if payment.cancelled_at is not None:
            raise DomainError(
                409,
                ErrorCode.CONFLICT,
                "Payment is already cancelled.",
                details={"payment_id": str(payment.id)},
            )

        before = _payment_snapshot(payment)
        payment.cancelled_at = clock.now_utc()
        payment.cancel_reason = payload.reason
        await payment.replace(session=session)
        await _run_reallocate_all(owner_id, payment.tenancy_id, session)
        await audit_service.record(
            owner_id=owner_id,
            actor_id=actor_id,
            entity_type="payment",
            entity_id=payment.id,
            action="cancel",
            before=before,
            after=_payment_snapshot(payment),
            session=session,
        )
        return payment

    cancelled = await _run_tenancy_transaction(owner_id, existing.tenancy_id, _apply)
    enriched = await _enrich_payments(owner_id, [cancelled])
    return enriched[0]


# ---------------------------------------------------------------------------
# Rent generation & Tenancy hooks (P4-BE-04)
# ---------------------------------------------------------------------------


def _rent_label(p: Period) -> str:
    if p.is_stub:
        return f"Rent ({p.start.strftime('%d %b')} - {p.end.strftime('%d %b %Y')})"
    return f"Rent ({p.start.strftime('%b %Y')})"


async def _generate_rent_in_session(
    tenancy: Tenancy,
    until_date: date,
    *,
    actor_id: PydanticObjectId,
    session: AsyncIOMotorClientSession,
) -> list[Charge]:
    """Generate missing rent charges up to until_date inside active session/lock."""
    assert tenancy.id is not None
    tenancy_id = tenancy.id
    if tenancy.archived_at is not None or until_date < tenancy.start_date:
        return []

    periods = periods_between(tenancy.start_date, tenancy.billing_day, until_date)
    if not periods:
        return []

    revisions = [
        Revision(
            effective_from=rev.effective_from,
            amount_paise=rev.amount_paise,
            reason=rev.reason,
        )
        for rev in tenancy.rent_revisions
    ]
    first_mode = FirstPeriodMode(tenancy.first_period_mode)

    existing = await Charge.find_owned(
        tenancy.owner_id,
        Charge.tenancy_id == tenancy_id,
        Charge.type == ChargeType.RENT,
        {"cancelled_at": None},
        session=session,
    ).to_list()
    existing_starts = {
        ch.period_start for ch in existing if ch.period_start is not None
    }

    created: list[Charge] = []
    for p in periods:
        if p.start in existing_starts:
            continue
        monthly_rent = rent_for_period(revisions, p.start)
        full_days = period_for(tenancy.billing_day, p.start).days
        amt = rent_charge_amount(p, full_days, monthly_rent, first_mode)
        charge = Charge(
            owner_id=tenancy.owner_id,
            tenancy_id=tenancy_id,
            unit_id=tenancy.unit_id,
            tenant_id=tenancy.tenant_id,
            type=ChargeType.RENT,
            label=_rent_label(p),
            period_start=p.start,
            period_end=p.end,
            amount_paise=amt,
            due_date=p.start,
            source=ChargeSource.SYSTEM,
        )
        await charge.insert(session=session)
        assert charge.id is not None
        await audit_service.record(
            owner_id=tenancy.owner_id,
            actor_id=actor_id,
            entity_type="charge",
            entity_id=charge.id,
            action="create",
            before=None,
            after=_charge_snapshot(charge),
            session=session,
        )
        created.append(charge)

    if created:
        await _apply_available_credit_fifo(tenancy.owner_id, tenancy_id, session)
    return created


async def generate_rent_for_tenancy(
    tenancy: Tenancy,
    as_of_date: date | None = None,
    *,
    actor_id: PydanticObjectId | None = None,
    session: AsyncIOMotorClientSession | None = None,
) -> list[Charge]:
    """Idempotently generate due/catch-up rent up to as_of_date and apply credit."""
    assert tenancy.id is not None
    target_date = as_of_date or clock.today()

    if tenancy.archived_at is not None or str(tenancy.status) != "active":
        return []

    until_date = (
        min(target_date, tenancy.end_date)
        if tenancy.end_date is not None
        else target_date
    )
    if until_date < tenancy.start_date:
        return []

    effective_actor = actor_id or tenancy.owner_id
    tenancy_id = tenancy.id

    async def _apply(active_session: AsyncIOMotorClientSession) -> list[Charge]:
        return await _generate_rent_in_session(
            tenancy,
            until_date,
            actor_id=effective_actor,
            session=active_session,
        )

    return await _run_tenancy_transaction(
        tenancy.owner_id, tenancy_id, _apply, session=session
    )


async def generate_rent_for_tenancy_id(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    as_of_date: date | None = None,
) -> tuple[date, list[ChargeRead]]:
    """Owner-triggered catch-up rent generation for a single tenancy."""
    tenancy = await tenancies_service.get_tenancy_or_404(
        owner_id, tenancy_id, include_archived=True
    )
    target_date = as_of_date or clock.today()
    created = await generate_rent_for_tenancy(tenancy, target_date, actor_id=actor_id)
    enriched = await _enrich_charges(owner_id, created, as_of=target_date)
    return target_date, enriched


def _find_covering_rent_charge(
    rent_charges: Sequence[Charge],
    end_date: date,
) -> Charge | None:
    covering = [
        ch
        for ch in rent_charges
        if ch.cancelled_at is None
        and ch.period_start is not None
        and ch.period_end is not None
        and ch.period_start <= end_date <= ch.period_end
    ]
    if not covering:
        return None
    return max(covering, key=lambda ch: (ch.period_start or ch.due_date, str(ch.id)))


async def adjust_last_period_for_settlement(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    tenancy: Tenancy,
    end_date: date,
    last_period_mode: LastPeriodMode,
    session: AsyncIOMotorClientSession | None = None,
) -> Charge | None:
    """Generate unbilled rent up to end_date, adjust final charge, and reallocate."""
    assert tenancy.id is not None
    tenancy_id = tenancy.id

    async def _apply(active_session: AsyncIOMotorClientSession) -> Charge | None:
        if (
            tenancy.archived_at is None
            and str(tenancy.status) != "upcoming"
            and end_date >= tenancy.start_date
        ):
            await _generate_rent_in_session(
                tenancy,
                end_date,
                actor_id=actor_id,
                session=active_session,
            )

        rent_charges = await Charge.find_owned(
            owner_id,
            Charge.tenancy_id == tenancy_id,
            Charge.type == ChargeType.RENT,
            {"cancelled_at": None},
            session=active_session,
        ).to_list()
        target = _find_covering_rent_charge(rent_charges, end_date)
        if target is None or target.period_start is None or target.period_end is None:
            await _run_reallocate_all(owner_id, tenancy_id, active_session)
            return None

        days = (target.period_end - target.period_start).days + 1
        period_obj = Period(
            start=target.period_start,
            end=target.period_end,
            days=days,
            is_stub=target.period_start.day != tenancy.billing_day,
        )
        adjusted = last_period_adjustment(
            period_obj,
            end_date,
            target.amount_paise,
            last_period_mode,
        )

        before = _charge_snapshot(target)
        assert target.id is not None
        if adjusted == 0:
            target.cancelled_at = clock.now_utc()
            target.cancel_reason = "Move-out last period none"
            await target.replace(session=active_session)
            await audit_service.record(
                owner_id=owner_id,
                actor_id=actor_id,
                entity_type="charge",
                entity_id=target.id,
                action="cancel",
                before=before,
                after=_charge_snapshot(target),
                session=active_session,
            )
        elif adjusted != target.amount_paise:
            target.amount_paise = adjusted
            target.last_edited_at = clock.now_utc()
            await target.replace(session=active_session)
            await audit_service.record(
                owner_id=owner_id,
                actor_id=actor_id,
                entity_type="charge",
                entity_id=target.id,
                action="update",
                before=before,
                after=_charge_snapshot(target),
                session=active_session,
            )

        await _run_reallocate_all(owner_id, tenancy_id, active_session)
        return target

    return await _run_tenancy_transaction(owner_id, tenancy_id, _apply, session=session)


async def on_tenancy_created_hook(
    tenancy: Tenancy,
    session: AsyncIOMotorClientSession | None = None,
) -> None:
    """Hook wired into tenancies.service: generate first/catch-up rent if started."""
    today_date = clock.today()
    if str(tenancy.status) == "active" and tenancy.start_date <= today_date:
        await generate_rent_for_tenancy(
            tenancy, today_date, actor_id=tenancy.owner_id, session=session
        )


async def on_tenancy_ended_hook(
    tenancy: Tenancy,
    last_period_mode: LastPeriodMode,
    session: AsyncIOMotorClientSession | None = None,
) -> None:
    """Hook wired into tenancies.service: adjust final rent charge on move-out."""
    if tenancy.end_date is None:
        return
    await adjust_last_period_for_settlement(
        owner_id=tenancy.owner_id,
        actor_id=tenancy.owner_id,
        tenancy=tenancy,
        end_date=tenancy.end_date,
        last_period_mode=last_period_mode,
        session=session,
    )


async def has_generated_charges(
    owner_id: PydanticObjectId,
    tenancy_id: PydanticObjectId,
    session: AsyncIOMotorClientSession | None = None,
) -> bool:
    """Return True if any non-cancelled charge exists for the tenancy."""
    count = await Charge.find_owned(
        owner_id,
        Charge.tenancy_id == tenancy_id,
        {"cancelled_at": None},
        session=session,
    ).count()
    return count > 0


async def latest_rent_period_end(
    owner_id: PydanticObjectId,
    tenancy_id: PydanticObjectId,
    session: AsyncIOMotorClientSession | None = None,
) -> date | None:
    """Return latest non-cancelled rent charge period_end for revision validation."""
    docs = (
        await Charge.find_owned(
            owner_id,
            Charge.tenancy_id == tenancy_id,
            Charge.type == ChargeType.RENT,
            {"cancelled_at": None},
            session=session,
        )
        .sort(("period_end", SortDirection.DESCENDING))
        .limit(1)
        .to_list()
    )
    if not docs:
        return None
    return docs[0].period_end


# ---------------------------------------------------------------------------
# Ledger & Balance Read Models (P4-BE-05)
# ---------------------------------------------------------------------------


def _compute_balance_from_enriched(
    charges: Sequence[ChargeRead],
    payments: Sequence[PaymentRead],
    allocs: Sequence[Allocation],
) -> TenancyBalanceRead:
    open_charges = [
        OpenCharge(
            charge_id=ch.id,
            due_date=ch.due_date,
            created_at=_ensure_utc(ch.created_at),
            amount_paise=ch.amount_paise,
            allocated_paise=ch.allocated_paise,
            cancelled=ch.cancelled_at is not None,
        )
        for ch in charges
    ]
    open_payments = [
        OpenPayment(
            payment_id=p.id,
            paid_on=p.paid_on,
            created_at=_ensure_utc(p.created_at),
            amount_paise=p.amount_paise,
            cancelled=p.cancelled_at is not None,
        )
        for p in payments
    ]
    active_charge_ids = {ch.id for ch in charges if ch.cancelled_at is None}
    active_payment_ids = {p.id for p in payments if p.cancelled_at is None}
    valid_allocs = [
        AllocLine(
            charge_id=str(a.charge_id),
            payment_id=str(a.payment_id),
            amount_paise=a.amount_paise,
        )
        for a in allocs
        if str(a.charge_id) in active_charge_ids
        and str(a.payment_id) in active_payment_ids
    ]

    bal = domain_tenancy_balance(open_charges, open_payments, valid_allocs)
    overdue_paise = sum(ch.outstanding_paise for ch in charges if ch.is_overdue)

    upcoming_open = sorted(
        (
            ch
            for ch in charges
            if ch.cancelled_at is None
            and ch.status in (ChargeStatus.UNPAID, ChargeStatus.PARTIAL)
            and not ch.is_overdue
        ),
        key=lambda ch: (ch.due_date, _ensure_utc(ch.created_at), ch.id),
    )
    next_due = (
        NextDueRead(
            charge_id=upcoming_open[0].id,
            label=upcoming_open[0].label,
            type=upcoming_open[0].type,
            amount_paise=upcoming_open[0].amount_paise,
            outstanding_paise=upcoming_open[0].outstanding_paise,
            due_date=upcoming_open[0].due_date,
        )
        if upcoming_open
        else None
    )

    return TenancyBalanceRead(
        charged=bal.charged,
        paid=bal.paid,
        allocated=bal.allocated,
        outstanding=bal.outstanding,
        credit=bal.credit,
        overdue_paise=overdue_paise,
        next_due=next_due,
    )


async def get_tenancy_ledger(
    *,
    owner_id: PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    as_of: date | None = None,
    session: AsyncIOMotorClientSession | None = None,
) -> TenancyLedgerRead:
    """Return full balance, charges, payments, and timeline for a tenancy."""
    t_detail = await tenancies_service.get_tenancy_detail(
        owner_id=owner_id, tenancy_id=tenancy_id
    )
    tenancy_oid = PydanticObjectId(t_detail.id)
    target_date = as_of or clock.today()
    active_session = session or get_current_session()
    t_map = {tenancy_oid: t_detail}

    if active_session is not None:
        charges_docs = await Charge.find_owned(
            owner_id, Charge.tenancy_id == tenancy_oid, session=active_session
        ).to_list()
        payments_docs = await Payment.find_owned(
            owner_id, Payment.tenancy_id == tenancy_oid, session=active_session
        ).to_list()
        allocs_docs = await Allocation.find_owned(
            owner_id, Allocation.tenancy_id == tenancy_oid, session=active_session
        ).to_list()
        charges_read = await _enrich_charges(
            owner_id,
            charges_docs,
            as_of=target_date,
            tenancy_map=t_map,
            session=active_session,
        )
        payments_read = await _enrich_payments(
            owner_id, payments_docs, tenancy_map=t_map, session=active_session
        )
    else:
        charges_docs, payments_docs, allocs_docs = await asyncio.gather(
            Charge.find_owned(owner_id, Charge.tenancy_id == tenancy_oid).to_list(),
            Payment.find_owned(owner_id, Payment.tenancy_id == tenancy_oid).to_list(),
            Allocation.find_owned(
                owner_id, Allocation.tenancy_id == tenancy_oid
            ).to_list(),
        )
        charges_read, payments_read = await asyncio.gather(
            _enrich_charges(
                owner_id, charges_docs, as_of=target_date, tenancy_map=t_map
            ),
            _enrich_payments(owner_id, payments_docs, tenancy_map=t_map),
        )

    charges_read.sort(
        key=lambda c: (c.due_date, _ensure_utc(c.created_at), c.id),
        reverse=True,
    )
    payments_read.sort(
        key=lambda p: (p.paid_on, _ensure_utc(p.created_at), p.id),
        reverse=True,
    )

    balance = _compute_balance_from_enriched(charges_read, payments_read, allocs_docs)

    timeline: list[TimelineEntryRead] = []
    for ch in charges_read:
        timeline.append(
            TimelineEntryRead(
                kind="charge",
                id=ch.id,
                event_date=ch.due_date,
                created_at=ch.created_at,
                amount_paise=ch.amount_paise,
                label=ch.label,
                is_edited=ch.is_edited,
                last_edited_at=ch.last_edited_at,
                cancelled_at=ch.cancelled_at,
                cancel_reason=ch.cancel_reason,
                charge=ch,
            )
        )
    for pay in payments_read:
        pay_label = f"Payment ({pay.mode.value.replace('_', ' ').title()})"
        if pay.reference:
            pay_label = f"{pay_label} · {pay.reference}"
        timeline.append(
            TimelineEntryRead(
                kind="payment",
                id=pay.id,
                event_date=pay.paid_on,
                created_at=pay.created_at,
                amount_paise=pay.amount_paise,
                label=pay_label,
                is_edited=pay.is_edited,
                last_edited_at=pay.last_edited_at,
                cancelled_at=pay.cancelled_at,
                cancel_reason=pay.cancel_reason,
                payment=pay,
            )
        )

    timeline.sort(
        key=lambda item: (item.event_date, _ensure_utc(item.created_at), item.id),
        reverse=True,
    )

    return TenancyLedgerRead(
        balance=balance,
        charges=charges_read,
        payments=payments_read,
        timeline=timeline,
    )


async def tenancy_balance(
    owner_id: PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    *,
    as_of: date | None = None,
    session: AsyncIOMotorClientSession | None = None,
) -> TenancyBalanceRead:
    """Compute derived balance for a single tenancy (exported for M6-BE & M8-BE)."""
    t_detail = await tenancies_service.get_tenancy_detail(
        owner_id=owner_id, tenancy_id=tenancy_id
    )
    tenancy_oid = PydanticObjectId(t_detail.id)
    target_date = as_of or clock.today()
    active_session = session or get_current_session()
    t_map = {tenancy_oid: t_detail}

    if active_session is not None:
        charges_docs = await Charge.find_owned(
            owner_id, Charge.tenancy_id == tenancy_oid, session=active_session
        ).to_list()
        payments_docs = await Payment.find_owned(
            owner_id, Payment.tenancy_id == tenancy_oid, session=active_session
        ).to_list()
        allocs_docs = await Allocation.find_owned(
            owner_id, Allocation.tenancy_id == tenancy_oid, session=active_session
        ).to_list()
        charges_read = await _enrich_charges(
            owner_id,
            charges_docs,
            as_of=target_date,
            tenancy_map=t_map,
            session=active_session,
        )
        payments_read = await _enrich_payments(
            owner_id, payments_docs, tenancy_map=t_map, session=active_session
        )
    else:
        charges_docs, payments_docs, allocs_docs = await asyncio.gather(
            Charge.find_owned(owner_id, Charge.tenancy_id == tenancy_oid).to_list(),
            Payment.find_owned(owner_id, Payment.tenancy_id == tenancy_oid).to_list(),
            Allocation.find_owned(
                owner_id, Allocation.tenancy_id == tenancy_oid
            ).to_list(),
        )
        charges_read, payments_read = await asyncio.gather(
            _enrich_charges(
                owner_id, charges_docs, as_of=target_date, tenancy_map=t_map
            ),
            _enrich_payments(owner_id, payments_docs, tenancy_map=t_map),
        )

    return _compute_balance_from_enriched(charges_read, payments_read, allocs_docs)


# ---------------------------------------------------------------------------
# Exported cross-module services for M5-BE (bills), M6-BE (deposits), M8-BE (dashboard)
# ---------------------------------------------------------------------------


async def create_charge_from_bill(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    tenancy_id: PydanticObjectId,
    charge_type: ChargeType,
    label: str,
    amount_paise: int,
    due_date: date,
    bill_id: PydanticObjectId,
    period_start: date | None = None,
    period_end: date | None = None,
    notes: str | None = None,
    session: AsyncIOMotorClientSession | None = None,
) -> Charge:
    """Create a utility bill charge on a tenancy, apply credit FIFO, and audit."""
    if charge_type not in _UTILITY_CHARGE_TYPES:
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "Bill charges must have type electricity, water, or municipal",
            details={"field": "type"},
        )
    tenancy = await tenancies_service.get_tenancy_or_404(
        owner_id, tenancy_id, include_archived=True, session=session
    )
    assert tenancy.id is not None
    tenancy_oid = tenancy.id

    async def _apply(active_session: AsyncIOMotorClientSession) -> Charge:
        charge = Charge(
            owner_id=owner_id,
            tenancy_id=tenancy_oid,
            unit_id=tenancy.unit_id,
            tenant_id=tenancy.tenant_id,
            type=charge_type,
            label=label,
            period_start=period_start,
            period_end=period_end,
            amount_paise=amount_paise,
            due_date=due_date,
            source=ChargeSource.BILL,
            bill_id=bill_id,
            notes=notes,
        )
        await charge.insert(session=active_session)
        assert charge.id is not None
        await _apply_available_credit_fifo(owner_id, tenancy_oid, active_session)
        await audit_service.record(
            owner_id=owner_id,
            actor_id=actor_id,
            entity_type="charge",
            entity_id=charge.id,
            action="create",
            before=None,
            after=_charge_snapshot(charge),
            session=active_session,
        )
        return charge

    return await _run_tenancy_transaction(
        owner_id, tenancy_oid, _apply, session=session
    )


async def cancel_charges_for_bill(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    bill_id: PydanticObjectId,
    reason: str = "Utility bill cancelled",
    session: AsyncIOMotorClientSession | None = None,
) -> list[Charge]:
    """Cancel all active charges linked to a bill and reallocate each tenancy."""
    active_charges = await Charge.find_owned(
        owner_id,
        Charge.bill_id == bill_id,
        {"cancelled_at": None},
        session=session,
    ).to_list()
    if not active_charges:
        return []

    by_tenancy: dict[PydanticObjectId, list[Charge]] = defaultdict(list)
    for ch in active_charges:
        by_tenancy[ch.tenancy_id].append(ch)

    cancelled_all: list[Charge] = []
    for tid, ch_list in by_tenancy.items():

        async def _cancel_for_tenancy(
            active_session: AsyncIOMotorClientSession,
            targets: list[Charge] = ch_list,
            t_id: PydanticObjectId = tid,
        ) -> list[Charge]:
            ts = clock.now_utc()
            updated: list[Charge] = []
            for ch in targets:
                assert ch.id is not None
                locked = await Charge.get_owned_or_404(
                    owner_id, ch.id, include_archived=True, session=active_session
                )
                if locked.cancelled_at is not None:
                    continue
                before = _charge_snapshot(locked)
                locked.cancelled_at = ts
                locked.cancel_reason = reason
                await locked.replace(session=active_session)
                assert locked.id is not None
                await audit_service.record(
                    owner_id=owner_id,
                    actor_id=actor_id,
                    entity_type="charge",
                    entity_id=locked.id,
                    action="cancel",
                    before=before,
                    after=_charge_snapshot(locked),
                    session=active_session,
                )
                updated.append(locked)
            await _run_reallocate_all(owner_id, t_id, active_session)
            return updated

        res = await _run_tenancy_transaction(
            owner_id, tid, _cancel_for_tenancy, session=session
        )
        cancelled_all.extend(res)

    return cancelled_all


async def replace_charges_for_bill(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    bill_id: PydanticObjectId,
    new_charges: Sequence[BillChargeSpec],
    cancel_reason: str = "Utility bill updated",
    session: AsyncIOMotorClientSession | None = None,
) -> list[Charge]:
    """Cancel prior bill charges, insert new ones, and reallocate tenancies."""
    for spec in new_charges:
        if spec.charge_type not in _UTILITY_CHARGE_TYPES:
            raise DomainError(
                422,
                ErrorCode.VALIDATION_ERROR,
                "Bill charges must have type electricity, water, or municipal",
                details={"field": "type"},
            )

    async def _run_all(active_session: AsyncIOMotorClientSession) -> list[Charge]:
        existing_active = await Charge.find_owned(
            owner_id,
            Charge.bill_id == bill_id,
            {"cancelled_at": None},
            session=active_session,
        ).to_list()

        old_by_tenancy: dict[PydanticObjectId, list[Charge]] = defaultdict(list)
        for ch in existing_active:
            old_by_tenancy[ch.tenancy_id].append(ch)

        new_by_tenancy: dict[PydanticObjectId, list[BillChargeSpec]] = defaultdict(list)
        for spec in new_charges:
            new_by_tenancy[spec.tenancy_id].append(spec)

        all_tenancies = sorted(
            set(old_by_tenancy.keys()) | set(new_by_tenancy.keys()),
            key=lambda x: str(x),
        )
        created_charges: list[Charge] = []

        for tid in all_tenancies:
            await _ensure_tenancy_lock(owner_id, tid)
            await _acquire_tenancy_lock(owner_id, tid, active_session)

            ts = clock.now_utc()
            for ch in old_by_tenancy.get(tid, []):
                assert ch.id is not None
                before = _charge_snapshot(ch)
                ch.cancelled_at = ts
                ch.cancel_reason = cancel_reason
                await ch.replace(session=active_session)
                await audit_service.record(
                    owner_id=owner_id,
                    actor_id=actor_id,
                    entity_type="charge",
                    entity_id=ch.id,
                    action="cancel",
                    before=before,
                    after=_charge_snapshot(ch),
                    session=active_session,
                )

            specs = new_by_tenancy.get(tid, [])
            if specs:
                tenancy = await tenancies_service.get_tenancy_or_404(
                    owner_id, tid, include_archived=True, session=active_session
                )
                for spec in specs:
                    new_ch = Charge(
                        owner_id=owner_id,
                        tenancy_id=tid,
                        unit_id=tenancy.unit_id,
                        tenant_id=tenancy.tenant_id,
                        type=spec.charge_type,
                        label=spec.label,
                        period_start=spec.period_start,
                        period_end=spec.period_end,
                        amount_paise=spec.amount_paise,
                        due_date=spec.due_date,
                        source=ChargeSource.BILL,
                        bill_id=bill_id,
                        notes=spec.notes,
                    )
                    await new_ch.insert(session=active_session)
                    assert new_ch.id is not None
                    await audit_service.record(
                        owner_id=owner_id,
                        actor_id=actor_id,
                        entity_type="charge",
                        entity_id=new_ch.id,
                        action="create",
                        before=None,
                        after=_charge_snapshot(new_ch),
                        session=active_session,
                    )
                    created_charges.append(new_ch)

            await _run_reallocate_all(owner_id, tid, active_session)

        return created_charges

    active = session or get_current_session()
    if active is not None:
        return await _run_all(active)
    async with transaction() as new_session:
        return await _run_all(new_session)


async def preview_last_period_adjustment(
    owner_id: PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    *,
    end_date: date,
    last_period_mode: LastPeriodMode,
    session: AsyncIOMotorClientSession | None = None,
) -> LastPeriodAdjustmentPreview:
    """Compute non-mutating last-period adjustment preview for M6-BE."""
    tenancy = await tenancies_service.get_tenancy_or_404(
        owner_id, tenancy_id, include_archived=True, session=session
    )
    assert tenancy.id is not None
    rent_charges = await Charge.find_owned(
        owner_id,
        Charge.tenancy_id == tenancy.id,
        Charge.type == ChargeType.RENT,
        {"cancelled_at": None},
        session=session,
    ).to_list()
    target = _find_covering_rent_charge(rent_charges, end_date)
    if (
        target is not None
        and target.period_start is not None
        and target.period_end is not None
    ):
        days = (target.period_end - target.period_start).days + 1
        period_obj = Period(
            start=target.period_start,
            end=target.period_end,
            days=days,
            is_stub=target.period_start.day != tenancy.billing_day,
        )
        adjusted = last_period_adjustment(
            period_obj,
            end_date,
            target.amount_paise,
            last_period_mode,
        )
        return LastPeriodAdjustmentPreview(
            charge_id=str(target.id),
            original_amount_paise=target.amount_paise,
            adjusted_amount_paise=adjusted,
            delta_paise=adjusted - target.amount_paise,
            will_cancel=adjusted == 0,
        )

    if (
        tenancy.archived_at is None
        and str(tenancy.status) != "upcoming"
        and end_date >= tenancy.start_date
    ):
        periods = periods_between(tenancy.start_date, tenancy.billing_day, end_date)
        covering = [p for p in periods if p.start <= end_date <= p.end]
        if covering:
            p_last = covering[-1]
            revisions = [
                Revision(
                    effective_from=rev.effective_from,
                    amount_paise=rev.amount_paise,
                    reason=rev.reason,
                )
                for rev in tenancy.rent_revisions
            ]
            monthly_rent = rent_for_period(revisions, p_last.start)
            full_days = period_for(tenancy.billing_day, p_last.start).days
            orig_amt = rent_charge_amount(
                p_last,
                full_days,
                monthly_rent,
                FirstPeriodMode(tenancy.first_period_mode),
            )
            adjusted = last_period_adjustment(
                p_last,
                end_date,
                orig_amt,
                last_period_mode,
            )
            return LastPeriodAdjustmentPreview(
                charge_id=None,
                original_amount_paise=orig_amt,
                adjusted_amount_paise=adjusted,
                delta_paise=adjusted - orig_amt,
                will_cancel=adjusted == 0,
            )

    return LastPeriodAdjustmentPreview(
        charge_id=None,
        original_amount_paise=0,
        adjusted_amount_paise=0,
        delta_paise=0,
        will_cancel=False,
    )


async def apply_deposit_adjustment(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    tenancy_id: PydanticObjectId,
    amount_paise: int,
    paid_on: date,
    notes: str | None = None,
    session: AsyncIOMotorClientSession | None = None,
) -> Payment:
    """Create a deposit-adjustment payment (mode='other') allocated FIFO to dues."""
    read_payment = await create_payment(
        owner_id=owner_id,
        actor_id=actor_id,
        payload=PaymentCreate(
            tenancy_id=str(tenancy_id),
            amount_paise=amount_paise,
            paid_on=paid_on,
            mode=PaymentMode.OTHER,
            reference="Deposit adjustment",
            notes=notes,
        ),
        session=session,
    )
    return await Payment.get_owned_or_404(
        owner_id, read_payment.id, include_archived=True, session=session
    )


async def get_tenancy_balances_map(
    owner_id: PydanticObjectId,
    tenancy_ids: Sequence[PydanticObjectId],
    *,
    as_of: date | None = None,
    session: AsyncIOMotorClientSession | None = None,
) -> dict[PydanticObjectId, TenancyBalanceRead]:
    """Batch-compute derived balances for multiple tenancies (M8-BE dashboard)."""
    unique_ids = list(dict.fromkeys(tenancy_ids))
    if not unique_ids:
        return {}
    target_date = as_of or clock.today()
    active_session = session or get_current_session()

    if active_session is not None:
        charges_docs = await Charge.find_owned(
            owner_id, {"tenancy_id": {"$in": unique_ids}}, session=active_session
        ).to_list()
        payments_docs = await Payment.find_owned(
            owner_id, {"tenancy_id": {"$in": unique_ids}}, session=active_session
        ).to_list()
        allocs_docs = await Allocation.find_owned(
            owner_id, {"tenancy_id": {"$in": unique_ids}}, session=active_session
        ).to_list()
        t_map = await _fetch_tenancy_details_map(
            owner_id, unique_ids, session=active_session
        )
        enriched_charges = await _enrich_charges(
            owner_id,
            charges_docs,
            as_of=target_date,
            tenancy_map=t_map,
            session=active_session,
        )
        enriched_payments = await _enrich_payments(
            owner_id, payments_docs, tenancy_map=t_map, session=active_session
        )
    else:
        charges_docs, payments_docs, allocs_docs, t_map = await asyncio.gather(
            Charge.find_owned(owner_id, {"tenancy_id": {"$in": unique_ids}}).to_list(),
            Payment.find_owned(owner_id, {"tenancy_id": {"$in": unique_ids}}).to_list(),
            Allocation.find_owned(
                owner_id, {"tenancy_id": {"$in": unique_ids}}
            ).to_list(),
            _fetch_tenancy_details_map(owner_id, unique_ids),
        )
        enriched_charges, enriched_payments = await asyncio.gather(
            _enrich_charges(
                owner_id, charges_docs, as_of=target_date, tenancy_map=t_map
            ),
            _enrich_payments(owner_id, payments_docs, tenancy_map=t_map),
        )

    ch_by_t: dict[PydanticObjectId, list[ChargeRead]] = defaultdict(list)
    pay_by_t: dict[PydanticObjectId, list[PaymentRead]] = defaultdict(list)
    alloc_by_t: dict[PydanticObjectId, list[Allocation]] = defaultdict(list)

    for ch in enriched_charges:
        ch_by_t[PydanticObjectId(ch.tenancy_id)].append(ch)
    for pay in enriched_payments:
        pay_by_t[PydanticObjectId(pay.tenancy_id)].append(pay)
    for alloc in allocs_docs:
        alloc_by_t[alloc.tenancy_id].append(alloc)

    return {
        tid: _compute_balance_from_enriched(
            ch_by_t.get(tid, []),
            pay_by_t.get(tid, []),
            alloc_by_t.get(tid, []),
        )
        for tid in unique_ids
    }


async def dues_summary(
    owner_id: PydanticObjectId,
    *,
    property_id: str | None = None,
    month: str | None = None,
    as_of: date | None = None,
    session: AsyncIOMotorClientSession | None = None,
) -> DuesSummaryRead:
    """Aggregate expected, collected, pending, overdue, and credit paise (M8-BE)."""
    target_date = as_of or clock.today()
    resolved_month = month or target_date.strftime("%Y-%m")
    month_start, month_end = _parse_period_ym(resolved_month)
    active_session = session or get_current_session()

    scoped_tenancy_ids: list[PydanticObjectId] | None = None
    if property_id is not None:
        scoped_tenancy_ids = await _resolve_tenancy_ids_for_property(
            owner_id, property_id
        )
        if not scoped_tenancy_ids:
            return DuesSummaryRead(
                expected_paise=0,
                collected_paise=0,
                pending_paise=0,
                overdue_paise=0,
                credit_paise=0,
            )

    ch_criteria: list[Any] = []
    pay_criteria: list[Any] = []
    alloc_criteria: list[Any] = []
    if scoped_tenancy_ids is not None:
        ch_criteria.append({"tenancy_id": {"$in": scoped_tenancy_ids}})
        pay_criteria.append({"tenancy_id": {"$in": scoped_tenancy_ids}})
        alloc_criteria.append({"tenancy_id": {"$in": scoped_tenancy_ids}})

    if active_session is not None:
        charges_docs = await Charge.find_owned(
            owner_id, *ch_criteria, session=active_session
        ).to_list()
        payments_docs = await Payment.find_owned(
            owner_id, *pay_criteria, session=active_session
        ).to_list()
        allocs_docs = await Allocation.find_owned(
            owner_id, *alloc_criteria, session=active_session
        ).to_list()
        all_tids = list(
            {ch.tenancy_id for ch in charges_docs}
            | {p.tenancy_id for p in payments_docs}
        )
        t_map = await _fetch_tenancy_details_map(
            owner_id, all_tids, session=active_session
        )
        enriched_charges = await _enrich_charges(
            owner_id,
            charges_docs,
            as_of=target_date,
            tenancy_map=t_map,
            session=active_session,
        )
        enriched_payments = await _enrich_payments(
            owner_id, payments_docs, tenancy_map=t_map, session=active_session
        )
    else:
        charges_docs, payments_docs, allocs_docs = await asyncio.gather(
            Charge.find_owned(owner_id, *ch_criteria).to_list(),
            Payment.find_owned(owner_id, *pay_criteria).to_list(),
            Allocation.find_owned(owner_id, *alloc_criteria).to_list(),
        )
        all_tids = list(
            {ch.tenancy_id for ch in charges_docs}
            | {p.tenancy_id for p in payments_docs}
        )
        t_map = await _fetch_tenancy_details_map(owner_id, all_tids)
        enriched_charges, enriched_payments = await asyncio.gather(
            _enrich_charges(
                owner_id, charges_docs, as_of=target_date, tenancy_map=t_map
            ),
            _enrich_payments(owner_id, payments_docs, tenancy_map=t_map),
        )

    expected_paise = sum(
        ch.amount_paise
        for ch in enriched_charges
        if ch.cancelled_at is None and month_start <= ch.due_date <= month_end
    )
    pending_paise = sum(
        ch.outstanding_paise
        for ch in enriched_charges
        if ch.cancelled_at is None and month_start <= ch.due_date <= month_end
    )
    collected_paise = sum(
        pay.amount_paise
        for pay in enriched_payments
        if pay.cancelled_at is None and month_start <= pay.paid_on <= month_end
    )
    overdue_paise = sum(
        ch.outstanding_paise for ch in enriched_charges if ch.is_overdue
    )

    ch_by_t: dict[PydanticObjectId, list[ChargeRead]] = defaultdict(list)
    pay_by_t: dict[PydanticObjectId, list[PaymentRead]] = defaultdict(list)
    alloc_by_t: dict[PydanticObjectId, list[Allocation]] = defaultdict(list)
    for ch in enriched_charges:
        ch_by_t[PydanticObjectId(ch.tenancy_id)].append(ch)
    for pay in enriched_payments:
        pay_by_t[PydanticObjectId(pay.tenancy_id)].append(pay)
    for alloc in allocs_docs:
        alloc_by_t[alloc.tenancy_id].append(alloc)

    credit_paise = sum(
        _compute_balance_from_enriched(
            ch_by_t.get(tid, []),
            pay_by_t.get(tid, []),
            alloc_by_t.get(tid, []),
        ).credit
        for tid in all_tids
    )

    return DuesSummaryRead(
        expected_paise=expected_paise,
        collected_paise=collected_paise,
        pending_paise=pending_paise,
        overdue_paise=overdue_paise,
        credit_paise=credit_paise,
    )


async def payment_owned_exists(
    owner_id: PydanticObjectId,
    payment_id: PydanticObjectId,
    *,
    session: AsyncIOMotorClientSession | None = None,
) -> bool:
    """Check whether a payment exists for owner_id (used by documents ref checker)."""
    count = await Payment.find_owned(
        owner_id,
        Payment.id == payment_id,
        session=session,
    ).count()
    return count > 0
