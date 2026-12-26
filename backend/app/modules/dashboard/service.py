# pyright: strict
"""Read-only owner dashboard aggregation service (P8-BE-01..06)."""

from __future__ import annotations

import asyncio
import calendar
import re
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any, cast

from beanie import PydanticObjectId
from motor.motor_asyncio import AsyncIOMotorDatabase

from app.core import clock
from app.core.db import get_database
from app.core.errors import DomainError, ErrorCode
from app.core.pagination import (
    DEFAULT_PAGE_LIMIT,
    clamp_limit,
    decode_cursor,
    encode_cursor,
)
from app.domain.dues import charge_status, is_overdue
from app.modules.billing.schemas import ChargeType, PaymentMode
from app.modules.bills import service as bills_service
from app.modules.dashboard.schemas import (
    DashboardOccupancyRead,
    DashboardSummaryRead,
    OverdueSort,
    OverdueTenancyItem,
    RecentPaymentItem,
    RecentPaymentsResponse,
    UpcomingDueItem,
    UpcomingDuesResponse,
    VacantUnitItem,
    VacantUnitsResponse,
    WhoOwesItem,
    WhoOwesSort,
)
from app.modules.deposits import service as deposits_service
from app.modules.properties import service as properties_service
from app.modules.tenancies.schemas import TenancyStatus

_MONTH_RE = re.compile(r"^(\d{4})-(0[1-9]|1[0-2])$")


@dataclass(slots=True)
class _TenancyDuesAgg:
    tenancy_id: PydanticObjectId
    outstanding_paise: int = 0
    overdue_paise: int = 0
    credit_paise: int = 0
    overdue_charges_count: int = 0
    oldest_unpaid_due_date: date | None = None
    oldest_overdue_date: date | None = None
    last_payment_date: date | None = None


@dataclass(slots=True)
class _TenancyLabels:
    tenancy_id: PydanticObjectId
    tenancy_status: TenancyStatus
    unit_id: PydanticObjectId
    unit_name: str
    property_id: PydanticObjectId
    property_name: str
    tenant_id: PydanticObjectId
    tenant_name: str
    tenant_phone: str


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


def _parse_month(month: str | None, today_date: date) -> tuple[str, date, date]:
    resolved = month.strip() if month is not None else today_date.strftime("%Y-%m")
    match = _MONTH_RE.match(resolved)
    if match is None:
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "month must be in YYYY-MM format",
            details={"field": "month"},
        )
    year = int(match.group(1))
    month_num = int(match.group(2))
    last_day = calendar.monthrange(year, month_num)[1]
    return resolved, date(year, month_num, 1), date(year, month_num, last_day)


def _to_bson_date(d: date) -> datetime:
    return datetime(d.year, d.month, d.day, 0, 0, 0, tzinfo=UTC)


def _from_bson_date(val: Any) -> date:
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    if isinstance(val, str):
        return date.fromisoformat(val[:10])
    raise ValueError(f"Unsupported date value: {val!r}")


def _from_bson_datetime(val: Any) -> datetime:
    if isinstance(val, datetime):
        return val if val.tzinfo is not None else val.replace(tzinfo=UTC)
    if isinstance(val, str):
        dt = datetime.fromisoformat(val)
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
    raise ValueError(f"Unsupported datetime value: {val!r}")


async def _resolve_property_scope(
    db: AsyncIOMotorDatabase[Any],
    owner_id: PydanticObjectId,
    property_id: str | None,
) -> tuple[PydanticObjectId | None, list[PydanticObjectId] | None]:
    """Validate optional property_id ownership (404 if foreign) and map to tenancies."""
    if property_id is None:
        return None, None
    prop_oid = _parse_object_id(property_id, "property_id")
    await properties_service.get_property_or_404(
        owner_id, prop_oid, include_archived=True
    )

    unit_docs = (
        await db["units"]
        .find(
            {"owner_id": owner_id, "property_id": prop_oid},
            {"_id": 1},
        )
        .to_list(length=None)
    )
    unit_oids = [cast(PydanticObjectId, u["_id"]) for u in unit_docs]
    if not unit_oids:
        return prop_oid, []

    tenancy_docs = (
        await db["tenancies"]
        .find(
            {"owner_id": owner_id, "unit_id": {"$in": unit_oids}},
            {"_id": 1},
        )
        .to_list(length=None)
    )
    tenancy_oids = [cast(PydanticObjectId, t["_id"]) for t in tenancy_docs]
    return prop_oid, tenancy_oids


async def _fetch_cancelled_ids(
    db: AsyncIOMotorDatabase[Any],
    owner_id: PydanticObjectId,
    scoped_tenancy_ids: Sequence[PydanticObjectId] | None,
) -> tuple[list[PydanticObjectId], list[PydanticObjectId]]:
    ch_filter: dict[str, Any] = {
        "owner_id": owner_id,
        "cancelled_at": {"$ne": None},
    }
    pay_filter: dict[str, Any] = {
        "owner_id": owner_id,
        "$or": [{"cancelled_at": {"$ne": None}}, {"status": {"$ne": "confirmed"}}],
    }
    if scoped_tenancy_ids is not None:
        ten_in = {"$in": list(scoped_tenancy_ids)}
        ch_filter["tenancy_id"] = ten_in
        pay_filter["tenancy_id"] = ten_in

    ch_docs, pay_docs = await asyncio.gather(
        db["charges"].find(ch_filter, {"_id": 1}).to_list(length=None),
        db["payments"].find(pay_filter, {"_id": 1}).to_list(length=None),
    )
    return (
        [cast(PydanticObjectId, d["_id"]) for d in ch_docs],
        [cast(PydanticObjectId, d["_id"]) for d in pay_docs],
    )


