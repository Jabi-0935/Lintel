import { mockPortfolioStore } from '@/features/properties/mocks';
import { mockTenancyStore } from '@/features/tenants/mocks';
import {
  getTenancyPropertyId,
  getTenancyPropertyName,
  getTenancyTenantName,
  getTenancyUnitName,
  getTodayIstIso,
  type TenancyOut,
} from '@/features/tenancies/schemas';
import type {
  ChargeAllocationOut,
  ChargeOut,
  ChargeSource,
  ChargeStatus,
  ChargeType,
} from '@/features/charges/schemas';
import type {
  PaymentAllocationInput,
  PaymentAllocationOut,
  PaymentMode,
  PaymentOut,
} from '@/features/payments/schemas';
import type {
  AuditAction,
  AuditLogOut,
  TenancyBalanceOut,
  TenancyLedgerOut,
  TimelineEntryOut,
} from './schemas';

const OWNER_ID = '507f1f77bcf86cd799439011';

interface InternalCharge {
  id: string;
  owner_id: string;
  tenancy_id: string;
  unit_id: string | null;
  tenant_id: string | null;
  type: ChargeType;
  label: string;
  period_start: string | null;
  period_end: string | null;
  amount_paise: number;
  due_date: string;
  source: ChargeSource;
  bill_id: string | null;
  notes: string | null;
  is_edited: boolean;
  last_edited_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  unit_name: string | null;
  tenant_name: string | null;
  property_id: string | null;
  property_name: string | null;
  created_at: string;
  updated_at: string;
}

interface InternalPayment {
  id: string;
  owner_id: string;
  tenancy_id: string;
  tenant_id: string | null;
  amount_paise: number;
  paid_on: string;
  mode: PaymentMode;
  reference: string | null;
  notes: string | null;
  proof_document_id: string | null;
  status: 'confirmed';
  warnings: string[];
  is_edited: boolean;
  last_edited_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  unit_name: string | null;
  tenant_name: string | null;
  property_id: string | null;
  property_name: string | null;
  created_at: string;
  updated_at: string;
}

interface InternalAllocation {
  payment_id: string;
  charge_id: string;
  tenancy_id: string;
  amount_paise: number;
}

