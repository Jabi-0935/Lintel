# pyright: strict
"""Deposits and move-out settlement service layer (P6-BE-01..05)."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import TYPE_CHECKING, Literal, cast

from beanie import PydanticObjectId
from motor.motor_asyncio import AsyncIOMotorClientSession

from app.core import clock
from app.core.db import transaction
from app.core.errors import DomainError, ErrorCode
from app.domain.allocation import OpenCharge, OpenPayment, reallocate_all
from app.domain.dues import tenancy_balance as domain_tenancy_balance
from app.domain.periods import FirstPeriodMode, period_for, periods_between
from app.domain.rent import (
    LastPeriodMode,
    Revision,
    last_period_adjustment,
    rent_charge_amount,
    rent_for_period,
)
from app.modules.billing import service as billing_service
from app.modules.deposits.schemas import (
    DepositStateRead,
    DepositUpsert,
    LastPeriodAdjustmentRead,
    SettlementCommitRequest,
    SettlementPreviewRead,
    SettlementSummaryRead,
)
from app.modules.tenancies import service as tenancies_service
from app.modules.tenancies.schemas import SettlementDeductionRead, TenancyRead
from app.modules.units import service as units_service

if TYPE_CHECKING:
    from app.modules.tenancies.models import SettlementDeduction, Tenancy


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


def _deposit_received_paise(tenancy: Tenancy | TenancyRead) -> int:
    dep = tenancy.deposit
    if dep is None or dep.received_on is None:
        return 0
    return dep.amount_paise


def _deposit_expected_paise(tenancy: Tenancy | TenancyRead) -> int:
    if tenancy.deposit is None:
        return 0
    return tenancy.deposit.amount_paise


def _format_rupees(amount_paise: int) -> str:
    rupees = amount_paise // 100
    paise = amount_paise % 100
    if paise:
        return f"₹{rupees:,}.{paise:02d}"
    return f"₹{rupees:,}"


def _format_credit_note(credit_paise: int) -> str | None:
    if credit_paise <= 0:
        return None
    return (
        f"Tenant has an unapplied credit balance of {_format_rupees(credit_paise)}; "
        "credit is not automatically refunded from the security deposit and should "
        "be handled separately by the owner."
    )


def _validate_settlement_end_date(tenancy: Tenancy, end_date: date) -> None:
    if end_date < tenancy.start_date:
        raise DomainError(
            422,
            ErrorCode.SETTLEMENT_INVALID,
            "end_date cannot be before tenancy start_date.",
            details={"field": "end_date"},
        )
    max_end = clock.today() + timedelta(days=tenancies_service.MAX_FUTURE_END_DAYS)
    if end_date > max_end:
        raise DomainError(
            422,
            ErrorCode.SETTLEMENT_INVALID,
            f"end_date cannot be more than {tenancies_service.MAX_FUTURE_END_DAYS} "
            "days in the future.",
            details={"field": "end_date"},
        )


async def _check_unit_tenancy_overlap(
    owner_id: PydanticObjectId,
    tenancy: Tenancy,
    end_date: date,
) -> None:
    assert tenancy.id is not None
    cursor: str | None = None
    while True:
        items, cursor = await tenancies_service.list_tenancies(
            owner_id=owner_id,
            unit_id=str(tenancy.unit_id),
            include_archived=False,
            limit=100,
            cursor=cursor,
        )
        for other in items:
            if other.id == str(tenancy.id):
                continue
            other_overlaps = other.start_date <= end_date and (
                other.end_date is None or tenancy.start_date <= other.end_date
            )
            if other_overlaps:
                raise DomainError(
                    409,
                    ErrorCode.TENANCY_DATES_OVERLAP,
                    "End date overlaps with another tenancy on this unit.",
                    details={"conflicting_tenancy_id": other.id},
                )
        if cursor is None:
            break


def _build_warnings(
    *,
    tenancy: Tenancy | TenancyRead,
    end_date: date,
    deductions_total_paise: int,
    deposit_received_paise: int,
    remaining_dues_paise: int,
    credit_paise: int,
) -> list[str]:
    warnings: list[str] = []
    if tenancy.deposit is None:
        warnings.append("no_deposit")
    elif tenancy.deposit.amount_paise > 0 and tenancy.deposit.received_on is None:
        warnings.append("deposit_not_received")
    if deductions_total_paise > deposit_received_paise:
        warnings.append("deductions_exceed_deposit")
    if remaining_dues_paise > 0:
        warnings.append("remaining_dues_outstanding")
    if credit_paise > 0:
        warnings.append("credit_balance_present")
    if end_date > clock.today():
        warnings.append("future_end_date")
    return warnings


# ---------------------------------------------------------------------------
# Exported cross-module helpers (M3-BE & M8-BE)
# ---------------------------------------------------------------------------


async def settlement_required_for_end(
    owner_id: PydanticObjectId,
    tenancy_id: PydanticObjectId,
    session: AsyncIOMotorClientSession | None = None,
) -> bool:
    """Return True if basic /end must defer to /settlement (wired into tenancies)."""
    try:
        tenancy = await tenancies_service.get_tenancy_or_404(
            owner_id, tenancy_id, include_archived=True, session=session
        )
    except DomainError:
        return False
    return _deposit_received_paise(tenancy) > 0


async def deposits_held_total(
    owner_id: PydanticObjectId,
    *,
    property_id: str | PydanticObjectId | None = None,
) -> int:
    """Sum received security deposits of active tenancies (exported for M8-BE)."""
    scoped_unit_ids: set[PydanticObjectId] | None = None
    if property_id is not None:
        prop_oid = _parse_object_id(property_id, "property_id")
        scoped_unit_ids = set()
        u_cursor: str | None = None
        while True:
            units, u_cursor = await units_service.list_units(
                owner_id=owner_id,
                property_id=str(prop_oid),
                include_archived=True,
                limit=100,
                cursor=u_cursor,
            )
            for unit in units:
                scoped_unit_ids.add(PydanticObjectId(unit.id))
            if u_cursor is None:
                break
        if not scoped_unit_ids:
            return 0

    active_tenancies = await tenancies_service.list_active_tenancies(owner_id)
    total = 0
    for tenancy in active_tenancies:
        if scoped_unit_ids is not None and tenancy.unit_id not in scoped_unit_ids:
            continue
        if tenancy.settlement is not None:
            continue
        total += _deposit_received_paise(tenancy)
    return total


# ---------------------------------------------------------------------------
# P6-BE-01: Deposit upsert
# ---------------------------------------------------------------------------


async def upsert_deposit(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    payload: DepositUpsert,
) -> DepositStateRead:
    """Set or update a tenancy's expected/received deposit inside transaction."""
    existing = await tenancies_service.get_tenancy_or_404(
        owner_id, tenancy_id, include_archived=True
    )
    if existing.archived_at is not None:
        raise DomainError(
            409,
            ErrorCode.CONFLICT,
            "Cannot modify deposit on an archived tenancy.",
            details={"tenancy_id": str(existing.id)},
        )

    updated = await tenancies_service.set_deposit(
        owner_id,
        actor_id,
        tenancy_id,
        amount_paise=payload.amount_paise,
        received_on=payload.received_on,
        mode=payload.mode,
        notes=payload.notes,
    )
    assert updated.id is not None
    assert updated.deposit is not None
    dep_status: Literal["expected", "received", "settled"]
    if updated.settlement is not None:
        dep_status = "settled"
    elif updated.deposit.received_on is not None:
        dep_status = "received"
    else:
        dep_status = "expected"

    return DepositStateRead(
        tenancy_id=str(updated.id),
        amount_paise=updated.deposit.amount_paise,
        received_on=updated.deposit.received_on,
        mode=updated.deposit.mode,
        notes=updated.deposit.notes,
        status=dep_status,
        is_edited=updated.is_edited,
        last_edited_at=updated.last_edited_at,
        updated_at=updated.updated_at,
    )