async def _fetch_tenancy_labels_map(
    db: AsyncIOMotorDatabase[Any],
    owner_id: PydanticObjectId,
    tenancy_ids: Sequence[PydanticObjectId],
) -> dict[PydanticObjectId, _TenancyLabels]:
    unique_tids = list(dict.fromkeys(tenancy_ids))
    if not unique_tids:
        return {}

    tenancy_docs = (
        await db["tenancies"]
        .find(
            {"owner_id": owner_id, "_id": {"$in": unique_tids}},
            {"_id": 1, "unit_id": 1, "tenant_id": 1, "status": 1},
        )
        .to_list(length=None)
    )
    if not tenancy_docs:
        return {}

    unit_ids = list({cast(PydanticObjectId, t["unit_id"]) for t in tenancy_docs})
    tenant_ids = list({cast(PydanticObjectId, t["tenant_id"]) for t in tenancy_docs})

    unit_docs, tenant_docs = await asyncio.gather(
        db["units"]
        .find(
            {"owner_id": owner_id, "_id": {"$in": unit_ids}},
            {"_id": 1, "property_id": 1, "name": 1},
        )
        .to_list(length=None),
        db["tenants"]
        .find(
            {"owner_id": owner_id, "_id": {"$in": tenant_ids}},
            {"_id": 1, "full_name": 1, "phone": 1},
        )
        .to_list(length=None),
    )

    prop_ids = list({cast(PydanticObjectId, u["property_id"]) for u in unit_docs})
    prop_docs = (
        await db["properties"]
        .find(
            {"owner_id": owner_id, "_id": {"$in": prop_ids}},
            {"_id": 1, "name": 1},
        )
        .to_list(length=None)
        if prop_ids
        else []
    )

    units_by_id = {cast(PydanticObjectId, u["_id"]): u for u in unit_docs}
    tenants_by_id = {cast(PydanticObjectId, tn["_id"]): tn for tn in tenant_docs}
    props_by_id = {cast(PydanticObjectId, p["_id"]): p for p in prop_docs}

    result: dict[PydanticObjectId, _TenancyLabels] = {}
    for t in tenancy_docs:
        tid = cast(PydanticObjectId, t["_id"])
        uid = cast(PydanticObjectId, t["unit_id"])
        tnid = cast(PydanticObjectId, t["tenant_id"])
        unit = units_by_id.get(uid)
        tenant = tenants_by_id.get(tnid)
        pid = (
            cast(PydanticObjectId, unit["property_id"])
            if unit is not None
            else PydanticObjectId()
        )
        prop = props_by_id.get(pid)
        result[tid] = _TenancyLabels(
            tenancy_id=tid,
            tenancy_status=TenancyStatus(str(t.get("status", "active"))),
            unit_id=uid,
            unit_name=str(unit.get("name", "")) if unit is not None else "",
            property_id=pid,
            property_name=str(prop.get("name", "")) if prop is not None else "",
            tenant_id=tnid,
            tenant_name=str(tenant.get("full_name", "")) if tenant is not None else "",
            tenant_phone=str(tenant.get("phone", "")) if tenant is not None else "",
        )
    return result


async def _compute_occupancy(
    db: AsyncIOMotorDatabase[Any],
    owner_id: PydanticObjectId,
    prop_oid: PydanticObjectId | None,
) -> DashboardOccupancyRead:
    unit_match: dict[str, Any] = {"owner_id": owner_id, "archived_at": None}
    if prop_oid is not None:
        unit_match["property_id"] = prop_oid

    pipeline: list[dict[str, Any]] = [
        {"$match": unit_match},
        {
            "$lookup": {
                "from": "properties",
                "let": {"pid": "$property_id"},
                "pipeline": [
                    {
                        "$match": {
                            "$expr": {"$eq": ["$_id", "$$pid"]},
                            "owner_id": owner_id,
                            "archived_at": None,
                        }
                    },
                    {"$project": {"_id": 1}},
                ],
                "as": "active_prop",
            }
        },
        {"$match": {"active_prop": {"$ne": []}}},
        {
            "$lookup": {
                "from": "tenancies",
                "let": {"uid": "$_id"},
                "pipeline": [
                    {
                        "$match": {
                            "$expr": {"$eq": ["$unit_id", "$$uid"]},
                            "owner_id": owner_id,
                            "status": "active",
                            "archived_at": None,
                        }
                    },
                    {"$project": {"_id": 1}},
                ],
                "as": "active_tenancy",
            }
        },
        {
            "$project": {
                "is_occupied": {"$gt": [{"$size": "$active_tenancy"}, 0]},
                "under_maintenance": {"$ifNull": ["$under_maintenance", False]},
            }
        },
        {
            "$group": {
                "_id": None,
                "total": {"$sum": 1},
                "occupied": {"$sum": {"$cond": ["$is_occupied", 1, 0]}},
                "maintenance": {
                    "$sum": {
                        "$cond": [
                            {
                                "$and": [
                                    {"$not": ["$is_occupied"]},
                                    "$under_maintenance",
                                ]
                            },
                            1,
                            0,
                        ]
                    }
                },
                "vacant": {
                    "$sum": {
                        "$cond": [
                            {
                                "$and": [
                                    {"$not": ["$is_occupied"]},
                                    {"$not": ["$under_maintenance"]},
                                ]
                            },
                            1,
                            0,
                        ]
                    }
                },
            }
        },
    ]

    docs = await db["units"].aggregate(pipeline).to_list(length=1)
    if not docs:
        return DashboardOccupancyRead(total=0, occupied=0, vacant=0, maintenance=0)
    row = docs[0]
    return DashboardOccupancyRead(
        total=int(row["total"]),
        occupied=int(row["occupied"]),
        vacant=int(row["vacant"]),
        maintenance=int(row["maintenance"]),
    )