interface IdempotencyEntry {
  payloadHash: string;
  paymentId: string;
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y = 2026, m = 1, d = 1] = isoDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function buildInitialData(): {
  charges: InternalCharge[];
  payments: InternalPayment[];
  allocations: InternalAllocation[];
  auditLogs: AuditLogOut[];
} {
  const today = getTodayIstIso();
  const prevMonthDate = addDaysIso(today, -35);
  const overdueDate = addDaysIso(today, -12);
  const recentPayDate = addDaysIso(today, -5);
  const dueSoonDate = addDaysIso(today, 4);

  const charges: InternalCharge[] = [
    // ten_1a_active (Aarav Mehta - Flat 1A): Feb Rent (paid), Elec (paid), Mar Rent (partial & overdue)
    {
      id: 'chg_1a_feb_rent',
      owner_id: OWNER_ID,
      tenancy_id: 'ten_1a_active',
      unit_id: 'unit_sunrise_1a',
      tenant_id: 'tenant_aarav',
      type: 'rent',
      label: 'February Rent',
      period_start: addDaysIso(prevMonthDate, -2),
      period_end: addDaysIso(prevMonthDate, 27),
      amount_paise: 1800000,
      due_date: prevMonthDate,
      source: 'system',
      bill_id: null,
      notes: null,
      is_edited: false,
      last_edited_at: null,
      cancelled_at: null,
      cancel_reason: null,
      unit_name: 'Flat 1A',
      tenant_name: 'Aarav Mehta',
      property_id: 'prop_sunrise_01',
      property_name: 'Sunrise Apartments',
      created_at: `${prevMonthDate}T00:05:00Z`,
      updated_at: `${prevMonthDate}T00:05:00Z`,
    },
    {
      id: 'chg_1a_feb_elec',
      owner_id: OWNER_ID,
      tenancy_id: 'ten_1a_active',
      unit_id: 'unit_sunrise_1a',
      tenant_id: 'tenant_aarav',
      type: 'electricity',
      label: 'Electricity Share',
      period_start: null,
      period_end: null,
      amount_paise: 145000,
      due_date: addDaysIso(prevMonthDate, 5),
      source: 'bill',
      bill_id: 'bill_mock_1',
      notes: 'Feb bill · 142 kWh',
      is_edited: false,
      last_edited_at: null,
      cancelled_at: null,
      cancel_reason: null,
      unit_name: 'Flat 1A',
      tenant_name: 'Aarav Mehta',
      property_id: 'prop_sunrise_01',
      property_name: 'Sunrise Apartments',
      created_at: `${addDaysIso(prevMonthDate, 1)}T10:00:00Z`,
      updated_at: `${addDaysIso(prevMonthDate, 1)}T10:00:00Z`,
    },
    {
      id: 'chg_1a_mar_rent',
      owner_id: OWNER_ID,
      tenancy_id: 'ten_1a_active',
      unit_id: 'unit_sunrise_1a',
      tenant_id: 'tenant_aarav',
      type: 'rent',
      label: 'March Rent',
      period_start: overdueDate,
      period_end: addDaysIso(overdueDate, 29),
      amount_paise: 1800000,
      due_date: overdueDate,
      source: 'system',
      bill_id: null,
      notes: null,
      is_edited: false,
      last_edited_at: null,
      cancelled_at: null,
      cancel_reason: null,
      unit_name: 'Flat 1A',
      tenant_name: 'Aarav Mehta',
      property_id: 'prop_sunrise_01',
      property_name: 'Sunrise Apartments',
      created_at: `${overdueDate}T00:05:00Z`,
      updated_at: `${overdueDate}T00:05:00Z`,
    },

    // ten_1b_active (Priya Nair - Flat 1B): Overpayment -> ₹5,000 advance credit
    {
      id: 'chg_1b_feb_rent',
      owner_id: OWNER_ID,
      tenancy_id: 'ten_1b_active',
      unit_id: 'unit_sunrise_1b',
      tenant_id: 'tenant_priya',
      type: 'rent',
      label: 'Monthly Rent',
      period_start: prevMonthDate,
      period_end: addDaysIso(prevMonthDate, 29),
      amount_paise: 1850000,
      due_date: prevMonthDate,
      source: 'system',
      bill_id: null,
      notes: null,
      is_edited: false,
      last_edited_at: null,
      cancelled_at: null,
      cancel_reason: null,
      unit_name: 'Flat 1B',
      tenant_name: 'Priya Nair',
      property_id: 'prop_sunrise_01',
      property_name: 'Sunrise Apartments',
      created_at: `${prevMonthDate}T00:05:00Z`,
      updated_at: `${prevMonthDate}T00:05:00Z`,
    },

    // ten_kav_gf (Rohan Kulkarni - Kaveri Villa Ground Floor): Cancelled charge + due soon charge
    {
      id: 'chg_kav_water_cancelled',
      owner_id: OWNER_ID,
      tenancy_id: 'ten_kav_gf',
      unit_id: 'unit_kaveri_gf',
      tenant_id: 'tenant_rohan',
      type: 'water',
      label: 'Water Tanker Charge',
      period_start: null,
      period_end: null,
      amount_paise: 200000,
      due_date: prevMonthDate,
      source: 'manual',
      bill_id: null,
      notes: 'Cancelled and moved to owner maintenance',
      is_edited: true,
      last_edited_at: `${recentPayDate}T11:00:00Z`,
      cancelled_at: `${recentPayDate}T11:00:00Z`,
      cancel_reason: 'Covered under owner maintenance',
      unit_name: 'Ground Floor',
      tenant_name: 'Rohan Kulkarni',
      property_id: 'prop_kaveri_02',
      property_name: 'Kaveri Villa',
      created_at: `${prevMonthDate}T09:00:00Z`,
      updated_at: `${recentPayDate}T11:00:00Z`,
    },
    {
      id: 'chg_kav_mar_rent',
      owner_id: OWNER_ID,
      tenancy_id: 'ten_kav_gf',
      unit_id: 'unit_kaveri_gf',
      tenant_id: 'tenant_rohan',
      type: 'rent',
      label: 'March Rent',
      period_start: dueSoonDate,
      period_end: addDaysIso(dueSoonDate, 29),
      amount_paise: 3200000,
      due_date: dueSoonDate,
      source: 'system',
      bill_id: null,
      notes: null,
      is_edited: false,
      last_edited_at: null,
      cancelled_at: null,
      cancel_reason: null,
      unit_name: 'Ground Floor',
      tenant_name: 'Rohan Kulkarni',
      property_id: 'prop_kaveri_02',
      property_name: 'Kaveri Villa',
      created_at: `${recentPayDate}T00:05:00Z`,
      updated_at: `${recentPayDate}T00:05:00Z`,
    },
  ];

  const payments: InternalPayment[] = [
    // Edited payment covering Feb rent + Electricity on ten_1a_active
    {
      id: 'pay_1a_feb_upi',
      owner_id: OWNER_ID,
      tenancy_id: 'ten_1a_active',
      tenant_id: 'tenant_aarav',
      amount_paise: 1945000,
      paid_on: addDaysIso(prevMonthDate, 2),
      mode: 'upi',
      reference: 'UPI-88412',
      notes: 'Corrected amount to include electricity share',
      proof_document_id: null,
      status: 'confirmed',
      warnings: [],
      is_edited: true,
      last_edited_at: `${addDaysIso(prevMonthDate, 3)}T14:20:00Z`,
      cancelled_at: null,
      cancel_reason: null,
      unit_name: 'Flat 1A',
      tenant_name: 'Aarav Mehta',
      property_id: 'prop_sunrise_01',
      property_name: 'Sunrise Apartments',
      created_at: `${addDaysIso(prevMonthDate, 2)}T10:00:00Z`,
      updated_at: `${addDaysIso(prevMonthDate, 3)}T14:20:00Z`,
    },
    // Partial payment on March rent for ten_1a_active (₹9,000 of ₹18,000)
    {
      id: 'pay_1a_mar_partial',
      owner_id: OWNER_ID,
      tenancy_id: 'ten_1a_active',
      tenant_id: 'tenant_aarav',
      amount_paise: 900000,
      paid_on: recentPayDate,
      mode: 'upi',
      reference: 'UPI-91004',
      notes: 'Part payment for March rent',
      proof_document_id: null,
      status: 'confirmed',
      warnings: [],
      is_edited: false,
      last_edited_at: null,
      cancelled_at: null,
      cancel_reason: null,
      unit_name: 'Flat 1A',
      tenant_name: 'Aarav Mehta',
      property_id: 'prop_sunrise_01',
      property_name: 'Sunrise Apartments',
      created_at: `${recentPayDate}T11:30:00Z`,
      updated_at: `${recentPayDate}T11:30:00Z`,
    },
    // Overpayment on ten_1b_active (₹23,500 paid against ₹18,500 -> ₹5,000 credit)
    {
      id: 'pay_1b_overpay',
      owner_id: OWNER_ID,
      tenancy_id: 'ten_1b_active',
      tenant_id: 'tenant_priya',
      amount_paise: 2350000,
      paid_on: addDaysIso(prevMonthDate, 1),
      mode: 'bank_transfer',
      reference: 'NEFT-44201',
      notes: 'Includes ₹5,000 advance towards next month',
      proof_document_id: null,
      status: 'confirmed',
      warnings: [],
      is_edited: false,
      last_edited_at: null,
      cancelled_at: null,
      cancel_reason: null,
      unit_name: 'Flat 1B',
      tenant_name: 'Priya Nair',
      property_id: 'prop_sunrise_01',
      property_name: 'Sunrise Apartments',
      created_at: `${addDaysIso(prevMonthDate, 1)}T15:00:00Z`,
      updated_at: `${addDaysIso(prevMonthDate, 1)}T15:00:00Z`,
    },
    // Payment on ten_kav_gf shifted after water charge was cancelled (₹20,000 applied to March Rent)
    {
      id: 'pay_kav_advance',
      owner_id: OWNER_ID,
      tenancy_id: 'ten_kav_gf',
      tenant_id: 'tenant_rohan',
      amount_paise: 2000000,
      paid_on: recentPayDate,
      mode: 'cheque',
      reference: 'CHQ-55210',
      notes: null,
      proof_document_id: null,
      status: 'confirmed',
      warnings: [],
      is_edited: false,
      last_edited_at: null,
      cancelled_at: null,
      cancel_reason: null,
      unit_name: 'Ground Floor',
      tenant_name: 'Rohan Kulkarni',
      property_id: 'prop_kaveri_02',
      property_name: 'Kaveri Villa',
      created_at: `${recentPayDate}T09:15:00Z`,
      updated_at: `${recentPayDate}T09:15:00Z`,
    },
  ];

  const auditLogs: AuditLogOut[] = [
    {
      id: 'aud_pay_1a_create',
      owner_id: OWNER_ID,
      actor_id: OWNER_ID,
      entity_type: 'payment',
      entity_id: 'pay_1a_feb_upi',
      action: 'create',
      before: null,
      after: {
        amount_paise: 1800000,
        mode: 'upi',
        paid_on: addDaysIso(prevMonthDate, 2),
        reference: 'UPI-88412',
      },
      at: `${addDaysIso(prevMonthDate, 2)}T10:00:00Z`,
      request_id: 'req_seed_1',
    },
    {
      id: 'aud_pay_1a_update',
      owner_id: OWNER_ID,
      actor_id: OWNER_ID,
      entity_type: 'payment',
      entity_id: 'pay_1a_feb_upi',
      action: 'update',
      before: {
        amount_paise: 1800000,
        notes: null,
      },
      after: {
        amount_paise: 1945000,
        notes: 'Corrected amount to include electricity share',
      },
      at: `${addDaysIso(prevMonthDate, 3)}T14:20:00Z`,
      request_id: 'req_seed_2',
    },
    {
      id: 'aud_chg_kav_cancel',
      owner_id: OWNER_ID,
      actor_id: OWNER_ID,
      entity_type: 'charge',
      entity_id: 'chg_kav_water_cancelled',
      action: 'cancel',
      before: {
        cancelled_at: null,
        cancel_reason: null,
      },
      after: {
        cancelled_at: `${recentPayDate}T11:00:00Z`,
        cancel_reason: 'Covered under owner maintenance',
      },
      at: `${recentPayDate}T11:00:00Z`,
      request_id: 'req_seed_3',
    },
  ];

  return { charges, payments, allocations: [], auditLogs };
}