# ---------------------------------------------------------------------------
# P6-BE-02: Settlement preview
# ---------------------------------------------------------------------------


async def preview_settlement(
    *,
    owner_id: PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    end_date: date | None,
    last_period_mode: LastPeriodMode,
    deductions: list[SettlementDeductionRead],
    apply_dues_from_deposit: bool,
) -> SettlementPreviewRead:
    """Compute non-mutating move-out settlement breakdown matching commit math."""
    tenancy = await tenancies_service.get_tenancy_or_404(
        owner_id, tenancy_id, include_archived=True
    )
    assert tenancy.id is not None
    if tenancy.settlement is not None:
        raise DomainError(
            409,
            ErrorCode.DEPOSIT_ALREADY_SETTLED,
            "Tenancy has already been settled.",
            details={"tenancy_id": str(tenancy.id)},
        )

    effective_end_date = end_date or tenancy.end_date or clock.today()
    _validate_settlement_end_date(tenancy, effective_end_date)

    ledger = await billing_service.get_tenancy_ledger(
        owner_id=owner_id,
        tenancy_id=tenancy.id,
        as_of=effective_end_date,
    )
    adj = await billing_service.preview_last_period_adjustment(
        owner_id,
        tenancy.id,
        end_date=effective_end_date,
        last_period_mode=last_period_mode,
    )

    open_charges: list[OpenCharge] = []
    existing_rent_starts: set[date] = set()
    for ch in ledger.charges:
        if (
            ch.type == "rent"
            and ch.cancelled_at is None
            and ch.period_start is not None
        ):
            existing_rent_starts.add(ch.period_start)
        is_target = adj.charge_id is not None and ch.id == adj.charge_id
        is_cancelled = adj.will_cancel if is_target else (ch.cancelled_at is not None)
        amt = (
            adj.adjusted_amount_paise
            if (is_target and not adj.will_cancel)
            else ch.amount_paise
        )
        open_charges.append(
            OpenCharge(
                charge_id=ch.id,
                due_date=ch.due_date,
                created_at=_ensure_utc(ch.created_at),
                amount_paise=amt,
                allocated_paise=0,
                cancelled=is_cancelled,
            )
        )

    adj_read = LastPeriodAdjustmentRead(
        charge_id=adj.charge_id,
        original_amount_paise=adj.original_amount_paise,
        adjusted_amount_paise=adj.adjusted_amount_paise,
        delta_paise=adj.delta_paise,
        will_cancel=adj.will_cancel,
    )

    # Project unbilled rent periods up to effective_end_date to match commit_settlement
    if (
        tenancy.archived_at is None
        and str(tenancy.status) != "upcoming"
        and effective_end_date >= tenancy.start_date
    ):
        revisions = [
            Revision(
                effective_from=rev.effective_from,
                amount_paise=rev.amount_paise,
                reason=rev.reason,
            )
            for rev in tenancy.rent_revisions
        ]
        first_mode = FirstPeriodMode(tenancy.first_period_mode)
        projected_ts = _ensure_utc(clock.now_utc())
        for p in periods_between(
            tenancy.start_date, tenancy.billing_day, effective_end_date
        ):
            if p.start in existing_rent_starts:
                continue
            monthly_rent = rent_for_period(revisions, p.start)
            full_days = period_for(tenancy.billing_day, p.start).days
            raw_amt = rent_charge_amount(p, full_days, monthly_rent, first_mode)
            if p.start <= effective_end_date <= p.end:
                adjusted_amt = last_period_adjustment(
                    p, effective_end_date, raw_amt, last_period_mode
                )
                will_cancel = adjusted_amt == 0
                open_charges.append(
                    OpenCharge(
                        charge_id=f"projected:{p.start.isoformat()}",
                        due_date=p.start,
                        created_at=projected_ts,
                        amount_paise=adjusted_amt if not will_cancel else raw_amt,
                        allocated_paise=0,
                        cancelled=will_cancel,
                    )
                )
                if adj.charge_id is None:
                    adj_read = LastPeriodAdjustmentRead(
                        charge_id=None,
                        original_amount_paise=raw_amt,
                        adjusted_amount_paise=adjusted_amt,
                        delta_paise=adjusted_amt - raw_amt,
                        will_cancel=will_cancel,
                    )
            else:
                open_charges.append(
                    OpenCharge(
                        charge_id=f"projected:{p.start.isoformat()}",
                        due_date=p.start,
                        created_at=projected_ts,
                        amount_paise=raw_amt,
                        allocated_paise=0,
                        cancelled=False,
                    )
                )

    open_payments = [
        OpenPayment(
            payment_id=p.id,
            paid_on=p.paid_on,
            created_at=_ensure_utc(p.created_at),
            amount_paise=p.amount_paise,
            cancelled=p.cancelled_at is not None,
        )
        for p in ledger.payments
    ]

    alloc_lines = reallocate_all(open_charges, open_payments)
    bal_after = domain_tenancy_balance(open_charges, open_payments, alloc_lines)

    deposit_expected = _deposit_expected_paise(tenancy)
    deposit_received = _deposit_received_paise(tenancy)
    deductions_total = sum(d.amount_paise for d in deductions)
    available_after_deductions = max(0, deposit_received - deductions_total)

    if apply_dues_from_deposit:
        applied_to_dues = min(available_after_deductions, bal_after.outstanding)
    else:
        applied_to_dues = 0

    suggested_refund = max(0, available_after_deductions - applied_to_dues)
    remaining_dues = max(0, bal_after.outstanding - applied_to_dues)

    warnings = _build_warnings(
        tenancy=tenancy,
        end_date=effective_end_date,
        deductions_total_paise=deductions_total,
        deposit_received_paise=deposit_received,
        remaining_dues_paise=remaining_dues,
        credit_paise=bal_after.credit,
    )

    return SettlementPreviewRead(
        tenancy_id=str(tenancy.id),
        end_date=effective_end_date,
        last_period_mode=last_period_mode,
        last_period_adjustment=adj_read,
        outstanding_before_adjustment_paise=ledger.balance.outstanding,
        outstanding_paise=bal_after.outstanding,
        credit_paise=bal_after.credit,
        credit_note=_format_credit_note(bal_after.credit),
        deposit_expected_paise=deposit_expected,
        deposit_received_paise=deposit_received,
        deductions=deductions,
        deductions_total_paise=deductions_total,
        apply_dues_from_deposit=apply_dues_from_deposit,
        applied_to_dues_paise=applied_to_dues,
        suggested_refund_paise=suggested_refund,
        remaining_dues_paise=remaining_dues,
        warnings=warnings,
    )


