import { http, HttpResponse } from 'msw';
import type { TenancyWithSettlement } from '@/features/deposits/schemas';
import { mockLedgerStore } from '@/features/ledger/mockStore';
import { mockErrorJson, mockPortfolioStore } from '@/features/properties/mocks';
import {
  getTenancyPropertyId,
  getTenancyPropertyName,
  getTenancyTenantName,
  getTenancyTenantPhone,
  getTenancyUnitName,
  getTodayIstIso,
} from '@/features/tenancies/schemas';
import { mockTenancyStore } from '@/features/tenants/mocks';
import { formatMoney } from '@/lib/format';
import {
  addDaysIso,
  MAX_FUTURE_MOVE_OUT_DAYS,
  type LastPeriodMode,
  type SettlementCommitRequest,
  type SettlementDeductionRead,
  type SettlementPreviewRead,
  type SettlementPreviewRequest,
  type SettlementSummaryRead,
} from './schemas';

const BASE = '*/api/v1';

interface MockSettlementRecord {
  summary: SettlementSummaryRead;
}

const settlementStore = new Map<string, MockSettlementRecord>();
const settlementIdempotencyStore = new Map<
  string,
  { payloadHash: string; summary: SettlementSummaryRead }
>();

export function resetMoveoutMocks(): void {
  settlementStore.clear();
  settlementIdempotencyStore.clear();
}

function diffDaysInclusive(startIso: string, endIso: string): number {
  const [sy = 2026, sm = 1, sd = 1] = startIso.split('-').map((n) => Number.parseInt(n, 10));
  const [ey = 2026, em = 1, ed = 1] = endIso.split('-').map((n) => Number.parseInt(n, 10));
  const s = Date.UTC(sy, sm - 1, sd);
  const e = Date.UTC(ey, em - 1, ed);
  return Math.max(1, Math.round((e - s) / 86_400_000) + 1);
}

function halfUp(num: number, den: number): number {
  return Math.floor((num + Math.floor(den / 2)) / den);
}

function findLastPeriodRentCharge(tenancyId: string, endDate: string) {
  const rentCharges = mockLedgerStore.charges
    .filter((c) => c.tenancy_id === tenancyId && c.type === 'rent' && !c.cancelled_at)
    .sort((a, b) => b.due_date.localeCompare(a.due_date));

  const covering = rentCharges.find(
    (c) => c.period_start && c.period_end && c.period_start <= endDate && endDate <= c.period_end
  );
  return covering ?? rentCharges[0] ?? null;
}