async def _compute_tenancy_dues_aggs(
    db: AsyncIOMotorDatabase[Any],
    owner_id: PydanticObjectId,
    scoped_tenancy_ids: Sequence[PydanticObjectId] | None,
    today_date: date,
) -> list[_TenancyDuesAgg]:
    if scoped_tenancy_ids is not None and len(scoped_tenancy_ids) == 0:
        return []

    cancelled_ch_ids, cancelled_pay_ids = await _fetch_cancelled_ids(
        db, owner_id, scoped_tenancy_ids
    )

    ch_match: dict[str, Any] = {"owner_id": owner_id, "cancelled_at": None}
    pay_match: dict[str, Any] = {
        "owner_id": owner_id,
        "cancelled_at": None,
        "status": "confirmed",
    }
    alloc_match: dict[str, Any] = {"owner_id": owner_id}
    ten_filter: dict[str, Any] = {"owner_id": owner_id}

    if scoped_tenancy_ids is not None:
        ten_in = {"$in": list(scoped_tenancy_ids)}
        ch_match["tenancy_id"] = ten_in
        pay_match["tenancy_id"] = ten_in
        alloc_match["tenancy_id"] = ten_in
        ten_filter["_id"] = ten_in

    if cancelled_ch_ids:
        alloc_match["charge_id"] = {"$nin": cancelled_ch_ids}
    if cancelled_pay_ids:
        alloc_match["payment_id"] = {"$nin": cancelled_pay_ids}

    charges_task = (
        db["charges"]
        .find(
            ch_match,
            {"_id": 1, "tenancy_id": 1, "amount_paise": 1, "due_date": 1},
        )
        .to_list(length=None)
    )

    allocs_task = (
        db["allocations"]
        .aggregate(
            [
                {"$match": alloc_match},
                {
                    "$group": {
                        "_id": {"charge_id": "$charge_id", "tenancy_id": "$tenancy_id"},
                        "allocated": {"$sum": "$amount_paise"},
                    }
                },
            ]
        )
        .to_list(length=None)
    )

    payments_task = (
        db["payments"]
        .aggregate(
            [
                {"$match": pay_match},
                {
                    "$group": {
                        "_id": "$tenancy_id",
                        "paid": {"$sum": "$amount_paise"},
                        "last_payment_date": {"$max": "$paid_on"},
                    }
                },
            ]
        )
        .to_list(length=None)
    )

    tenancies_task = (
        db["tenancies"]
        .find(
            ten_filter,
            {"_id": 1, "grace_days": 1},
        )
        .to_list(length=None)
    )

    charge_docs, alloc_groups, payment_groups, tenancy_docs = await asyncio.gather(
        charges_task, allocs_task, payments_task, tenancies_task
    )

    grace_by_tenancy: dict[PydanticObjectId, int] = {
        cast(PydanticObjectId, t["_id"]): int(t.get("grace_days", 0))
        for t in tenancy_docs
    }

    alloc_by_charge: dict[PydanticObjectId, int] = {}
    alloc_by_tenancy: dict[PydanticObjectId, int] = defaultdict(int)
    for row in alloc_groups:
        grp_id = cast(dict[str, Any], row["_id"])
        cid = cast(PydanticObjectId, grp_id["charge_id"])
        tid = cast(PydanticObjectId, grp_id["tenancy_id"])
        amt = int(row["allocated"])
        alloc_by_charge[cid] = alloc_by_charge.get(cid, 0) + amt
        alloc_by_tenancy[tid] += amt

    paid_by_tenancy: dict[PydanticObjectId, int] = {}
    last_pay_by_tenancy: dict[PydanticObjectId, date] = {}
    for row in payment_groups:
        tid = cast(PydanticObjectId, row["_id"])
        paid_by_tenancy[tid] = int(row["paid"])
        if row.get("last_payment_date") is not None:
            last_pay_by_tenancy[tid] = _from_bson_date(row["last_payment_date"])

    aggs: dict[PydanticObjectId, _TenancyDuesAgg] = {}
    for ch in charge_docs:
        cid = cast(PydanticObjectId, ch["_id"])
        tid = cast(PydanticObjectId, ch["tenancy_id"])
        amount = int(ch["amount_paise"])
        due_dt = _from_bson_date(ch["due_date"])
        allocated = min(amount, alloc_by_charge.get(cid, 0))
        outstanding = max(0, amount - allocated)

        agg = aggs.get(tid)
        if agg is None:
            agg = _TenancyDuesAgg(tenancy_id=tid)
            aggs[tid] = agg

        if outstanding > 0:
            agg.outstanding_paise += outstanding
            if (
                agg.oldest_unpaid_due_date is None
                or due_dt < agg.oldest_unpaid_due_date
            ):
                agg.oldest_unpaid_due_date = due_dt

            grace = grace_by_tenancy.get(tid, 0)
            st = charge_status(amount, allocated, False)
            if is_overdue(due_dt, grace, today_date, st):
                agg.overdue_paise += outstanding
                agg.overdue_charges_count += 1
                if agg.oldest_overdue_date is None or due_dt < agg.oldest_overdue_date:
                    agg.oldest_overdue_date = due_dt

    for tid, paid_total in paid_by_tenancy.items():
        agg = aggs.get(tid)
        if agg is None:
            agg = _TenancyDuesAgg(tenancy_id=tid)
            aggs[tid] = agg
        agg.credit_paise = max(0, paid_total - alloc_by_tenancy.get(tid, 0))
        agg.last_payment_date = last_pay_by_tenancy.get(tid)

    for tid, agg in aggs.items():
        if agg.last_payment_date is None and tid in last_pay_by_tenancy:
            agg.last_payment_date = last_pay_by_tenancy[tid]

    return list(aggs.values())


# ---------------------------------------------------------------------------
# Public dashboard read services (P8-BE-01..06)
# ---------------------------------------------------------------------------


