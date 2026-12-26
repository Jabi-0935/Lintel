# pyright: strict
"""Utility Bills service: unit/property bills, split preview, edit/cancel, audit."""

from __future__ import annotations

import asyncio
import calendar
import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from typing import TYPE_CHECKING, Any

from beanie import PydanticObjectId
from motor.motor_asyncio import AsyncIOMotorClientSession

from app.core import clock
from app.core.db import get_current_session, transaction
from app.core.errors import DomainError, ErrorCode
from app.core.pagination import DEFAULT_PAGE_LIMIT, PageResult, paginate
from app.domain.splits import SplitMode, split_property_bill
from app.modules.audit import service as audit_service
from app.modules.billing import service as billing_service
from app.modules.billing.schemas import ChargeRead, ChargeType
from app.modules.billing.service import BillChargeSpec
from app.modules.bills.models import Bill, BillScope, BillShare
from app.modules.bills.schemas import (
    BillCancelRequest,
    BillCreate,
    BillManualShareInput,
    BillPreviewShareRead,
    BillPreviewSplitRequest,
    BillPreviewSplitResponse,
    BillRead,
    BillShareRead,
    BillUpdate,
)
from app.modules.documents import service as documents_service
from app.modules.properties import service as properties_service
from app.modules.properties.schemas import PropertyRead, UtilityType
from app.modules.tenancies import service as tenancies_service
from app.modules.tenancies.schemas import TenancyRead
from app.modules.units import service as units_service
from app.modules.units.schemas import UnitRead

if TYPE_CHECKING:
    from app.modules.tenancies.models import Tenancy

_PERIOD_YM_RE = re.compile(r"^(\d{4})-(0[1-9]|1[0-2])$")


@dataclass(frozen=True, slots=True)
class _ResolvedShare:
    unit_id: PydanticObjectId
    unit_name: str
    tenancy_id: PydanticObjectId
    tenant_id: PydanticObjectId
    tenant_name: str | None
    amount_paise: int


@dataclass(frozen=True, slots=True)
class _ComputedBillPlan:
    shares: list[_ResolvedShare]
    owner_absorbed_paise: int
    warnings: list[str]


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


def _resolve_bill_period(
    period_start: date | None,
    period_end: date | None,
) -> tuple[date, date]:
    if period_start is None and period_end is None:
        today = clock.today()
        last_day = calendar.monthrange(today.year, today.month)[1]
        return date(today.year, today.month, 1), date(today.year, today.month, last_day)
    if period_start is not None and period_end is None:
        last_day = calendar.monthrange(period_start.year, period_start.month)[1]
        resolved_end = date(period_start.year, period_start.month, last_day)
        return period_start, resolved_end
    if period_start is None and period_end is not None:
        resolved_start = date(period_end.year, period_end.month, 1)
        return resolved_start, period_end
    assert period_start is not None and period_end is not None
    if period_end < period_start:
        raise DomainError(
            422,
            ErrorCode.BILL_PERIOD_INVALID,
            "period_end must be on or after period_start",
            details={"field": "period_end"},
        )
    return period_start, period_end


def _validate_period_bounds(period_start: date, period_end: date) -> None:
    if period_end < period_start:
        raise DomainError(
            422,
            ErrorCode.BILL_PERIOD_INVALID,
            "period_end must be on or after period_start",
            details={"field": "period_end"},
        )


def _bill_charge_label(
    utility_type: UtilityType,
    period_start: date,
    period_end: date,
    *,
    bill_number: str | None = None,
) -> str:
    type_label = utility_type.value.capitalize()
    last_day = calendar.monthrange(period_start.year, period_start.month)[1]
    if (
        period_start.day == 1
        and period_start.year == period_end.year
        and period_start.month == period_end.month
        and period_end.day == last_day
    ):
        period_str = period_start.strftime("%b %Y")
    else:
        period_str = (
            f"{period_start.strftime('%d %b %Y')} - {period_end.strftime('%d %b %Y')}"
        )
    base = f"{type_label} Bill ({period_str})"
    if bill_number:
        return f"{base} · #{bill_number}"
    return base


def _bill_snapshot(bill: Bill) -> dict[str, Any]:
    return {
        "id": str(bill.id) if bill.id is not None else None,
        "scope": bill.scope.value,
        "property_id": str(bill.property_id),
        "unit_id": str(bill.unit_id) if bill.unit_id is not None else None,
        "type": bill.type.value,
        "period_start": bill.period_start.isoformat(),
        "period_end": bill.period_end.isoformat(),
        "amount_paise": bill.amount_paise,
        "units_consumed": bill.units_consumed,
        "bill_number": bill.bill_number,
        "bill_due_date": (
            bill.bill_due_date.isoformat() if bill.bill_due_date else None
        ),
        "bill_document_id": (
            str(bill.bill_document_id) if bill.bill_document_id is not None else None
        ),
        "split_mode": bill.split_mode.value if bill.split_mode is not None else None,
        "charge_tenant": bill.charge_tenant,
        "shares": [
            {
                "unit_id": str(s.unit_id),
                "tenancy_id": str(s.tenancy_id) if s.tenancy_id is not None else None,
                "amount_paise": s.amount_paise,
                "charge_id": str(s.charge_id) if s.charge_id is not None else None,
            }
            for s in bill.shares
        ],
        "owner_absorbed_paise": bill.owner_absorbed_paise,
        "notes": bill.notes,
        "is_edited": bill.is_edited,
        "last_edited_at": (
            bill.last_edited_at.isoformat() if bill.last_edited_at else None
        ),
        "cancelled_at": bill.cancelled_at.isoformat() if bill.cancelled_at else None,
        "cancel_reason": bill.cancel_reason,
    }