# ---------------------------------------------------------------------------
# P6-BE-03, P6-BE-04, P6-BE-05: Settlement commit & read summary
# ---------------------------------------------------------------------------


def _build_settlement_summary(
    *,
    tenancy_detail: TenancyRead,
    remaining_dues_paise: int,
    credit_paise: int,
    adjustment_payment_id: str | None,
) -> SettlementSummaryRead:
    assert tenancy_detail.settlement is not None
    assert tenancy_detail.end_date is not None
    assert tenancy_detail.unit_summary is not None
    assert tenancy_detail.tenant_summary is not None

    settlement = tenancy_detail.settlement
    deductions_total = sum(d.amount_paise for d in settlement.deductions)
    deposit_expected = _deposit_expected_paise(tenancy_detail)
    deposit_received = _deposit_received_paise(tenancy_detail)

    warnings = _build_warnings(
        tenancy=tenancy_detail,
        end_date=tenancy_detail.end_date,
        deductions_total_paise=deductions_total,
        deposit_received_paise=deposit_received,
        remaining_dues_paise=remaining_dues_paise,
        credit_paise=credit_paise,
    )

    return SettlementSummaryRead(
        tenancy_id=tenancy_detail.id,
        unit_id=tenancy_detail.unit_summary.id,
        unit_name=tenancy_detail.unit_summary.name,
        property_id=tenancy_detail.unit_summary.property_id,
        property_name=tenancy_detail.unit_summary.property_name,
        tenant_id=tenancy_detail.tenant_summary.id,
        tenant_name=tenancy_detail.tenant_summary.full_name,
        tenant_phone=tenancy_detail.tenant_summary.phone,
        start_date=tenancy_detail.start_date,
        end_date=tenancy_detail.end_date,
        status=tenancy_detail.status,
        deposit_expected_paise=deposit_expected,
        deposit_received_paise=deposit_received,
        deposit_received_on=(
            tenancy_detail.deposit.received_on
            if tenancy_detail.deposit is not None
            else None
        ),
        deposit_mode=(
            tenancy_detail.deposit.mode if tenancy_detail.deposit is not None else None
        ),
        deductions=list(settlement.deductions),
        deductions_total_paise=deductions_total,
        applied_to_dues_paise=settlement.applied_to_dues_paise,
        remaining_dues_paise=remaining_dues_paise,
        credit_paise=credit_paise,
        credit_note=_format_credit_note(credit_paise),
        refund_paise=settlement.refund_paise,
        refunded_on=settlement.refunded_on,
        mode=settlement.mode,
        settled_at=settlement.settled_at,
        notes=settlement.notes,
        adjustment_payment_id=adjustment_payment_id,
        warnings=warnings,
    )