async def get_dashboard_summary(
    *,
    owner_id: PydanticObjectId,
    property_id: str | None = None,
    month: str | None = None,
) -> DashboardSummaryRead:
    """Compute dashboard summary metrics matching ledger balances to the paisa."""
    db = get_database()
    today_date = clock.today()
    resolved_month, month_start, month_end = _parse_month(month, today_date)
    prop_oid, scoped_tenancy_ids = await _resolve_property_scope(
        db, owner_id, property_id
    )

    occupancy_task = _compute_occupancy(db, owner_id, prop_oid)
    owner_absorbed_task = bills_service.owner_absorbed_total(
        owner_id,
        property_id=str(prop_oid) if prop_oid is not None else None,
        month=resolved_month,
    )
    deposits_held_task = deposits_service.deposits_held_total(
        owner_id,
        property_id=str(prop_oid) if prop_oid is not None else None,
    )

    if scoped_tenancy_ids is not None and len(scoped_tenancy_ids) == 0:
        occupancy, owner_absorbed, deposits_held = await asyncio.gather(
            occupancy_task, owner_absorbed_task, deposits_held_task
        )
        return DashboardSummaryRead(
            month=resolved_month,
            property_id=str(prop_oid) if prop_oid is not None else None,
            expected_paise=0,
            collected_paise=0,
            pending_paise=0,
            overdue_paise=0,
            credit_paise=0,
            occupancy=occupancy,
            deposits_held_paise=deposits_held,
            owner_absorbed_paise=owner_absorbed,
        )

    dt_month_start = _to_bson_date(month_start)
    dt_next_month_start = _to_bson_date(month_end + timedelta(days=1))

    expected_match: dict[str, Any] = {
        "owner_id": owner_id,
        "due_date": {"$gte": dt_month_start, "$lt": dt_next_month_start},
        "cancelled_at": None,
    }
    collected_match: dict[str, Any] = {
        "owner_id": owner_id,
        "paid_on": {"$gte": dt_month_start, "$lt": dt_next_month_start},
        "cancelled_at": None,
        "status": "confirmed",
    }
    if scoped_tenancy_ids is not None:
        ten_in = {"$in": scoped_tenancy_ids}
        expected_match["tenancy_id"] = ten_in
        collected_match["tenancy_id"] = ten_in

    expected_task = (
        db["charges"]
        .aggregate(
            [
                {"$match": expected_match},
                {"$group": {"_id": None, "total": {"$sum": "$amount_paise"}}},
            ]
        )
        .to_list(length=1)
    )
    collected_task = (
        db["payments"]
        .aggregate(
            [
                {"$match": collected_match},
                {"$group": {"_id": None, "total": {"$sum": "$amount_paise"}}},
            ]
        )
        .to_list(length=1)
    )

    # Pending, overdue, and credit share the same single pass over
    # charges/allocations/payments
    cancelled_ch_ids, cancelled_pay_ids = await _fetch_cancelled_ids(
        db, owner_id, scoped_tenancy_ids
    )
    ch_match: dict[str, Any] = {"owner_id": owner_id, "cancelled_at": None}
    pay_match: dict[str, Any] = {
        "owner_id": owner_id,
        "cancelled_at": None,
        "status": "confirmed",
    }
    alloc_match: dict[str, Any] = {"owner_id": owner_id}
    ten_filter: dict[str, Any] = {"owner_id": owner_id}
    if scoped_tenancy_ids is not None:
        ten_in = {"$in": scoped_tenancy_ids}
        ch_match["tenancy_id"] = ten_in
        pay_match["tenancy_id"] = ten_in
        alloc_match["tenancy_id"] = ten_in
        ten_filter["_id"] = ten_in
    if cancelled_ch_ids:
        alloc_match["charge_id"] = {"$nin": cancelled_ch_ids}
    if cancelled_pay_ids:
        alloc_match["payment_id"] = {"$nin": cancelled_pay_ids}

    charges_task = (
        db["charges"]
        .find(
            ch_match,
            {"_id": 1, "tenancy_id": 1, "amount_paise": 1, "due_date": 1},
        )
        .to_list(length=None)
    )
    allocs_task = (
        db["allocations"]
        .aggregate(
            [
                {"$match": alloc_match},
                {
                    "$group": {
                        "_id": {"charge_id": "$charge_id", "tenancy_id": "$tenancy_id"},
                        "allocated": {"$sum": "$amount_paise"},
                    }
                },
            ]
        )
        .to_list(length=None)
    )
    paid_task = (
        db["payments"]
        .aggregate(
            [
                {"$match": pay_match},
                {"$group": {"_id": "$tenancy_id", "paid": {"$sum": "$amount_paise"}}},
            ]
        )
        .to_list(length=None)
    )
    tenancies_task = (
        db["tenancies"]
        .find(ten_filter, {"_id": 1, "grace_days": 1})
        .to_list(length=None)
    )

    (
        occupancy,
        owner_absorbed,
        deposits_held,
        expected_res,
        collected_res,
    ) = await asyncio.gather(
        occupancy_task,
        owner_absorbed_task,
        deposits_held_task,
        expected_task,
        collected_task,
    )
    charge_docs, alloc_groups, paid_groups, tenancy_docs = await asyncio.gather(
        charges_task,
        allocs_task,
        paid_task,
        tenancies_task,
    )

    expected_paise = int(expected_res[0]["total"]) if expected_res else 0
    collected_paise = int(collected_res[0]["total"]) if collected_res else 0

    grace_by_tenancy: dict[PydanticObjectId, int] = {
        cast(PydanticObjectId, t["_id"]): int(t.get("grace_days", 0))
        for t in tenancy_docs
    }
    alloc_by_charge: dict[PydanticObjectId, int] = {}
    alloc_by_tenancy: dict[PydanticObjectId, int] = defaultdict(int)
    for row in alloc_groups:
        grp_id = cast(dict[str, Any], row["_id"])
        cid = cast(PydanticObjectId, grp_id["charge_id"])
        tid = cast(PydanticObjectId, grp_id["tenancy_id"])
        amt = int(row["allocated"])
        alloc_by_charge[cid] = alloc_by_charge.get(cid, 0) + amt
        alloc_by_tenancy[tid] += amt

    pending_paise = 0
    overdue_paise = 0
    for ch in charge_docs:
        cid = cast(PydanticObjectId, ch["_id"])
        tid = cast(PydanticObjectId, ch["tenancy_id"])
        amount = int(ch["amount_paise"])
        due_dt = _from_bson_date(ch["due_date"])
        allocated = min(amount, alloc_by_charge.get(cid, 0))
        outstanding = max(0, amount - allocated)
        if outstanding <= 0:
            continue
        if month_start <= due_dt <= month_end:
            pending_paise += outstanding
        grace = grace_by_tenancy.get(tid, 0)
        st = charge_status(amount, allocated, False)
        if is_overdue(due_dt, grace, today_date, st):
            overdue_paise += outstanding

    credit_paise = 0
    for row in paid_groups:
        tid = cast(PydanticObjectId, row["_id"])
        paid_total = int(row["paid"])
        credit_paise += max(0, paid_total - alloc_by_tenancy.get(tid, 0))

    return DashboardSummaryRead(
        month=resolved_month,
        property_id=str(prop_oid) if prop_oid is not None else None,
        expected_paise=expected_paise,
        collected_paise=collected_paise,
        pending_paise=pending_paise,
        overdue_paise=overdue_paise,
        credit_paise=credit_paise,
        occupancy=occupancy,
        deposits_held_paise=deposits_held,
        owner_absorbed_paise=owner_absorbed,
    )