def _select_tenancy_for_unit(
    tenancies: Sequence[Tenancy],
    unit_id: PydanticObjectId,
    period_end: date,
) -> Tenancy | None:
    """Pick the active overlapping tenancy for a unit; prefer active on period_end."""
    matching = [t for t in tenancies if t.unit_id == unit_id]
    if not matching:
        return None
    if len(matching) == 1:
        return matching[0]

    active_on_end = [
        t
        for t in matching
        if t.start_date <= period_end
        and (t.end_date is None or t.end_date >= period_end)
    ]
    if active_on_end:
        return max(
            active_on_end,
            key=lambda t: (t.start_date, str(t.id)),
        )
    return max(
        matching,
        key=lambda t: (t.end_date or date.max, t.start_date, str(t.id)),
    )


async def _list_all_property_units(
    owner_id: PydanticObjectId,
    property_id: str,
) -> list[UnitRead]:
    """Fetch all non-archived units for a property ordered by (name, id)."""
    all_units: list[UnitRead] = []
    cursor: str | None = None
    while True:
        batch, cursor = await units_service.list_property_units(
            owner_id=owner_id,
            property_id=property_id,
            include_archived=False,
            limit=100,
            cursor=cursor,
        )
        all_units.extend(batch)
        if cursor is None:
            break
    return all_units


async def _compute_unit_bill_plan(
    owner_id: PydanticObjectId,
    *,
    unit: UnitRead,
    period_start: date,
    period_end: date,
    amount_paise: int,
    charge_tenant: bool,
    include_tenant_names: bool = True,
    session: AsyncIOMotorClientSession | None = None,
) -> _ComputedBillPlan:
    if not charge_tenant:
        return _ComputedBillPlan(
            shares=[],
            owner_absorbed_paise=amount_paise,
            warnings=["Owner pays mode selected; entire bill absorbed by owner."],
        )

    unit_oid = PydanticObjectId(unit.id)
    overlapping = await tenancies_service.list_tenancies_overlapping_period(
        owner_id,
        [unit_oid],
        period_start,
        period_end,
        session=session,
    )
    selected = _select_tenancy_for_unit(overlapping, unit_oid, period_end)
    if selected is None or selected.id is None:
        return _ComputedBillPlan(
            shares=[],
            owner_absorbed_paise=amount_paise,
            warnings=[
                "Unit was vacant during billing period; entire bill absorbed by owner."
            ],
        )

    tenant_name: str | None = None
    if include_tenant_names:
        if unit.current_tenancy is not None and unit.current_tenancy.tenancy_id == str(
            selected.id
        ):
            tenant_name = unit.current_tenancy.tenant_name
        else:
            try:
                t_detail = await tenancies_service.get_tenancy_detail(
                    owner_id=owner_id, tenancy_id=selected.id
                )
                if t_detail.tenant_summary is not None:
                    tenant_name = t_detail.tenant_summary.full_name
            except DomainError:
                tenant_name = None

    return _ComputedBillPlan(
        shares=[
            _ResolvedShare(
                unit_id=unit_oid,
                unit_name=unit.name,
                tenancy_id=selected.id,
                tenant_id=selected.tenant_id,
                tenant_name=tenant_name,
                amount_paise=amount_paise,
            )
        ],
        owner_absorbed_paise=0,
        warnings=[],
    )