function computePreviewData(
  tenancy: TenancyWithSettlement,
  endDate: string,
  lastPeriodMode: LastPeriodMode,
  deductions: SettlementDeductionRead[],
  applyDuesFromDeposit: boolean
): SettlementPreviewRead {
  const currentBalance = mockLedgerStore.computeBalance(tenancy.id);
  const targetCharge = findLastPeriodRentCharge(tenancy.id, endDate);

  let originalAmount = 0;
  let adjustedAmount = 0;
  let willCancel = false;
  let chargeId: string | null = null;

  if (targetCharge) {
    chargeId = targetCharge.id;
    originalAmount = targetCharge.amount_paise;
    if (lastPeriodMode === 'full') {
      adjustedAmount = originalAmount;
    } else if (lastPeriodMode === 'none') {
      adjustedAmount = 0;
      willCancel = true;
    } else {
      const pStart = targetCharge.period_start ?? targetCharge.due_date;
      const pEnd = targetCharge.period_end ?? addDaysIso(pStart, 29);
      const totalDays = diffDaysInclusive(pStart, pEnd);
      const usedDays = Math.min(totalDays, diffDaysInclusive(pStart, endDate));
      adjustedAmount = halfUp(originalAmount * usedDays, totalDays);
    }
  }

  const delta = adjustedAmount - originalAmount;

  // Simulate post-adjustment outstanding & credit accurately without mutating store
  const chargesSnapshot = mockLedgerStore.charges
    .filter((c) => c.tenancy_id === tenancy.id)
    .map((c) => {
      if (chargeId && c.id === chargeId) {
        return {
          ...c,
          amount_paise: willCancel ? c.amount_paise : adjustedAmount,
          cancelled_at: willCancel ? new Date().toISOString() : c.cancelled_at,
        };
      }
      return c;
    });

  const activeCharges = chargesSnapshot
    .filter((c) => !c.cancelled_at)
    .sort((a, b) => a.due_date.localeCompare(b.due_date));

  const activePayments = mockLedgerStore.payments
    .filter((p) => p.tenancy_id === tenancy.id && !p.cancelled_at)
    .sort((a, b) => a.paid_on.localeCompare(b.paid_on));

  const totalCharged = activeCharges.reduce((s, c) => s + c.amount_paise, 0);
  const totalPaid = activePayments.reduce((s, p) => s + p.amount_paise, 0);
  const outstandingAfter = Math.max(0, totalCharged - totalPaid);
  const creditAfter = Math.max(0, totalPaid - totalCharged);

  const depositExpected = tenancy.deposit?.amount_paise ?? 0;
  const depositReceived = tenancy.deposit?.received_on ? depositExpected : 0;
  const deductionsTotal = deductions.reduce((s, d) => s + d.amount_paise, 0);
  const availableAfterDeductions = Math.max(0, depositReceived - deductionsTotal);
  const appliedToDues = applyDuesFromDeposit
    ? Math.min(availableAfterDeductions, outstandingAfter)
    : 0;
  const suggestedRefund = Math.max(0, availableAfterDeductions - appliedToDues);
  const remainingDues = Math.max(0, outstandingAfter - appliedToDues);

  const warnings: string[] = [];
  if (!tenancy.deposit) warnings.push('no_deposit');
  else if (depositExpected > 0 && !tenancy.deposit.received_on) {
    warnings.push('deposit_not_received');
  }
  if (deductionsTotal > depositReceived) warnings.push('deductions_exceed_deposit');
  if (remainingDues > 0) warnings.push('remaining_dues_outstanding');
  if (creditAfter > 0) warnings.push('credit_balance_present');
  if (endDate > getTodayIstIso()) warnings.push('future_end_date');

  const creditNote =
    creditAfter > 0
      ? `Tenant has an unapplied credit balance of ${formatMoney(creditAfter)}; credit is not automatically refunded from the security deposit and should be handled separately by the owner.`
      : null;

  return {
    tenancy_id: tenancy.id,
    end_date: endDate,
    last_period_mode: lastPeriodMode,
    last_period_adjustment: {
      charge_id: chargeId,
      original_amount_paise: originalAmount,
      adjusted_amount_paise: adjustedAmount,
      delta_paise: delta,
      will_cancel: willCancel,
    },
    outstanding_before_adjustment_paise: currentBalance.outstanding,
    outstanding_paise: outstandingAfter,
    credit_paise: creditAfter,
    credit_note: creditNote,
    deposit_expected_paise: depositExpected,
    deposit_received_paise: depositReceived,
    deductions,
    deductions_total_paise: deductionsTotal,
    apply_dues_from_deposit: applyDuesFromDeposit,
    applied_to_dues_paise: appliedToDues,
    suggested_refund_paise: suggestedRefund,
    remaining_dues_paise: remainingDues,
    warnings,
  };
}

function validateEndDate(tenancy: TenancyWithSettlement, endDate: string): string | null {
  if (endDate < tenancy.start_date) {
    return 'end_date cannot be before tenancy start_date.';
  }
  const maxDate = addDaysIso(getTodayIstIso(), MAX_FUTURE_MOVE_OUT_DAYS);
  if (endDate > maxDate) {
    return `end_date cannot be more than ${MAX_FUTURE_MOVE_OUT_DAYS} days in the future.`;
  }
  return null;
}