def _overdue_sort_key(item: OverdueTenancyItem, sort: OverdueSort) -> tuple[Any, ...]:
    if sort == OverdueSort.OLDEST_ASC:
        return (item.oldest_overdue_date, -item.overdue_paise, item.tenancy_id)
    return (-item.overdue_paise, item.oldest_overdue_date, item.tenancy_id)


def _decode_overdue_cursor(cursor: str, sort: OverdueSort) -> tuple[Any, ...]:
    vals = decode_cursor(cursor, 3)
    if sort == OverdueSort.OLDEST_ASC:
        if (
            not isinstance(vals[0], date)
            or not isinstance(vals[1], int)
            or not isinstance(vals[2], str)
        ):
            raise DomainError(
                422,
                ErrorCode.VALIDATION_ERROR,
                "Invalid pagination cursor",
                details={"field": "cursor"},
            )
        return (vals[0], vals[1], vals[2])
    if (
        not isinstance(vals[0], int)
        or not isinstance(vals[1], date)
        or not isinstance(vals[2], str)
    ):
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "Invalid pagination cursor",
            details={"field": "cursor"},
        )
    return (vals[0], vals[1], vals[2])


async def list_overdue_tenancies(
    *,
    owner_id: PydanticObjectId,
    property_id: str | None = None,
    sort: OverdueSort = OverdueSort.OVERDUE_DESC,
    limit: int = DEFAULT_PAGE_LIMIT,
    cursor: str | None = None,
) -> tuple[list[OverdueTenancyItem], str | None]:
    """Return cursor-paginated per-tenancy overdue summaries."""
    effective_limit = clamp_limit(limit)
    cursor_key = (
        _decode_overdue_cursor(cursor, sort)
        if cursor is not None and cursor != ""
        else None
    )
    db = get_database()
    today_date = clock.today()
    _, scoped_tenancy_ids = await _resolve_property_scope(db, owner_id, property_id)

    aggs = await _compute_tenancy_dues_aggs(
        db, owner_id, scoped_tenancy_ids, today_date
    )
    overdue_aggs = [a for a in aggs if a.overdue_paise > 0]
    if not overdue_aggs:
        return [], None

    labels_map = await _fetch_tenancy_labels_map(
        db, owner_id, [a.tenancy_id for a in overdue_aggs]
    )

    items: list[OverdueTenancyItem] = []
    for agg in overdue_aggs:
        lbl = labels_map.get(agg.tenancy_id)
        if lbl is None or agg.oldest_overdue_date is None:
            continue
        days_late = max(1, (today_date - agg.oldest_overdue_date).days)
        items.append(
            OverdueTenancyItem(
                tenancy_id=str(agg.tenancy_id),
                tenancy_status=lbl.tenancy_status,
                unit_id=str(lbl.unit_id),
                unit_name=lbl.unit_name,
                property_id=str(lbl.property_id),
                property_name=lbl.property_name,
                tenant_id=str(lbl.tenant_id),
                tenant_name=lbl.tenant_name,
                tenant_phone=lbl.tenant_phone,
                overdue_paise=agg.overdue_paise,
                outstanding_paise=agg.outstanding_paise,
                overdue_charges_count=agg.overdue_charges_count,
                oldest_overdue_date=agg.oldest_overdue_date,
                days_overdue=days_late,
                last_payment_date=agg.last_payment_date,
            )
        )

    items.sort(key=lambda it: _overdue_sort_key(it, sort))

    if cursor_key is not None:
        items = [it for it in items if _overdue_sort_key(it, sort) > cursor_key]

    next_cursor: str | None = None
    if len(items) > effective_limit:
        items = items[:effective_limit]
        last = items[-1]
        next_cursor = encode_cursor(list(_overdue_sort_key(last, sort)))

    return items, next_cursor