async def _compute_property_bill_plan(
    owner_id: PydanticObjectId,
    *,
    property_id: str,
    period_start: date,
    period_end: date,
    amount_paise: int,
    split_mode: SplitMode,
    manual_shares: Sequence[BillManualShareInput] | None,
    include_tenant_names: bool = True,
    session: AsyncIOMotorClientSession | None = None,
) -> _ComputedBillPlan:
    units = await _list_all_property_units(owner_id, property_id)
    unit_oids = [PydanticObjectId(u.id) for u in units]

    overlapping = await tenancies_service.list_tenancies_overlapping_period(
        owner_id,
        unit_oids,
        period_start,
        period_end,
        session=session,
    )

    eligible_unit_ids: list[str] = []
    eligible_info: dict[str, tuple[UnitRead, Tenancy]] = {}
    vacant_count = 0

    for unit in units:
        u_oid = PydanticObjectId(unit.id)
        selected = _select_tenancy_for_unit(overlapping, u_oid, period_end)
        if selected is not None and selected.id is not None:
            eligible_unit_ids.append(unit.id)
            eligible_info[unit.id] = (unit, selected)
        else:
            vacant_count += 1

    manual_map: dict[str, int] | None = None
    if split_mode == SplitMode.MANUAL:
        if manual_shares is None:
            raise DomainError(
                422,
                ErrorCode.BILL_SPLIT_INVALID,
                "manual_shares is required when split_mode is 'manual'",
                details={"field": "manual_shares"},
            )
        manual_map = {}
        for item in manual_shares:
            if item.unit_id in manual_map:
                raise DomainError(
                    422,
                    ErrorCode.BILL_SPLIT_INVALID,
                    f"Duplicate unit_id '{item.unit_id}' in manual_shares",
                    details={"unit_id": item.unit_id},
                )
            manual_map[item.unit_id] = item.amount_paise

    split_result = split_property_bill(
        amount_paise,
        split_mode,
        eligible_unit_ids,
        manual_shares=manual_map,
    )

    tenancy_ids_to_lookup: list[PydanticObjectId] = []
    for s in split_result.shares:
        tid = eligible_info[s.unit_id][1].id
        if tid is not None:
            tenancy_ids_to_lookup.append(tid)
    tenant_names_by_tenancy: dict[PydanticObjectId, str] = {}
    if include_tenant_names and tenancy_ids_to_lookup:
        active_session = session or get_current_session()
        if active_session is not None:
            t_pairs = [
                await _safe_get_tenancy(owner_id, tid) for tid in tenancy_ids_to_lookup
            ]
        else:
            t_pairs = await asyncio.gather(
                *(_safe_get_tenancy(owner_id, tid) for tid in tenancy_ids_to_lookup)
            )
        for tid, res in t_pairs:
            if res is not None and res.tenant_summary is not None:
                tenant_names_by_tenancy[tid] = res.tenant_summary.full_name

    resolved_shares: list[_ResolvedShare] = []
    for share in split_result.shares:
        unit_read, tenancy_doc = eligible_info[share.unit_id]
        assert tenancy_doc.id is not None
        resolved_shares.append(
            _ResolvedShare(
                unit_id=PydanticObjectId(unit_read.id),
                unit_name=unit_read.name,
                tenancy_id=tenancy_doc.id,
                tenant_id=tenancy_doc.tenant_id,
                tenant_name=tenant_names_by_tenancy.get(tenancy_doc.id),
                amount_paise=share.amount_paise,
            )
        )

    warnings = list(split_result.warnings)
    if (
        split_mode == SplitMode.EQUAL
        and vacant_count > 0
        and len(eligible_unit_ids) > 0
    ):
        warnings.append(f"{vacant_count} vacant unit(s) excluded from split.")

    return _ComputedBillPlan(
        shares=resolved_shares,
        owner_absorbed_paise=split_result.owner_absorbed,
        warnings=warnings,
    )


def _assert_bill_sum_invariant(
    shares: Sequence[_ResolvedShare] | Sequence[BillShare],
    owner_absorbed_paise: int,
    amount_paise: int,
) -> None:
    total = sum(s.amount_paise for s in shares) + owner_absorbed_paise
    if total != amount_paise:
        raise DomainError(
            422,
            ErrorCode.BILL_SPLIT_INVALID,
            "Sum of shares plus owner_absorbed_paise must equal bill amount_paise",
            details={"sum": total, "amount_paise": amount_paise},
        )


def _build_charge_specs(
    *,
    plan: _ComputedBillPlan,
    utility_type: UtilityType,
    period_start: date,
    period_end: date,
    bill_due_date: date | None,
    bill_number: str | None,
    notes: str | None,
) -> list[BillChargeSpec]:
    due_date = bill_due_date or period_end
    label = _bill_charge_label(
        utility_type, period_start, period_end, bill_number=bill_number
    )
    charge_type = ChargeType(utility_type.value)
    return [
        BillChargeSpec(
            tenancy_id=share.tenancy_id,
            charge_type=charge_type,
            label=label,
            amount_paise=share.amount_paise,
            due_date=due_date,
            period_start=period_start,
            period_end=period_end,
            notes=notes,
        )
        for share in plan.shares
        if share.amount_paise > 0
    ]


# ---------------------------------------------------------------------------
# Read enrichment
# ---------------------------------------------------------------------------


async def _safe_get_property(
    owner_id: PydanticObjectId, prop_id: PydanticObjectId
) -> tuple[PydanticObjectId, PropertyRead | None]:
    try:
        return prop_id, await properties_service.get_property_detail(
            owner_id=owner_id, property_id=prop_id
        )
    except DomainError:
        return prop_id, None


async def _safe_get_unit(
    owner_id: PydanticObjectId, unit_id: PydanticObjectId
) -> tuple[PydanticObjectId, UnitRead | None]:
    try:
        return unit_id, await units_service.get_unit_detail(
            owner_id=owner_id, unit_id=unit_id
        )
    except DomainError:
        return unit_id, None


async def _safe_get_tenancy(
    owner_id: PydanticObjectId, tenancy_id: PydanticObjectId
) -> tuple[PydanticObjectId, TenancyRead | None]:
    try:
        return tenancy_id, await tenancies_service.get_tenancy_detail(
            owner_id=owner_id, tenancy_id=tenancy_id
        )
    except DomainError:
        return tenancy_id, None