class MockLedgerStore {
  charges: InternalCharge[] = [];
  payments: InternalPayment[] = [];
  allocations: InternalAllocation[] = [];
  auditLogs: AuditLogOut[] = [];
  idempotency = new Map<string, IdempotencyEntry>();
  seq = 100;

  constructor() {
    this.reset();
  }

  reset() {
    const initial = buildInitialData();
    this.charges = initial.charges;
    this.payments = initial.payments;
    this.allocations = [];
    this.auditLogs = initial.auditLogs;
    this.idempotency.clear();
    this.seq = 100;

    const tenancyIds = new Set(this.charges.map((c) => c.tenancy_id));
    for (const tid of tenancyIds) {
      this.reallocateAllForTenancy(tid);
    }
  }

  nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}_${this.seq}`;
  }

  getTenancy(tenancyId: string): TenancyOut | undefined {
    return mockTenancyStore.tenancies.find((t) => t.id === tenancyId);
  }

  recordAudit(
    entityType: 'charge' | 'payment',
    entityId: string,
    action: AuditAction,
    before: Record<string, unknown> | null,
    after: Record<string, unknown> | null
  ) {
    this.auditLogs.unshift({
      id: this.nextId('aud'),
      owner_id: OWNER_ID,
      actor_id: OWNER_ID,
      entity_type: entityType,
      entity_id: entityId,
      action,
      before,
      after,
      at: new Date().toISOString(),
      request_id: `req_mock_${this.seq}`,
    });
  }

  reallocateAllForTenancy(tenancyId: string): void {
    this.allocations = this.allocations.filter((a) => a.tenancy_id !== tenancyId);

    const openCharges = this.charges
      .filter((c) => c.tenancy_id === tenancyId && !c.cancelled_at)
      .sort(
        (a, b) => a.due_date.localeCompare(b.due_date) || a.created_at.localeCompare(b.created_at)
      );

    const openPayments = this.payments
      .filter((p) => p.tenancy_id === tenancyId && !p.cancelled_at)
      .sort(
        (a, b) => a.paid_on.localeCompare(b.paid_on) || a.created_at.localeCompare(b.created_at)
      );

    const chargeRemaining = new Map<string, number>();
    for (const c of openCharges) {
      chargeRemaining.set(c.id, c.amount_paise);
    }

    for (const p of openPayments) {
      let rem = p.amount_paise;
      for (const c of openCharges) {
        if (rem <= 0) break;
        const cRem = chargeRemaining.get(c.id) ?? 0;
        if (cRem <= 0) continue;
        const take = Math.min(rem, cRem);
        this.allocations.push({
          payment_id: p.id,
          charge_id: c.id,
          tenancy_id: tenancyId,
          amount_paise: take,
        });
        chargeRemaining.set(c.id, cRem - take);
        rem -= take;
      }
    }
  }

  applyAvailableCreditFifo(tenancyId: string): void {
    const openCharges = this.charges
      .filter((c) => c.tenancy_id === tenancyId && !c.cancelled_at)
      .sort(
        (a, b) => a.due_date.localeCompare(b.due_date) || a.created_at.localeCompare(b.created_at)
      );

    const openPayments = this.payments
      .filter((p) => p.tenancy_id === tenancyId && !p.cancelled_at)
      .sort(
        (a, b) => a.paid_on.localeCompare(b.paid_on) || a.created_at.localeCompare(b.created_at)
      );

    for (const p of openPayments) {
      const used = this.allocations
        .filter((a) => a.payment_id === p.id)
        .reduce((sum, a) => sum + a.amount_paise, 0);
      let rem = p.amount_paise - used;
      if (rem <= 0) continue;

      for (const c of openCharges) {
        if (rem <= 0) break;
        const cAlloc = this.allocations
          .filter((a) => a.charge_id === c.id)
          .reduce((sum, a) => sum + a.amount_paise, 0);
        const cRem = c.amount_paise - cAlloc;
        if (cRem <= 0) continue;
        const take = Math.min(rem, cRem);
        const existing = this.allocations.find(
          (a) => a.payment_id === p.id && a.charge_id === c.id
        );
        if (existing) {
          existing.amount_paise += take;
        } else {
          this.allocations.push({
            payment_id: p.id,
            charge_id: c.id,
            tenancy_id: tenancyId,
            amount_paise: take,
          });
        }
        rem -= take;
      }
    }
  }

  toChargeOut(c: InternalCharge): ChargeOut {
    const today = getTodayIstIso();
    const tenancy = this.getTenancy(c.tenancy_id);
    const graceDays = tenancy?.grace_days ?? 0;

    const allocs = this.allocations.filter((a) => a.charge_id === c.id);
    const allocatedPaise = c.cancelled_at ? 0 : allocs.reduce((sum, a) => sum + a.amount_paise, 0);
    const outstandingPaise = c.cancelled_at ? 0 : Math.max(0, c.amount_paise - allocatedPaise);

    let status: ChargeStatus;
    if (c.cancelled_at) {
      status = 'cancelled';
    } else if (allocatedPaise >= c.amount_paise) {
      status = 'paid';
    } else if (allocatedPaise > 0) {
      status = 'partial';
    } else {
      status = 'unpaid';
    }

    const overdueThreshold = addDaysIso(c.due_date, graceDays);
    const isOverdue = !c.cancelled_at && status !== 'paid' && today > overdueThreshold;

    const chargeAllocations: ChargeAllocationOut[] = allocs
      .map((a) => {
        const pay = this.payments.find((p) => p.id === a.payment_id);
        if (!pay) return null;
        return {
          payment_id: pay.id,
          amount_paise: a.amount_paise,
          paid_on: pay.paid_on,
          mode: pay.mode,
        };
      })
      .filter((item): item is ChargeAllocationOut => item !== null);

    return {
      ...c,
      allocated_paise: allocatedPaise,
      outstanding_paise: outstandingPaise,
      status,
      is_overdue: isOverdue,
      allocations: chargeAllocations,
    };
  }

  toPaymentOut(p: InternalPayment): PaymentOut {
    const allocs = this.allocations.filter((a) => a.payment_id === p.id);
    const allocatedPaise = p.cancelled_at ? 0 : allocs.reduce((sum, a) => sum + a.amount_paise, 0);
    const unallocatedPaise = p.cancelled_at ? 0 : Math.max(0, p.amount_paise - allocatedPaise);

    const paymentAllocations: PaymentAllocationOut[] = allocs
      .map((a) => {
        const ch = this.charges.find((c) => c.id === a.charge_id);
        if (!ch) return null;
        return {
          charge_id: ch.id,
          amount_paise: a.amount_paise,
          charge_label: ch.label,
          charge_type: ch.type,
          due_date: ch.due_date,
        };
      })
      .filter((item): item is PaymentAllocationOut => item !== null);

    return {
      ...p,
      allocated_paise: allocatedPaise,
      unallocated_paise: unallocatedPaise,
      allocations: paymentAllocations,
    };
  }

  computeBalance(tenancyId: string): TenancyBalanceOut {
    const charges = this.charges
      .filter((c) => c.tenancy_id === tenancyId && !c.cancelled_at)
      .map((c) => this.toChargeOut(c));
    const payments = this.payments
      .filter((p) => p.tenancy_id === tenancyId && !p.cancelled_at)
      .map((p) => this.toPaymentOut(p));

    const charged = charges.reduce((s, c) => s + c.amount_paise, 0);
    const paid = payments.reduce((s, p) => s + p.amount_paise, 0);
    const allocated = charges.reduce((s, c) => s + c.allocated_paise, 0);
    const outstanding = charges.reduce((s, c) => s + c.outstanding_paise, 0);
    const credit = Math.max(0, paid - allocated);
    const overduePaise = charges
      .filter((c) => c.is_overdue)
      .reduce((s, c) => s + c.outstanding_paise, 0);

    const openOrdered = charges
      .filter((c) => c.outstanding_paise > 0)
      .sort((a, b) => a.due_date.localeCompare(b.due_date));

    const firstOpen = openOrdered[0];
    return {
      charged,
      paid,
      allocated,
      outstanding,
      credit,
      overdue_paise: overduePaise,
      next_due: firstOpen
        ? {
            charge_id: firstOpen.id,
            label: firstOpen.label,
            type: firstOpen.type,
            amount_paise: firstOpen.amount_paise,
            outstanding_paise: firstOpen.outstanding_paise,
            due_date: firstOpen.due_date,
          }
        : null,
    };
  }

  getLedger(tenancyId: string): TenancyLedgerOut {
    const charges = this.charges
      .filter((c) => c.tenancy_id === tenancyId)
      .map((c) => this.toChargeOut(c))
      .sort(
        (a, b) => b.due_date.localeCompare(a.due_date) || b.created_at.localeCompare(a.created_at)
      );

    const payments = this.payments
      .filter((p) => p.tenancy_id === tenancyId)
      .map((p) => this.toPaymentOut(p))
      .sort(
        (a, b) => b.paid_on.localeCompare(a.paid_on) || b.created_at.localeCompare(a.created_at)
      );

    const timeline: TimelineEntryOut[] = [
      ...charges.map((c): TimelineEntryOut => ({
        kind: 'charge',
        id: c.id,
        event_date: c.due_date,
        created_at: c.created_at,
        amount_paise: c.amount_paise,
        label: c.label,
        is_edited: c.is_edited,
        last_edited_at: c.last_edited_at ?? null,
        cancelled_at: c.cancelled_at ?? null,
        cancel_reason: c.cancel_reason ?? null,
        charge: c,
        payment: null,
      })),
      ...payments.map((p): TimelineEntryOut => ({
        kind: 'payment',
        id: p.id,
        event_date: p.paid_on,
        created_at: p.created_at,
        amount_paise: p.amount_paise,
        label: `Payment · ${p.mode.toUpperCase()}`,
        is_edited: p.is_edited,
        last_edited_at: p.last_edited_at ?? null,
        cancelled_at: p.cancelled_at ?? null,
        cancel_reason: p.cancel_reason ?? null,
        charge: null,
        payment: p,
      })),
    ].sort(
      (a, b) => b.event_date.localeCompare(a.event_date) || b.created_at.localeCompare(a.created_at)
    );

    return {
      balance: this.computeBalance(tenancyId),
      charges,
      payments,
      timeline,
    };
  }

  createPayment(
    tenancy: TenancyOut,
    payload: {
      amount_paise: number;
      paid_on: string;
      mode: PaymentMode;
      reference?: string | null;
      notes?: string | null;
      proof_document_id?: string | null;
      allocations?: PaymentAllocationInput[] | null;
    }
  ): { payment?: PaymentOut; error?: { status: number; code: string; message: string } } {
    const now = new Date().toISOString();
    const unit = mockPortfolioStore.units.find((u) => u.id === tenancy.unit_id);
    const prop = unit
      ? mockPortfolioStore.properties.find((p) => p.id === unit.property_id)
      : undefined;

    if (payload.allocations && payload.allocations.length > 0) {
      const sumAlloc = payload.allocations.reduce((s, a) => s + a.amount_paise, 0);
      if (sumAlloc > payload.amount_paise) {
        return {
          error: {
            status: 422,
            code: 'payment_exceeds_allocation',
            message: 'Total allocated amount exceeds the payment amount.',
          },
        };
      }
      for (const item of payload.allocations) {
        const ch = this.charges.find(
          (c) => c.id === item.charge_id && c.tenancy_id === tenancy.id && !c.cancelled_at
        );
        if (!ch) {
          return {
            error: {
              status: 422,
              code: 'allocation_invalid',
              message: 'Selected charge does not exist on this tenancy or is cancelled.',
            },
          };
        }
        const chOut = this.toChargeOut(ch);
        if (item.amount_paise <= 0 || item.amount_paise > chOut.outstanding_paise) {
          return {
            error: {
              status: 422,
              code: 'allocation_invalid',
              message: `Allocation for ${ch.label} exceeds remaining balance.`,
            },
          };
        }
      }
    }

    const warnings: string[] = [];
    if (payload.paid_on < tenancy.start_date) {
      warnings.push('Payment date is earlier than the tenancy start date.');
    }

    const created: InternalPayment = {
      id: this.nextId('pay'),
      owner_id: OWNER_ID,
      tenancy_id: tenancy.id,
      tenant_id: tenancy.tenant_id,
      amount_paise: payload.amount_paise,
      paid_on: payload.paid_on,
      mode: payload.mode,
      reference: payload.reference ?? null,
      notes: payload.notes ?? null,
      proof_document_id: payload.proof_document_id ?? null,
      status: 'confirmed',
      warnings,
      is_edited: false,
      last_edited_at: null,
      cancelled_at: null,
      cancel_reason: null,
      unit_name: unit?.name ?? getTenancyUnitName(tenancy),
      tenant_name: getTenancyTenantName(tenancy),
      property_id: getTenancyPropertyId(tenancy) ?? unit?.property_id ?? null,
      property_name: getTenancyPropertyName(tenancy) ?? prop?.name ?? null,
      created_at: now,
      updated_at: now,
    };

    this.payments.unshift(created);

    if (payload.allocations && payload.allocations.length > 0) {
      for (const item of payload.allocations) {
        this.allocations.push({
          payment_id: created.id,
          charge_id: item.charge_id,
          tenancy_id: tenancy.id,
          amount_paise: item.amount_paise,
        });
      }
    } else {
      this.applyAvailableCreditFifo(tenancy.id);
    }

    this.recordAudit('payment', created.id, 'create', null, {
      amount_paise: created.amount_paise,
      mode: created.mode,
      paid_on: created.paid_on,
      reference: created.reference,
    });

    return { payment: this.toPaymentOut(created) };
  }
}

export const mockLedgerStore = new MockLedgerStore();

export function resetLedgerMocks(): void {
  mockLedgerStore.reset();
}