def _who_owes_sort_key(item: WhoOwesItem, sort: WhoOwesSort) -> tuple[Any, ...]:
    if sort == WhoOwesSort.OUTSTANDING_ASC:
        return (
            item.outstanding_paise,
            item.oldest_unpaid_due_date,
            item.tenancy_id,
        )
    if sort == WhoOwesSort.OVERDUE_DESC:
        return (
            -item.overdue_paise,
            -item.outstanding_paise,
            item.oldest_unpaid_due_date,
            item.tenancy_id,
        )
    if sort == WhoOwesSort.DUE_DATE_ASC:
        return (
            item.oldest_unpaid_due_date,
            -item.outstanding_paise,
            item.tenancy_id,
        )
    if sort == WhoOwesSort.TENANT_ASC:
        return (
            item.tenant_name.lower(),
            -item.outstanding_paise,
            item.tenancy_id,
        )
    return (
        -item.outstanding_paise,
        -item.overdue_paise,
        item.oldest_unpaid_due_date,
        item.tenancy_id,
    )


def _decode_who_owes_cursor(cursor: str, sort: WhoOwesSort) -> tuple[Any, ...]:
    expected_len = (
        3
        if sort
        in (
            WhoOwesSort.OUTSTANDING_ASC,
            WhoOwesSort.DUE_DATE_ASC,
            WhoOwesSort.TENANT_ASC,
        )
        else 4
    )
    vals = decode_cursor(cursor, expected_len)
    if sort == WhoOwesSort.OUTSTANDING_ASC:
        if (
            not isinstance(vals[0], int)
            or not isinstance(vals[1], date)
            or not isinstance(vals[2], str)
        ):
            raise DomainError(
                422,
                ErrorCode.VALIDATION_ERROR,
                "Invalid pagination cursor",
                details={"field": "cursor"},
            )
        return (vals[0], vals[1], vals[2])
    if sort == WhoOwesSort.DUE_DATE_ASC:
        if (
            not isinstance(vals[0], date)
            or not isinstance(vals[1], int)
            or not isinstance(vals[2], str)
        ):
            raise DomainError(
                422,
                ErrorCode.VALIDATION_ERROR,
                "Invalid pagination cursor",
                details={"field": "cursor"},
            )
        return (vals[0], vals[1], vals[2])
    if sort == WhoOwesSort.TENANT_ASC:
        if (
            not isinstance(vals[0], str)
            or not isinstance(vals[1], int)
            or not isinstance(vals[2], str)
        ):
            raise DomainError(
                422,
                ErrorCode.VALIDATION_ERROR,
                "Invalid pagination cursor",
                details={"field": "cursor"},
            )
        return (vals[0], vals[1], vals[2])
    if (
        not isinstance(vals[0], int)
        or not isinstance(vals[1], int)
        or not isinstance(vals[2], date)
        or not isinstance(vals[3], str)
    ):
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "Invalid pagination cursor",
            details={"field": "cursor"},
        )
    return (vals[0], vals[1], vals[2], vals[3])


async def list_who_owes(
    *,
    owner_id: PydanticObjectId,
    property_id: str | None = None,
    sort: WhoOwesSort = WhoOwesSort.OUTSTANDING_DESC,
    limit: int = DEFAULT_PAGE_LIMIT,
    cursor: str | None = None,
) -> tuple[list[WhoOwesItem], str | None]:
    """Return cursor-paginated tenancies with outstanding > 0."""
    effective_limit = clamp_limit(limit)
    cursor_key = (
        _decode_who_owes_cursor(cursor, sort)
        if cursor is not None and cursor != ""
        else None
    )
    db = get_database()
    today_date = clock.today()
    _, scoped_tenancy_ids = await _resolve_property_scope(db, owner_id, property_id)

    aggs = await _compute_tenancy_dues_aggs(
        db, owner_id, scoped_tenancy_ids, today_date
    )
    owing_aggs = [a for a in aggs if a.outstanding_paise > 0]
    if not owing_aggs:
        return [], None

    labels_map = await _fetch_tenancy_labels_map(
        db, owner_id, [a.tenancy_id for a in owing_aggs]
    )

    items: list[WhoOwesItem] = []
    for agg in owing_aggs:
        lbl = labels_map.get(agg.tenancy_id)
        if lbl is None or agg.oldest_unpaid_due_date is None:
            continue
        days_late = (
            max(1, (today_date - agg.oldest_overdue_date).days)
            if agg.oldest_overdue_date is not None
            else 0
        )
        items.append(
            WhoOwesItem(
                tenancy_id=str(agg.tenancy_id),
                tenancy_status=lbl.tenancy_status,
                unit_id=str(lbl.unit_id),
                unit_name=lbl.unit_name,
                property_id=str(lbl.property_id),
                property_name=lbl.property_name,
                tenant_id=str(lbl.tenant_id),
                tenant_name=lbl.tenant_name,
                tenant_phone=lbl.tenant_phone,
                outstanding_paise=agg.outstanding_paise,
                overdue_paise=agg.overdue_paise,
                credit_paise=agg.credit_paise,
                oldest_unpaid_due_date=agg.oldest_unpaid_due_date,
                oldest_overdue_date=agg.oldest_overdue_date,
                days_overdue=days_late,
                last_payment_date=agg.last_payment_date,
            )
        )

    items.sort(key=lambda it: _who_owes_sort_key(it, sort))

    if cursor_key is not None:
        items = [it for it in items if _who_owes_sort_key(it, sort) > cursor_key]

    next_cursor: str | None = None
    if len(items) > effective_limit:
        items = items[:effective_limit]
        last = items[-1]
        next_cursor = encode_cursor(list(_who_owes_sort_key(last, sort)))

    return items, next_cursor