async def _safe_get_charge(
    owner_id: PydanticObjectId, charge_id: PydanticObjectId
) -> tuple[PydanticObjectId, ChargeRead | None]:
    try:
        return charge_id, await billing_service.get_charge_detail(
            owner_id=owner_id, charge_id=charge_id
        )
    except DomainError:
        return charge_id, None


async def _enrich_bills(
    owner_id: PydanticObjectId,
    bills: Sequence[Bill],
    *,
    warnings_by_bill_id: dict[PydanticObjectId, list[str]] | None = None,
) -> list[BillRead]:
    if not bills:
        return []

    prop_ids = list(dict.fromkeys(b.property_id for b in bills))
    unit_ids = list(
        dict.fromkeys(
            uid
            for b in bills
            for uid in ([b.unit_id] if b.unit_id is not None else [])
            + [s.unit_id for s in b.shares]
        )
    )
    tenancy_ids = list(
        dict.fromkeys(
            s.tenancy_id for b in bills for s in b.shares if s.tenancy_id is not None
        )
    )
    charge_ids = list(
        dict.fromkeys(
            s.charge_id for b in bills for s in b.shares if s.charge_id is not None
        )
    )

    if get_current_session() is not None:
        prop_pairs = [await _safe_get_property(owner_id, pid) for pid in prop_ids]
        unit_pairs = [await _safe_get_unit(owner_id, uid) for uid in unit_ids]
        tenancy_pairs = [await _safe_get_tenancy(owner_id, tid) for tid in tenancy_ids]
        charge_pairs = [await _safe_get_charge(owner_id, cid) for cid in charge_ids]
    else:
        prop_pairs, unit_pairs, tenancy_pairs, charge_pairs = await asyncio.gather(
            asyncio.gather(*(_safe_get_property(owner_id, pid) for pid in prop_ids)),
            asyncio.gather(*(_safe_get_unit(owner_id, uid) for uid in unit_ids)),
            asyncio.gather(*(_safe_get_tenancy(owner_id, tid) for tid in tenancy_ids)),
            asyncio.gather(*(_safe_get_charge(owner_id, cid) for cid in charge_ids)),
        )

    prop_map = {pid: val for pid, val in prop_pairs if val is not None}
    unit_map = {uid: val for uid, val in unit_pairs if val is not None}
    tenancy_map = {tid: val for tid, val in tenancy_pairs if val is not None}
    charge_map = {cid: val for cid, val in charge_pairs if val is not None}

    results: list[BillRead] = []
    for bill in bills:
        assert bill.id is not None
        prop = prop_map.get(bill.property_id)
        unit = unit_map.get(bill.unit_id) if bill.unit_id is not None else None

        shares_read: list[BillShareRead] = []
        for s in bill.shares:
            s_unit = unit_map.get(s.unit_id)
            s_tenancy = (
                tenancy_map.get(s.tenancy_id) if s.tenancy_id is not None else None
            )
            s_charge = charge_map.get(s.charge_id) if s.charge_id is not None else None

            tenant_id: str | None = None
            tenant_name: str | None = None
            if s_tenancy is not None and s_tenancy.tenant_summary is not None:
                tenant_id = s_tenancy.tenant_summary.id
                tenant_name = s_tenancy.tenant_summary.full_name
            elif s_tenancy is not None:
                tenant_id = s_tenancy.tenant_id

            shares_read.append(
                BillShareRead(
                    unit_id=str(s.unit_id),
                    unit_name=s_unit.name if s_unit is not None else None,
                    tenancy_id=str(s.tenancy_id) if s.tenancy_id is not None else None,
                    tenant_id=tenant_id,
                    tenant_name=tenant_name,
                    amount_paise=s.amount_paise,
                    charge_id=str(s.charge_id) if s.charge_id is not None else None,
                    charge_status=s_charge.status if s_charge is not None else None,
                    charge_allocated_paise=(
                        s_charge.allocated_paise if s_charge is not None else None
                    ),
                    charge_outstanding_paise=(
                        s_charge.outstanding_paise if s_charge is not None else None
                    ),
                    charge_is_overdue=(
                        s_charge.is_overdue if s_charge is not None else None
                    ),
                )
            )

        warnings: list[str] = []
        if warnings_by_bill_id and bill.id in warnings_by_bill_id:
            warnings = list(warnings_by_bill_id[bill.id])
        elif bill.owner_absorbed_paise > 0 and not bill.shares:
            if bill.scope == BillScope.UNIT and not bill.charge_tenant:
                warnings.append("Owner pays mode; entire bill absorbed by owner.")
            elif (
                bill.scope == BillScope.PROPERTY
                and bill.split_mode == SplitMode.OWNER_PAYS
            ):
                warnings.append("Owner pays mode; entire bill absorbed by owner.")
            else:
                warnings.append(
                    "No occupied units in billing period; "
                    "entire bill absorbed by owner."
                )

        results.append(
            BillRead(
                id=str(bill.id),
                owner_id=str(bill.owner_id),
                scope=bill.scope,
                property_id=str(bill.property_id),
                property_name=prop.name if prop is not None else None,
                unit_id=str(bill.unit_id) if bill.unit_id is not None else None,
                unit_name=unit.name if unit is not None else None,
                type=bill.type,
                period_start=bill.period_start,
                period_end=bill.period_end,
                amount_paise=bill.amount_paise,
                units_consumed=bill.units_consumed,
                bill_number=bill.bill_number,
                bill_due_date=bill.bill_due_date,
                bill_document_id=(
                    str(bill.bill_document_id)
                    if bill.bill_document_id is not None
                    else None
                ),
                split_mode=bill.split_mode,
                charge_tenant=bill.charge_tenant,
                shares=shares_read,
                owner_absorbed_paise=bill.owner_absorbed_paise,
                warnings=warnings,
                notes=bill.notes,
                is_edited=bill.is_edited,
                last_edited_at=bill.last_edited_at,
                cancelled_at=bill.cancelled_at,
                cancel_reason=bill.cancel_reason,
                created_at=bill.created_at,
                updated_at=bill.updated_at,
            )
        )
    return results