async def commit_settlement(
    *,
    owner_id: PydanticObjectId,
    actor_id: PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
    payload: SettlementCommitRequest,
) -> SettlementSummaryRead:
    """Atomically settle deposit, adjust last rent, apply dues, and end tenancy."""
    precheck = await tenancies_service.get_tenancy_or_404(
        owner_id, tenancy_id, include_archived=True
    )
    assert precheck.id is not None
    if precheck.archived_at is not None:
        raise DomainError(
            409,
            ErrorCode.CONFLICT,
            "Cannot settle an archived tenancy.",
            details={"tenancy_id": str(precheck.id)},
        )
    if precheck.settlement is not None:
        raise DomainError(
            409,
            ErrorCode.DEPOSIT_ALREADY_SETTLED,
            "Tenancy has already been settled.",
            details={"tenancy_id": str(precheck.id)},
        )
    _validate_settlement_end_date(precheck, payload.end_date)
    await _check_unit_tenancy_overlap(owner_id, precheck, payload.end_date)

    deductions_total = sum(d.amount_paise for d in payload.deductions)
    pre_deposit_received = _deposit_received_paise(precheck)
    if deductions_total > pre_deposit_received:
        raise DomainError(
            422,
            ErrorCode.SETTLEMENT_INVALID,
            "Total deductions cannot exceed received deposit.",
            details={
                "deductions_total_paise": deductions_total,
                "deposit_received_paise": pre_deposit_received,
            },
        )

    adjustment_payment_id: str | None = None
    remaining_dues = 0
    credit_paise = 0

    async with transaction() as session:
        tenancy = await tenancies_service.get_tenancy_or_404(
            owner_id, tenancy_id, include_archived=True, session=session
        )
        assert tenancy.id is not None
        if tenancy.archived_at is not None:
            raise DomainError(
                409,
                ErrorCode.CONFLICT,
                "Cannot settle an archived tenancy.",
                details={"tenancy_id": str(tenancy.id)},
            )
        if tenancy.settlement is not None:
            raise DomainError(
                409,
                ErrorCode.DEPOSIT_ALREADY_SETTLED,
                "Tenancy has already been settled.",
                details={"tenancy_id": str(tenancy.id)},
            )
        _validate_settlement_end_date(tenancy, payload.end_date)

        deposit_received = _deposit_received_paise(tenancy)
        if deductions_total > deposit_received:
            raise DomainError(
                422,
                ErrorCode.SETTLEMENT_INVALID,
                "Total deductions cannot exceed received deposit.",
                details={
                    "deductions_total_paise": deductions_total,
                    "deposit_received_paise": deposit_received,
                },
            )

        # 1. Apply last-period adjustment (edits or cancels covering rent charge)
        await billing_service.adjust_last_period_for_settlement(
            owner_id=owner_id,
            actor_id=actor_id,
            tenancy=tenancy,
            end_date=payload.end_date,
            last_period_mode=payload.last_period_mode,
            session=session,
        )

        # 2. Compute post-adjustment balance and optionally apply deposit to dues
        balance_after_adj = await billing_service.tenancy_balance(
            owner_id,
            tenancy.id,
            as_of=payload.end_date,
            session=session,
        )
        available_after_deductions = deposit_received - deductions_total
        outstanding_after_adj = balance_after_adj.outstanding

        if (
            payload.apply_dues_from_deposit
            and available_after_deductions > 0
            and outstanding_after_adj > 0
        ):
            applied_to_dues = min(available_after_deductions, outstanding_after_adj)
            adj_paid_on = payload.refunded_on or payload.end_date
            adj_payment = await billing_service.apply_deposit_adjustment(
                owner_id=owner_id,
                actor_id=actor_id,
                tenancy_id=tenancy.id,
                amount_paise=applied_to_dues,
                paid_on=adj_paid_on,
                notes=payload.notes,
                session=session,
            )
            if adj_payment.id is not None:
                adjustment_payment_id = str(adj_payment.id)
        else:
            applied_to_dues = 0

        # 3. Compute non-negative refund, persist settlement, end tenancy, audit
        refund_paise = deposit_received - deductions_total - applied_to_dues
        deduction_models = cast(
            "list[SettlementDeduction]",
            [
                {"reason": d.reason, "amount_paise": d.amount_paise}
                for d in payload.deductions
            ],
        )
        await tenancies_service.set_settlement_and_end(
            owner_id,
            actor_id,
            tenancy.id,
            end_date=payload.end_date,
            deductions=deduction_models,
            applied_to_dues_paise=applied_to_dues,
            refund_paise=refund_paise,
            refunded_on=payload.refunded_on,
            mode=payload.mode,
            notes=payload.notes,
            session=session,
        )

        # 4. Read final post-settlement balance
        final_balance = await billing_service.tenancy_balance(
            owner_id,
            tenancy.id,
            as_of=payload.end_date,
            session=session,
        )
        remaining_dues = final_balance.outstanding
        credit_paise = final_balance.credit

    tenancy_detail = await tenancies_service.get_tenancy_detail(
        owner_id=owner_id,
        tenancy_id=tenancy_id,
    )
    return _build_settlement_summary(
        tenancy_detail=tenancy_detail,
        remaining_dues_paise=remaining_dues,
        credit_paise=credit_paise,
        adjustment_payment_id=adjustment_payment_id,
    )