async def get_recent_payments(
    *,
    owner_id: PydanticObjectId,
    property_id: str | None = None,
    limit: int = 10,
) -> RecentPaymentsResponse:
    """Return latest confirmed non-cancelled payments with labels."""
    if limit < 1 or limit > 50:
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "limit must be between 1 and 50",
            details={"field": "limit"},
        )

    db = get_database()
    _, scoped_tenancy_ids = await _resolve_property_scope(db, owner_id, property_id)
    if scoped_tenancy_ids is not None and len(scoped_tenancy_ids) == 0:
        return RecentPaymentsResponse(items=[])

    pay_match: dict[str, Any] = {
        "owner_id": owner_id,
        "cancelled_at": None,
        "status": "confirmed",
    }
    if scoped_tenancy_ids is not None:
        pay_match["tenancy_id"] = {"$in": scoped_tenancy_ids}

    pay_docs = (
        await db["payments"]
        .find(
            pay_match,
            {
                "_id": 1,
                "tenancy_id": 1,
                "amount_paise": 1,
                "paid_on": 1,
                "mode": 1,
                "reference": 1,
                "created_at": 1,
            },
        )
        .sort([("paid_on", -1), ("created_at", -1), ("_id", -1)])
        .limit(limit)
        .to_list(length=limit)
    )
    if not pay_docs:
        return RecentPaymentsResponse(items=[])

    pay_ids = [cast(PydanticObjectId, p["_id"]) for p in pay_docs]
    tenancy_ids = [cast(PydanticObjectId, p["tenancy_id"]) for p in pay_docs]
    cancelled_ch_ids, _ = await _fetch_cancelled_ids(db, owner_id, scoped_tenancy_ids)

    alloc_match: dict[str, Any] = {
        "owner_id": owner_id,
        "payment_id": {"$in": pay_ids},
    }
    if cancelled_ch_ids:
        alloc_match["charge_id"] = {"$nin": cancelled_ch_ids}

    alloc_groups_task = (
        db["allocations"]
        .aggregate(
            [
                {"$match": alloc_match},
                {
                    "$group": {
                        "_id": "$payment_id",
                        "allocated": {"$sum": "$amount_paise"},
                    }
                },
            ]
        )
        .to_list(length=None)
    )
    labels_task = _fetch_tenancy_labels_map(db, owner_id, tenancy_ids)
    alloc_groups, labels_map = await asyncio.gather(alloc_groups_task, labels_task)

    alloc_by_payment = {
        cast(PydanticObjectId, row["_id"]): int(row["allocated"])
        for row in alloc_groups
    }

    items: list[RecentPaymentItem] = []
    for p in pay_docs:
        pid = cast(PydanticObjectId, p["_id"])
        tid = cast(PydanticObjectId, p["tenancy_id"])
        lbl = labels_map.get(tid)
        if lbl is None:
            continue
        amount = int(p["amount_paise"])
        allocated = min(amount, alloc_by_payment.get(pid, 0))
        items.append(
            RecentPaymentItem(
                id=str(pid),
                tenancy_id=str(tid),
                unit_id=str(lbl.unit_id),
                unit_name=lbl.unit_name,
                property_id=str(lbl.property_id),
                property_name=lbl.property_name,
                tenant_id=str(lbl.tenant_id),
                tenant_name=lbl.tenant_name,
                amount_paise=amount,
                paid_on=_from_bson_date(p["paid_on"]),
                mode=PaymentMode(str(p["mode"])),
                reference=cast(str | None, p.get("reference")),
                allocated_paise=allocated,
                unallocated_paise=max(0, amount - allocated),
                created_at=_from_bson_datetime(p["created_at"]),
            )
        )
    return RecentPaymentsResponse(items=items)


async def get_upcoming_dues(
    *,
    owner_id: PydanticObjectId,
    property_id: str | None = None,
    days: int = 7,
) -> UpcomingDuesResponse:
    """Return open charges due in [today, today + days]."""
    if days < 1 or days > 90:
        raise DomainError(
            422,
            ErrorCode.VALIDATION_ERROR,
            "days must be between 1 and 90",
            details={"field": "days"},
        )

    db = get_database()
    today_date = clock.today()
    _, scoped_tenancy_ids = await _resolve_property_scope(db, owner_id, property_id)
    if scoped_tenancy_ids is not None and len(scoped_tenancy_ids) == 0:
        return UpcomingDuesResponse(days=days, total_outstanding_paise=0, items=[])

    end_date = today_date + timedelta(days=days)
    ch_match: dict[str, Any] = {
        "owner_id": owner_id,
        "due_date": {
            "$gte": _to_bson_date(today_date),
            "$lt": _to_bson_date(end_date + timedelta(days=1)),
        },
        "cancelled_at": None,
    }
    if scoped_tenancy_ids is not None:
        ch_match["tenancy_id"] = {"$in": scoped_tenancy_ids}

    ch_docs = (
        await db["charges"]
        .find(
            ch_match,
            {
                "_id": 1,
                "tenancy_id": 1,
                "type": 1,
                "label": 1,
                "amount_paise": 1,
                "due_date": 1,
            },
        )
        .to_list(length=None)
    )
    if not ch_docs:
        return UpcomingDuesResponse(days=days, total_outstanding_paise=0, items=[])

    ch_ids = [cast(PydanticObjectId, ch["_id"]) for ch in ch_docs]
    tenancy_ids = [cast(PydanticObjectId, ch["tenancy_id"]) for ch in ch_docs]
    _, cancelled_pay_ids = await _fetch_cancelled_ids(db, owner_id, scoped_tenancy_ids)

    alloc_match: dict[str, Any] = {
        "owner_id": owner_id,
        "charge_id": {"$in": ch_ids},
    }
    if cancelled_pay_ids:
        alloc_match["payment_id"] = {"$nin": cancelled_pay_ids}

    alloc_groups_task = (
        db["allocations"]
        .aggregate(
            [
                {"$match": alloc_match},
                {
                    "$group": {
                        "_id": "$charge_id",
                        "allocated": {"$sum": "$amount_paise"},
                    }
                },
            ]
        )
        .to_list(length=None)
    )
    labels_task = _fetch_tenancy_labels_map(db, owner_id, tenancy_ids)
    alloc_groups, labels_map = await asyncio.gather(alloc_groups_task, labels_task)

    alloc_by_charge = {
        cast(PydanticObjectId, row["_id"]): int(row["allocated"])
        for row in alloc_groups
    }

    items: list[UpcomingDueItem] = []
    total_outstanding = 0
    for ch in ch_docs:
        cid = cast(PydanticObjectId, ch["_id"])
        tid = cast(PydanticObjectId, ch["tenancy_id"])
        lbl = labels_map.get(tid)
        if lbl is None:
            continue
        amount = int(ch["amount_paise"])
        allocated = min(amount, alloc_by_charge.get(cid, 0))
        outstanding = max(0, amount - allocated)
        if outstanding <= 0:
            continue
        due_dt = _from_bson_date(ch["due_date"])
        total_outstanding += outstanding
        items.append(
            UpcomingDueItem(
                charge_id=str(cid),
                tenancy_id=str(tid),
                unit_id=str(lbl.unit_id),
                unit_name=lbl.unit_name,
                property_id=str(lbl.property_id),
                property_name=lbl.property_name,
                tenant_id=str(lbl.tenant_id),
                tenant_name=lbl.tenant_name,
                tenant_phone=lbl.tenant_phone,
                type=ChargeType(str(ch["type"])),
                label=str(ch["label"]),
                amount_paise=amount,
                allocated_paise=allocated,
                outstanding_paise=outstanding,
                due_date=due_dt,
                days_until_due=max(0, (due_dt - today_date).days),
            )
        )

    items.sort(key=lambda it: (it.due_date, -it.outstanding_paise, it.charge_id))
    return UpcomingDuesResponse(
        days=days,
        total_outstanding_paise=total_outstanding,
        items=items,
    )