# ---------------------------------------------------------------------------
# Public API service operations
# ---------------------------------------------------------------------------


async def preview_bill_split(
    *,
    owner_id: PydanticObjectId,
    payload: BillPreviewSplitRequest,
) -> BillPreviewSplitResponse:
    """Preview property-scope utility bill split without persisting anything."""
    _validate_period_bounds(payload.period_start, payload.period_end)
    prop = await properties_service.get_property_or_404(
        owner_id, payload.property_id, include_archived=True
    )
    assert prop.id is not None

    plan = await _compute_property_bill_plan(
        owner_id,
        property_id=str(prop.id),
        period_start=payload.period_start,
        period_end=payload.period_end,
        amount_paise=payload.amount_paise,
        split_mode=payload.split_mode,
        manual_shares=payload.manual_shares,
    )
    _assert_bill_sum_invariant(
        plan.shares, plan.owner_absorbed_paise, payload.amount_paise
    )

    return BillPreviewSplitResponse(
        shares=[
            BillPreviewShareRead(
                unit_id=str(s.unit_id),
                unit_name=s.unit_name,
                tenancy_id=str(s.tenancy_id),
                tenant_id=str(s.tenant_id),
                tenant_name=s.tenant_name,
                amount_paise=s.amount_paise,
            )
            for s in plan.shares
        ],
        owner_absorbed_paise=plan.owner_absorbed_paise,
        warnings=plan.warnings,
    )


async def create_bill(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    payload: BillCreate,
) -> BillRead:
    """Create a unit- or property-scope utility bill + charges in one transaction."""
    period_start, period_end = _resolve_bill_period(
        payload.period_start, payload.period_end
    )
    prop = await properties_service.get_property_or_404(
        owner_id, payload.property_id, include_archived=True
    )
    assert prop.id is not None

    unit_read: UnitRead | None = None
    unit_oid: PydanticObjectId | None = None
    resolved_split_mode: SplitMode | None = payload.split_mode

    if payload.scope == BillScope.UNIT:
        if payload.unit_id is None:
            raise DomainError(
                422,
                ErrorCode.VALIDATION_ERROR,
                "unit_id is required when scope is 'unit'",
                details={"field": "unit_id"},
            )
        if payload.split_mode is not None or payload.manual_shares is not None:
            raise DomainError(
                422,
                ErrorCode.BILL_SPLIT_INVALID,
                "split_mode and manual_shares are only allowed for property bills",
                details={"field": "split_mode"},
            )
        unit_doc = await units_service.get_unit_or_404(
            owner_id, payload.unit_id, include_archived=True
        )
        assert unit_doc.id is not None
        if unit_doc.property_id != prop.id:
            raise DomainError(
                422,
                ErrorCode.VALIDATION_ERROR,
                "unit_id does not belong to property_id",
                details={"field": "unit_id"},
            )
        unit_oid = unit_doc.id
        unit_read = await units_service.get_unit_detail(
            owner_id=owner_id, unit_id=unit_doc.id
        )
        resolved_split_mode = None
    else:
        if payload.unit_id is not None:
            raise DomainError(
                422,
                ErrorCode.VALIDATION_ERROR,
                "unit_id must not be provided when scope is 'property'",
                details={"field": "unit_id"},
            )
        if payload.split_mode is None:
            raise DomainError(
                422,
                ErrorCode.BILL_SPLIT_INVALID,
                "split_mode is required when scope is 'property'",
                details={"field": "split_mode"},
            )
        resolved_split_mode = payload.split_mode

    bill_doc_oid: PydanticObjectId | None = None
    if payload.bill_document_id is not None:
        doc = await documents_service.ensure_owned_document(
            owner_id, payload.bill_document_id
        )
        bill_doc_oid = doc.id

    async def _apply(
        session: AsyncIOMotorClientSession,
    ) -> tuple[Bill, list[str]]:
        if payload.scope == BillScope.UNIT:
            assert unit_read is not None
            plan = await _compute_unit_bill_plan(
                owner_id,
                unit=unit_read,
                period_start=period_start,
                period_end=period_end,
                amount_paise=payload.amount_paise,
                charge_tenant=payload.charge_tenant,
                include_tenant_names=False,
                session=session,
            )
        else:
            assert resolved_split_mode is not None
            plan = await _compute_property_bill_plan(
                owner_id,
                property_id=str(prop.id),
                period_start=period_start,
                period_end=period_end,
                amount_paise=payload.amount_paise,
                split_mode=resolved_split_mode,
                manual_shares=payload.manual_shares,
                include_tenant_names=False,
                session=session,
            )

        _assert_bill_sum_invariant(
            plan.shares, plan.owner_absorbed_paise, payload.amount_paise
        )

        bill_oid = PydanticObjectId()
        due_date = payload.bill_due_date or period_end
        label = _bill_charge_label(
            payload.type,
            period_start,
            period_end,
            bill_number=payload.bill_number,
        )
        charge_type = ChargeType(payload.type.value)

        persisted_shares: list[BillShare] = []
        for share in plan.shares:
            created_charge = await billing_service.create_charge_from_bill(
                owner_id=owner_id,
                actor_id=actor_id,
                tenancy_id=share.tenancy_id,
                charge_type=charge_type,
                label=label,
                amount_paise=share.amount_paise,
                due_date=due_date,
                bill_id=bill_oid,
                period_start=period_start,
                period_end=period_end,
                notes=payload.notes,
                session=session,
            )
            assert created_charge.id is not None
            persisted_shares.append(
                BillShare(
                    unit_id=share.unit_id,
                    tenancy_id=share.tenancy_id,
                    amount_paise=share.amount_paise,
                    charge_id=created_charge.id,
                )
            )

        _assert_bill_sum_invariant(
            persisted_shares, plan.owner_absorbed_paise, payload.amount_paise
        )

        assert prop.id is not None
        bill = Bill(
            id=bill_oid,
            owner_id=owner_id,
            scope=payload.scope,
            property_id=prop.id,
            unit_id=unit_oid,
            type=payload.type,
            period_start=period_start,
            period_end=period_end,
            amount_paise=payload.amount_paise,
            units_consumed=payload.units_consumed,
            bill_number=payload.bill_number,
            bill_due_date=payload.bill_due_date,
            bill_document_id=bill_doc_oid,
            split_mode=resolved_split_mode,
            charge_tenant=payload.charge_tenant,
            shares=persisted_shares,
            owner_absorbed_paise=plan.owner_absorbed_paise,
            notes=payload.notes,
        )
        await bill.insert(session=session)
        await audit_service.record(
            owner_id=owner_id,
            actor_id=actor_id,
            entity_type="bill",
            entity_id=bill_oid,
            action="create",
            before=None,
            after=_bill_snapshot(bill),
            session=session,
        )
        return bill, plan.warnings

    async with transaction() as session:
        created_bill, warnings = await _apply(session)

    assert created_bill.id is not None
    enriched = await _enrich_bills(
        owner_id,
        [created_bill],
        warnings_by_bill_id={created_bill.id: warnings},
    )
    return enriched[0]