async def get_settlement_summary(
    *,
    owner_id: PydanticObjectId,
    tenancy_id: str | PydanticObjectId,
) -> SettlementSummaryRead:
    """Return shareable settlement summary DTO for a settled tenancy."""
    tenancy_detail = await tenancies_service.get_tenancy_detail(
        owner_id=owner_id,
        tenancy_id=tenancy_id,
    )
    if tenancy_detail.settlement is None:
        raise DomainError(
            404,
            ErrorCode.NOT_FOUND,
            "Settlement not found for this tenancy",
            details={"tenancy_id": tenancy_detail.id},
        )

    balance = await billing_service.tenancy_balance(
        owner_id,
        tenancy_detail.id,
        as_of=tenancy_detail.end_date,
    )

    adjustment_payment_id: str | None = None
    if tenancy_detail.settlement.applied_to_dues_paise > 0:
        payments, _ = await billing_service.list_payments(
            owner_id=owner_id,
            tenancy_id=tenancy_detail.id,
            include_cancelled=False,
            limit=50,
        )
        for payment in payments:
            if payment.mode == "other" and payment.reference == "Deposit adjustment":
                adjustment_payment_id = payment.id
                break

    return _build_settlement_summary(
        tenancy_detail=tenancy_detail,
        remaining_dues_paise=balance.outstanding,
        credit_paise=balance.credit,
        adjustment_payment_id=adjustment_payment_id,
    )