async def get_vacant_units(
    *,
    owner_id: PydanticObjectId,
    property_id: str | None = None,
) -> VacantUnitsResponse:
    """Return vacant non-archived units whose parent property is not archived."""
    db = get_database()
    today_date = clock.today()
    prop_oid, _ = await _resolve_property_scope(db, owner_id, property_id)

    unit_match: dict[str, Any] = {
        "owner_id": owner_id,
        "archived_at": None,
        "under_maintenance": False,
    }
    if prop_oid is not None:
        unit_match["property_id"] = prop_oid

    pipeline: list[dict[str, Any]] = [
        {"$match": unit_match},
        {
            "$lookup": {
                "from": "properties",
                "let": {"pid": "$property_id"},
                "pipeline": [
                    {
                        "$match": {
                            "$expr": {"$eq": ["$_id", "$$pid"]},
                            "owner_id": owner_id,
                            "archived_at": None,
                        }
                    },
                    {"$project": {"_id": 1, "name": 1}},
                ],
                "as": "active_prop",
            }
        },
        {"$match": {"active_prop": {"$ne": []}}},
        {
            "$lookup": {
                "from": "tenancies",
                "let": {"uid": "$_id"},
                "pipeline": [
                    {
                        "$match": {
                            "$expr": {"$eq": ["$unit_id", "$$uid"]},
                            "owner_id": owner_id,
                            "status": "active",
                            "archived_at": None,
                        }
                    },
                    {"$project": {"_id": 1}},
                ],
                "as": "active_tenancy",
            }
        },
        {"$match": {"active_tenancy": []}},
        {
            "$lookup": {
                "from": "tenancies",
                "let": {"uid": "$_id"},
                "pipeline": [
                    {
                        "$match": {
                            "$expr": {"$eq": ["$unit_id", "$$uid"]},
                            "owner_id": owner_id,
                            "status": "ended",
                            "archived_at": None,
                            "end_date": {"$ne": None},
                        }
                    },
                    {"$sort": {"end_date": -1, "_id": -1}},
                    {"$limit": 1},
                    {"$project": {"end_date": 1}},
                ],
                "as": "last_ended",
            }
        },
        {
            "$project": {
                "_id": 1,
                "name": 1,
                "property_id": 1,
                "property_name": {"$arrayElemAt": ["$active_prop.name", 0]},
                "floor": 1,
                "bhk": 1,
                "area_sqft": 1,
                "listed_rent_paise": 1,
                "last_end_date": {"$arrayElemAt": ["$last_ended.end_date", 0]},
            }
        },
    ]

    docs = await db["units"].aggregate(pipeline).to_list(length=None)
    items: list[VacantUnitItem] = []
    for doc in docs:
        raw_end = doc.get("last_end_date")
        vacant_since = _from_bson_date(raw_end) if raw_end is not None else None
        days_vacant = (
            max(0, (today_date - vacant_since).days)
            if vacant_since is not None
            else None
        )
        items.append(
            VacantUnitItem(
                unit_id=str(doc["_id"]),
                unit_name=str(doc["name"]),
                property_id=str(doc["property_id"]),
                property_name=str(doc.get("property_name", "")),
                floor=cast(str | None, doc.get("floor")),
                bhk=cast(str | None, doc.get("bhk")),
                area_sqft=cast(float | None, doc.get("area_sqft")),
                listed_rent_paise=int(doc["listed_rent_paise"]),
                vacant_since=vacant_since,
                days_vacant=days_vacant,
            )
        )

    items.sort(
        key=lambda it: (
            it.vacant_since is None,
            it.vacant_since or date.max,
            it.property_name.lower(),
            it.unit_name.lower(),
            it.unit_id,
        )
    )
    return VacantUnitsResponse(items=items)