async def get_bill_detail(
    *,
    owner_id: PydanticObjectId,
    bill_id: str | PydanticObjectId,
) -> BillRead:
    bill = await Bill.get_owned_or_404(
        owner_id,
        bill_id,
        include_archived=True,
        not_found_message="Bill not found",
    )
    enriched = await _enrich_bills(owner_id, [bill])
    return enriched[0]


async def list_bills(
    *,
    owner_id: PydanticObjectId,
    property_id: str | None = None,
    unit_id: str | None = None,
    tenancy_id: str | None = None,
    bill_type: UtilityType | None = None,
    period: str | None = None,
    include_cancelled: bool = True,
    limit: int = DEFAULT_PAGE_LIMIT,
    cursor: str | None = None,
) -> tuple[list[BillRead], str | None]:
    """List owner-scoped utility bills ordered by period_start descending."""
    criteria: list[Any] = []

    if property_id is not None:
        prop_oid = _parse_object_id(property_id, "property_id")
        criteria.append(Bill.property_id == prop_oid)

    if unit_id is not None:
        unit_oid = _parse_object_id(unit_id, "unit_id")
        criteria.append(
            {
                "$or": [
                    {"unit_id": unit_oid},
                    {"shares.unit_id": unit_oid},
                ]
            }
        )

    if tenancy_id is not None:
        tenancy_oid = _parse_object_id(tenancy_id, "tenancy_id")
        criteria.append({"shares.tenancy_id": tenancy_oid})

    if bill_type is not None:
        criteria.append(Bill.type == bill_type)

    if period is not None:
        month_start, month_end = _parse_period_ym(period)
        criteria.append(
            {
                "period_start": {"$lte": month_end},
                "period_end": {"$gte": month_start},
            }
        )

    if not include_cancelled:
        criteria.append({"cancelled_at": None})

    query = Bill.find_owned(owner_id, *criteria)
    page: PageResult[Bill] = await paginate(
        query,
        limit=limit,
        cursor=cursor,
        sort=[("period_start", -1), ("_id", -1)],
    )
    items = await _enrich_bills(owner_id, page.items)
    return items, page.next_cursor