export const moveoutHandlers = [
  http.get(`${BASE}/tenancies/:id/settlement/preview`, ({ params, request }) => {
    const id = String(params.id);
    const tenancy: TenancyWithSettlement | undefined = mockTenancyStore.tenancies.find(
      (t) => t.id === id
    );
    if (!tenancy) {
      return mockErrorJson(404, 'not_found', 'Tenancy not found.');
    }
    if (tenancy.settlement) {
      return mockErrorJson(409, 'deposit_already_settled', 'Tenancy has already been settled.');
    }

    const url = new URL(request.url);
    const endDate = url.searchParams.get('end_date') ?? tenancy.end_date ?? getTodayIstIso();
    const mode = (url.searchParams.get('last_period_mode') ?? 'prorated') as LastPeriodMode;
    const dedPaise = Number.parseInt(url.searchParams.get('deductions_paise') ?? '0', 10) || 0;
    const applyDues = url.searchParams.get('apply_dues_from_deposit') !== 'false';

    const dateErr = validateEndDate(tenancy, endDate);
    if (dateErr) {
      return mockErrorJson(422, 'settlement_invalid', dateErr, { field: 'end_date' });
    }

    const deductions =
      dedPaise > 0 ? [{ reason: 'Estimated deductions', amount_paise: dedPaise }] : [];
    return HttpResponse.json(computePreviewData(tenancy, endDate, mode, deductions, applyDues));
  }),

  http.post(`${BASE}/tenancies/:id/settlement/preview`, async ({ params, request }) => {
    const id = String(params.id);
    const tenancy: TenancyWithSettlement | undefined = mockTenancyStore.tenancies.find(
      (t) => t.id === id
    );
    if (!tenancy) {
      return mockErrorJson(404, 'not_found', 'Tenancy not found.');
    }
    if (tenancy.settlement) {
      return mockErrorJson(409, 'deposit_already_settled', 'Tenancy has already been settled.');
    }

    const body = (await request.json()) as SettlementPreviewRequest;
    const dateErr = validateEndDate(tenancy, body.end_date);
    if (dateErr) {
      return mockErrorJson(422, 'settlement_invalid', dateErr, { field: 'end_date' });
    }

    return HttpResponse.json(
      computePreviewData(
        tenancy,
        body.end_date,
        body.last_period_mode,
        body.deductions ?? [],
        body.apply_dues_from_deposit
      )
    );
  }),

  http.post(`${BASE}/tenancies/:id/settlement`, async ({ params, request }) => {
    const id = String(params.id);
    const body = (await request.json()) as SettlementCommitRequest;
    const idempKey = request.headers.get('Idempotency-Key')?.trim();
    const payloadHash = JSON.stringify(body);

    if (idempKey) {
      const cacheKey = `${id}:${idempKey}`;
      const cached = settlementIdempotencyStore.get(cacheKey);
      if (cached) {
        if (cached.payloadHash !== payloadHash) {
          return mockErrorJson(
            409,
            'idempotency_key_reused',
            'Idempotency-Key was reused with a different payload.'
          );
        }
        return HttpResponse.json(cached.summary);
      }
    }

    const tenancy: TenancyWithSettlement | undefined = mockTenancyStore.tenancies.find(
      (t) => t.id === id
    );
    if (!tenancy) {
      return mockErrorJson(404, 'not_found', 'Tenancy not found.');
    }
    if (tenancy.archived_at) {
      return mockErrorJson(409, 'conflict', 'Cannot settle an archived tenancy.');
    }
    if (tenancy.settlement) {
      return mockErrorJson(409, 'deposit_already_settled', 'Tenancy has already been settled.');
    }

    const dateErr = validateEndDate(tenancy, body.end_date);
    if (dateErr) {
      return mockErrorJson(422, 'settlement_invalid', dateErr, { field: 'end_date' });
    }

    const deductions = body.deductions ?? [];
    const deductionsTotal = deductions.reduce((s, d) => s + d.amount_paise, 0);
    const depositReceived = tenancy.deposit?.received_on ? (tenancy.deposit?.amount_paise ?? 0) : 0;
    if (deductionsTotal > depositReceived) {
      return mockErrorJson(
        422,
        'settlement_invalid',
        'Total deductions cannot exceed received deposit.'
      );
    }

    const preview = computePreviewData(
      tenancy,
      body.end_date,
      body.last_period_mode,
      deductions,
      body.apply_dues_from_deposit
    );

    const now = new Date().toISOString();

    // 1. Apply last-period adjustment to charge in mockLedgerStore
    if (preview.last_period_adjustment.charge_id) {
      const ch = mockLedgerStore.charges.find(
        (c) => c.id === preview.last_period_adjustment.charge_id
      );
      if (ch) {
        if (preview.last_period_adjustment.will_cancel) {
          ch.cancelled_at = now;
          ch.cancel_reason = 'Move-out settlement (none mode)';
          ch.is_edited = true;
          ch.last_edited_at = now;
          ch.updated_at = now;
        } else if (
          preview.last_period_adjustment.adjusted_amount_paise !== ch.amount_paise &&
          preview.last_period_adjustment.adjusted_amount_paise > 0
        ) {
          ch.amount_paise = preview.last_period_adjustment.adjusted_amount_paise;
          ch.is_edited = true;
          ch.last_edited_at = now;
          ch.updated_at = now;
        }
        mockLedgerStore.reallocateAllForTenancy(tenancy.id);
      }
    }

    // 2. Optionally record deposit-adjustment payment
    let adjustmentPaymentId: string | null = null;
    if (preview.applied_to_dues_paise > 0) {
      const payId = mockLedgerStore.nextId('pay');
      mockLedgerStore.payments.unshift({
        id: payId,
        owner_id: tenancy.owner_id,
        tenancy_id: tenancy.id,
        tenant_id: tenancy.tenant_id,
        amount_paise: preview.applied_to_dues_paise,
        paid_on: body.refunded_on ?? body.end_date,
        mode: 'other',
        reference: 'Deposit adjustment',
        notes: body.notes ?? null,
        proof_document_id: null,
        status: 'confirmed',
        warnings: [],
        is_edited: false,
        last_edited_at: null,
        cancelled_at: null,
        cancel_reason: null,
        unit_name: getTenancyUnitName(tenancy),
        tenant_name: getTenancyTenantName(tenancy),
        property_id: getTenancyPropertyId(tenancy),
        property_name: getTenancyPropertyName(tenancy),
        created_at: now,
        updated_at: now,
      });
      mockLedgerStore.reallocateAllForTenancy(tenancy.id);
      adjustmentPaymentId = payId;
    }

    // 3. Persist settlement and end tenancy + free unit
    tenancy.end_date = body.end_date;
    tenancy.status = 'ended';
    tenancy.settlement = {
      deductions,
      applied_to_dues_paise: preview.applied_to_dues_paise,
      refund_paise: preview.suggested_refund_paise,
      refunded_on: body.refunded_on ?? null,
      mode: body.mode ?? null,
      settled_at: now,
      notes: body.notes ?? null,
    };
    tenancy.is_edited = true;
    tenancy.last_edited_at = now;
    tenancy.updated_at = now;

    const unit = mockPortfolioStore.units.find((u) => u.id === tenancy.unit_id);
    if (unit && unit.current_tenancy?.tenancy_id === tenancy.id) {
      unit.current_tenancy = null;
      unit.occupancy = unit.under_maintenance ? 'maintenance' : 'vacant';
      unit.updated_at = now;
    }

    const finalBal = mockLedgerStore.computeBalance(tenancy.id);

    const summary: SettlementSummaryRead = {
      tenancy_id: tenancy.id,
      unit_id: tenancy.unit_id,
      unit_name: getTenancyUnitName(tenancy),
      property_id: getTenancyPropertyId(tenancy) ?? '',
      property_name: getTenancyPropertyName(tenancy) ?? 'Property',
      tenant_id: tenancy.tenant_id,
      tenant_name: getTenancyTenantName(tenancy),
      tenant_phone: getTenancyTenantPhone(tenancy) ?? '',
      start_date: tenancy.start_date,
      end_date: body.end_date,
      status: tenancy.status,
      deposit_expected_paise: preview.deposit_expected_paise,
      deposit_received_paise: preview.deposit_received_paise,
      deposit_received_on: tenancy.deposit?.received_on ?? null,
      deposit_mode: tenancy.deposit?.mode ?? null,
      deductions,
      deductions_total_paise: preview.deductions_total_paise,
      applied_to_dues_paise: preview.applied_to_dues_paise,
      remaining_dues_paise: finalBal.outstanding,
      credit_paise: finalBal.credit,
      credit_note: preview.credit_note,
      refund_paise: preview.suggested_refund_paise,
      refunded_on: body.refunded_on ?? null,
      mode: body.mode ?? null,
      settled_at: now,
      notes: body.notes ?? null,
      adjustment_payment_id: adjustmentPaymentId,
      warnings: preview.warnings ?? [],
    };

    settlementStore.set(tenancy.id, { summary });
    if (idempKey) {
      settlementIdempotencyStore.set(`${id}:${idempKey}`, { payloadHash, summary });
    }

    mockLedgerStore.auditLogs.unshift({
      id: mockLedgerStore.nextId('aud'),
      owner_id: tenancy.owner_id,
      actor_id: tenancy.owner_id,
      entity_type: 'tenancy',
      entity_id: tenancy.id,
      action: 'settle',
      before: null,
      after: {
        refund_paise: tenancy.settlement.refund_paise,
        applied_to_dues_paise: tenancy.settlement.applied_to_dues_paise,
      },
      at: now,
      request_id: `req_mock_${mockLedgerStore.seq}`,
    });

    return HttpResponse.json(summary);
  }),

  http.get(`${BASE}/tenancies/:id/settlement`, ({ params }) => {
    const id = String(params.id);
    const existing = settlementStore.get(id);
    if (existing) {
      return HttpResponse.json(existing.summary);
    }

    const tenancy: TenancyWithSettlement | undefined = mockTenancyStore.tenancies.find(
      (t) => t.id === id
    );
    if (!tenancy || !tenancy.settlement || !tenancy.end_date) {
      return mockErrorJson(404, 'not_found', 'Settlement not found for this tenancy.');
    }

    const bal = mockLedgerStore.computeBalance(tenancy.id);
    const dedTotal = tenancy.settlement.deductions.reduce((s, d) => s + d.amount_paise, 0);
    const summary: SettlementSummaryRead = {
      tenancy_id: tenancy.id,
      unit_id: tenancy.unit_id,
      unit_name: getTenancyUnitName(tenancy),
      property_id: getTenancyPropertyId(tenancy) ?? '',
      property_name: getTenancyPropertyName(tenancy) ?? 'Property',
      tenant_id: tenancy.tenant_id,
      tenant_name: getTenancyTenantName(tenancy),
      tenant_phone: getTenancyTenantPhone(tenancy) ?? '',
      start_date: tenancy.start_date,
      end_date: tenancy.end_date,
      status: tenancy.status,
      deposit_expected_paise: tenancy.deposit?.amount_paise ?? 0,
      deposit_received_paise: tenancy.deposit?.received_on
        ? (tenancy.deposit?.amount_paise ?? 0)
        : 0,
      deposit_received_on: tenancy.deposit?.received_on ?? null,
      deposit_mode: tenancy.deposit?.mode ?? null,
      deductions: tenancy.settlement.deductions,
      deductions_total_paise: dedTotal,
      applied_to_dues_paise: tenancy.settlement.applied_to_dues_paise,
      remaining_dues_paise: bal.outstanding,
      credit_paise: bal.credit,
      credit_note: null,
      refund_paise: tenancy.settlement.refund_paise,
      refunded_on: tenancy.settlement.refunded_on ?? null,
      mode: tenancy.settlement.mode ?? null,
      settled_at: tenancy.settlement.settled_at,
      notes: tenancy.settlement.notes ?? null,
      adjustment_payment_id: null,
      warnings: bal.outstanding > 0 ? ['remaining_dues_outstanding'] : [],
    };
    return HttpResponse.json(summary);
  }),
];