async def update_bill(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    bill_id: str | PydanticObjectId,
    payload: BillUpdate,
) -> BillRead:
    """Edit a utility bill, transactionally replace linked charges, and audit."""
    non_nullable = (
        "type",
        "period_start",
        "period_end",
        "amount_paise",
        "charge_tenant",
    )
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

    bill_doc_oid_set = "bill_document_id" in payload.model_fields_set
    new_bill_doc_oid: PydanticObjectId | None = None
    if bill_doc_oid_set and payload.bill_document_id is not None:
        doc = await documents_service.ensure_owned_document(
            owner_id, payload.bill_document_id
        )
        new_bill_doc_oid = doc.id

    async def _apply(
        session: AsyncIOMotorClientSession,
    ) -> tuple[Bill, list[str]]:
        bill = await Bill.get_owned_or_404(
            owner_id,
            bill_id,
            include_archived=True,
            session=session,
            not_found_message="Bill not found",
        )
        assert bill.id is not None
        if bill.cancelled_at is not None:
            raise DomainError(
                409,
                ErrorCode.CONFLICT,
                "Cancelled bill cannot be edited.",
                details={"bill_id": str(bill.id)},
            )

        if bill.scope == BillScope.UNIT and (
            payload.split_mode is not None
            or (
                "manual_shares" in payload.model_fields_set
                and payload.manual_shares is not None
            )
        ):
            raise DomainError(
                422,
                ErrorCode.BILL_SPLIT_INVALID,
                "split_mode and manual_shares are only allowed for property bills",
                details={"field": "split_mode"},
            )

        if (
            bill.scope == BillScope.PROPERTY
            and "split_mode" in payload.model_fields_set
            and payload.split_mode is None
        ):
            raise DomainError(
                422,
                ErrorCode.BILL_SPLIT_INVALID,
                "split_mode cannot be null for property bills",
                details={"field": "split_mode"},
            )

        before = _bill_snapshot(bill)

        new_type = payload.type if payload.type is not None else bill.type
        new_period_start = (
            payload.period_start
            if payload.period_start is not None
            else bill.period_start
        )
        new_period_end = (
            payload.period_end if payload.period_end is not None else bill.period_end
        )
        _validate_period_bounds(new_period_start, new_period_end)

        new_amount_paise = (
            payload.amount_paise
            if payload.amount_paise is not None
            else bill.amount_paise
        )
        new_units_consumed = (
            payload.units_consumed
            if "units_consumed" in payload.model_fields_set
            else bill.units_consumed
        )
        new_bill_number = (
            payload.bill_number
            if "bill_number" in payload.model_fields_set
            else bill.bill_number
        )
        new_bill_due_date = (
            payload.bill_due_date
            if "bill_due_date" in payload.model_fields_set
            else bill.bill_due_date
        )
        new_bill_doc = new_bill_doc_oid if bill_doc_oid_set else bill.bill_document_id
        new_split_mode = (
            payload.split_mode if payload.split_mode is not None else bill.split_mode
        )
        new_charge_tenant = (
            payload.charge_tenant
            if payload.charge_tenant is not None
            else bill.charge_tenant
        )
        new_notes = payload.notes if "notes" in payload.model_fields_set else bill.notes

        # Determine manual shares for property-scope manual split
        effective_manual_shares: list[BillManualShareInput] | None = None
        if bill.scope == BillScope.PROPERTY and new_split_mode == SplitMode.MANUAL:
            if "manual_shares" in payload.model_fields_set:
                effective_manual_shares = payload.manual_shares
            elif bill.split_mode == SplitMode.MANUAL:
                effective_manual_shares = [
                    BillManualShareInput(
                        unit_id=str(s.unit_id),
                        amount_paise=s.amount_paise,
                    )
                    for s in bill.shares
                ]

        charge_affecting_change = any(
            field in payload.model_fields_set
            for field in (
                "type",
                "period_start",
                "period_end",
                "amount_paise",
                "bill_due_date",
                "bill_number",
                "split_mode",
                "manual_shares",
                "charge_tenant",
                "notes",
            )
        )

        warnings: list[str] = []
        if charge_affecting_change:
            if bill.scope == BillScope.UNIT:
                assert bill.unit_id is not None
                unit_detail = await units_service.get_unit_detail(
                    owner_id=owner_id, unit_id=bill.unit_id
                )
                plan = await _compute_unit_bill_plan(
                    owner_id,
                    unit=unit_detail,
                    period_start=new_period_start,
                    period_end=new_period_end,
                    amount_paise=new_amount_paise,
                    charge_tenant=new_charge_tenant,
                    include_tenant_names=False,
                    session=session,
                )
            else:
                assert new_split_mode is not None
                plan = await _compute_property_bill_plan(
                    owner_id,
                    property_id=str(bill.property_id),
                    period_start=new_period_start,
                    period_end=new_period_end,
                    amount_paise=new_amount_paise,
                    split_mode=new_split_mode,
                    manual_shares=effective_manual_shares,
                    include_tenant_names=False,
                    session=session,
                )

            _assert_bill_sum_invariant(
                plan.shares, plan.owner_absorbed_paise, new_amount_paise
            )
            warnings = plan.warnings

            specs = _build_charge_specs(
                plan=plan,
                utility_type=new_type,
                period_start=new_period_start,
                period_end=new_period_end,
                bill_due_date=new_bill_due_date,
                bill_number=new_bill_number,
                notes=new_notes,
            )
            new_charges = await billing_service.replace_charges_for_bill(
                owner_id=owner_id,
                actor_id=actor_id,
                bill_id=bill.id,
                new_charges=specs,
                cancel_reason="Utility bill updated",
                session=session,
            )
            charge_by_key = {
                (ch.unit_id, ch.tenancy_id): ch
                for ch in new_charges
                if ch.id is not None
            }
            persisted_shares: list[BillShare] = []
            for share in plan.shares:
                matched_ch = charge_by_key.get((share.unit_id, share.tenancy_id))
                persisted_shares.append(
                    BillShare(
                        unit_id=share.unit_id,
                        tenancy_id=share.tenancy_id,
                        amount_paise=share.amount_paise,
                        charge_id=matched_ch.id if matched_ch is not None else None,
                    )
                )
            bill.shares = persisted_shares
            bill.owner_absorbed_paise = plan.owner_absorbed_paise

        bill.type = new_type
        bill.period_start = new_period_start
        bill.period_end = new_period_end
        bill.amount_paise = new_amount_paise
        bill.units_consumed = new_units_consumed
        bill.bill_number = new_bill_number
        bill.bill_due_date = new_bill_due_date
        bill.bill_document_id = new_bill_doc
        bill.split_mode = new_split_mode
        bill.charge_tenant = new_charge_tenant
        bill.notes = new_notes

        _assert_bill_sum_invariant(
            bill.shares, bill.owner_absorbed_paise, bill.amount_paise
        )

        if before != _bill_snapshot(bill):
            bill.last_edited_at = clock.now_utc()
            await bill.replace(session=session)
            await audit_service.record(
                owner_id=owner_id,
                actor_id=actor_id,
                entity_type="bill",
                entity_id=bill.id,
                action="update",
                before=before,
                after=_bill_snapshot(bill),
                session=session,
            )
        return bill, warnings

    async with transaction() as session:
        updated_bill, warnings = await _apply(session)

    assert updated_bill.id is not None
    enriched = await _enrich_bills(
        owner_id,
        [updated_bill],
        warnings_by_bill_id={updated_bill.id: warnings} if warnings else None,
    )
    return enriched[0]


async def cancel_bill(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    bill_id: str | PydanticObjectId,
    payload: BillCancelRequest | None = None,
) -> BillRead:
    """Cancel a utility bill and cancel its linked charges in one transaction."""
    async with transaction() as session:
        bill = await Bill.get_owned_or_404(
            owner_id,
            bill_id,
            include_archived=True,
            session=session,
            not_found_message="Bill not found",
        )
        assert bill.id is not None
        if bill.cancelled_at is not None:
            raise DomainError(
                409,
                ErrorCode.CONFLICT,
                "Bill is already cancelled.",
                details={"bill_id": str(bill.id)},
            )

        before = _bill_snapshot(bill)
        reason_opt = payload.reason if payload is not None else None
        charge_reason = reason_opt or "Utility bill cancelled"

        bill.cancelled_at = clock.now_utc()
        bill.cancel_reason = reason_opt
        await bill.replace(session=session)

        await billing_service.cancel_charges_for_bill(
            owner_id=owner_id,
            actor_id=actor_id,
            bill_id=bill.id,
            reason=charge_reason,
            session=session,
        )
        await audit_service.record(
            owner_id=owner_id,
            actor_id=actor_id,
            entity_type="bill",
            entity_id=bill.id,
            action="cancel",
            before=before,
            after=_bill_snapshot(bill),
            session=session,
        )

    enriched = await _enrich_bills(owner_id, [bill])
    return enriched[0]


# ---------------------------------------------------------------------------
# Exported cross-module helpers (M7-BE documents ref check, M8-BE dashboard)
# ---------------------------------------------------------------------------


async def bill_owned_exists(
    owner_id: PydanticObjectId,
    bill_id: PydanticObjectId,
    *,
    session: AsyncIOMotorClientSession | None = None,
) -> bool:
    """Return True if a Bill with `bill_id` exists for `owner_id`."""
    count = await Bill.find_owned(
        owner_id,
        Bill.id == bill_id,
        include_archived=True,
        session=session,
    ).count()
    return count > 0


async def owner_absorbed_total(
    owner_id: PydanticObjectId,
    *,
    property_id: str | PydanticObjectId | None = None,
    month: str | None = None,
    session: AsyncIOMotorClientSession | None = None,
) -> int:
    """Return total owner-absorbed paise across non-cancelled utility bills (M8-BE)."""
    criteria: list[Any] = [{"cancelled_at": None}]
    if property_id is not None:
        prop_oid = _parse_object_id(property_id, "property_id")
        criteria.append(Bill.property_id == prop_oid)
    if month is not None:
        month_start, month_end = _parse_period_ym(month)
        criteria.append(
            {
                "period_start": {"$gte": month_start, "$lte": month_end},
            }
        )

    bills = await Bill.find_owned(
        owner_id,
        *criteria,
        include_archived=True,
        session=session,
    ).to_list()
    return sum(b.owner_absorbed_paise for b in bills)
