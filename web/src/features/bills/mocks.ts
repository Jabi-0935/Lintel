import { http, HttpResponse } from 'msw';
import { mockLedgerStore } from '@/features/ledger/mockStore';
import { mockErrorJson, mockPortfolioStore, paginateMockItems } from '@/features/properties/mocks';
import type { UtilityType } from '@/features/properties/schemas';
import { getTenancyTenantName, type TenancyOut } from '@/features/tenancies/schemas';
import { mockTenancyStore } from '@/features/tenants/mocks';
import type {
  BillCancelPayload,
  BillCreatePayload,
  BillManualShareInput,
  BillOut,
  BillPreviewShareOut,
  BillPreviewSplitOut,
  BillPreviewSplitPayload,
  BillScope,
  BillShareOut,
  BillUpdatePayload,
  SplitMode,
} from './schemas';
import { formatBillPeriodLabel, monthKeyToPeriodBounds } from './schemas';

const BASE = '*/api/v1';
const OWNER_ID = '507f1f77bcf86cd799439011';

interface StoredBill {
  id: string;
  owner_id: string;
  scope: BillScope;
  property_id: string;
  unit_id: string | null;
  type: UtilityType;
  period_start: string;
  period_end: string;
  amount_paise: number;
  units_consumed: number | null;
  bill_number: string | null;
  bill_due_date: string | null;
  bill_document_id: string | null;
  split_mode: SplitMode | null;
  charge_tenant: boolean;
  shares: {
    unit_id: string;
    tenancy_id: string | null;
    amount_paise: number;
    charge_id: string | null;
  }[];
  owner_absorbed_paise: number;
  warnings: string[];
  notes: string | null;
  is_edited: boolean;
  last_edited_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
}

function splitEqualMock(totalPaise: number, n: number): number[] {
  if (n <= 0) return [];
  const base = Math.floor(totalPaise / n);
  const rem = totalPaise % n;
  return Array.from({ length: n }, (_, i) => base + (i < rem ? 1 : 0));
}

function selectOverlappingTenancy(
  unitId: string,
  periodStart: string,
  periodEnd: string
): TenancyOut | null {
  const candidates = mockTenancyStore.tenancies.filter((t) => {
    if (t.unit_id !== unitId || t.archived_at) return false;
    if (t.status !== 'active' && t.status !== 'ended') return false;
    const tEnd = t.end_date ?? '9999-12-31';
    return t.start_date <= periodEnd && tEnd >= periodStart;
  });
  if (candidates.length === 0) return null;
  const activeOnEnd = candidates.filter(
    (t) =>
      t.start_date <= periodEnd &&
      (t.end_date === null || t.end_date === undefined || t.end_date >= periodEnd)
  );
  const pool = activeOnEnd.length > 0 ? activeOnEnd : candidates;
  return (
    [...pool].sort(
      (a, b) => b.start_date.localeCompare(a.start_date) || b.id.localeCompare(a.id)
    )[0] ?? null
  );
}

function computePropertySplitPlan(payload: {
  property_id: string;
  period_start: string;
  period_end: string;
  amount_paise: number;
  split_mode: SplitMode;
  manual_shares?: BillManualShareInput[] | null;
}): {
  shares: BillPreviewShareOut[];
  owner_absorbed_paise: number;
  warnings: string[];
  error?: { status: number; code: string; message: string };
} {
  if (payload.period_end < payload.period_start) {
    return {
      shares: [],
      owner_absorbed_paise: 0,
      warnings: [],
      error: {
        status: 422,
        code: 'bill_period_invalid',
        message: 'period_end must be on or after period_start',
      },
    };
  }

  const units = mockPortfolioStore.units
    .filter((u) => u.property_id === payload.property_id && !u.archived_at)
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));

  const eligible: { unitId: string; unitName: string; tenancy: TenancyOut }[] = [];
  let vacantCount = 0;

  for (const unit of units) {
    const tenancy = selectOverlappingTenancy(unit.id, payload.period_start, payload.period_end);
    if (tenancy) {
      eligible.push({ unitId: unit.id, unitName: unit.name, tenancy });
    } else {
      vacantCount += 1;
    }
  }

  const warnings: string[] = [];

  if (payload.split_mode === 'owner_pays') {
    warnings.push('Owner pays mode selected; entire bill absorbed by owner.');
    return {
      shares: [],
      owner_absorbed_paise: payload.amount_paise,
      warnings,
    };
  }

  if (eligible.length === 0) {
    warnings.push('No occupied units in billing period; entire bill absorbed by owner.');
    return {
      shares: [],
      owner_absorbed_paise: payload.amount_paise,
      warnings,
    };
  }

  if (payload.split_mode === 'equal') {
    const parts = splitEqualMock(payload.amount_paise, eligible.length);
    const shares: BillPreviewShareOut[] = eligible.map((item, idx) => ({
      unit_id: item.unitId,
      unit_name: item.unitName,
      tenancy_id: item.tenancy.id,
      tenant_id: item.tenancy.tenant_id,
      tenant_name: getTenancyTenantName(item.tenancy),
      amount_paise: parts[idx] ?? 0,
    }));
    if (vacantCount > 0) {
      warnings.push(`${vacantCount} vacant unit(s) excluded from split.`);
    }
    return {
      shares,
      owner_absorbed_paise: 0,
      warnings,
    };
  }

  // manual mode
  const manualList = payload.manual_shares ?? [];
  const manualMap = new Map<string, number>();
  for (const item of manualList) {
    if (manualMap.has(item.unit_id)) {
      return {
        shares: [],
        owner_absorbed_paise: 0,
        warnings: [],
        error: {
          status: 422,
          code: 'bill_split_invalid',
          message: `Duplicate unit_id '${item.unit_id}' in manual_shares`,
        },
      };
    }
    if (item.amount_paise < 0) {
      return {
        shares: [],
        owner_absorbed_paise: 0,
        warnings: [],
        error: {
          status: 422,
          code: 'bill_split_invalid',
          message: 'Share amount cannot be negative.',
        },
      };
    }
    if (!eligible.some((e) => e.unitId === item.unit_id)) {
      return {
        shares: [],
        owner_absorbed_paise: 0,
        warnings: [],
        error: {
          status: 422,
          code: 'bill_split_invalid',
          message: 'Manual shares can only target occupied flats in this period.',
        },
      };
    }
    manualMap.set(item.unit_id, item.amount_paise);
  }

  const totalAssigned = Array.from(manualMap.values()).reduce((s, v) => s + v, 0);
  if (totalAssigned > payload.amount_paise) {
    return {
      shares: [],
      owner_absorbed_paise: 0,
      warnings: [],
      error: {
        status: 422,
        code: 'bill_split_invalid',
        message: 'Sum of manual shares exceeds total bill amount.',
      },
    };
  }

  const shares: BillPreviewShareOut[] = [];
  for (const item of eligible) {
    const amt = manualMap.get(item.unitId) ?? 0;
    if (amt > 0) {
      shares.push({
        unit_id: item.unitId,
        unit_name: item.unitName,
        tenancy_id: item.tenancy.id,
        tenant_id: item.tenancy.tenant_id,
        tenant_name: getTenancyTenantName(item.tenancy),
        amount_paise: amt,
      });
    }
  }

  const absorbed = payload.amount_paise - totalAssigned;
  if (absorbed > 0) {
    warnings.push(`₹${(absorbed / 100).toLocaleString('en-IN')} absorbed by owner.`);
  }
  return {
    shares,
    owner_absorbed_paise: absorbed,
    warnings,
  };
}

function buildInitialBills(): StoredBill[] {
  const febBounds = monthKeyToPeriodBounds('2026-02');
  const marBounds = monthKeyToPeriodBounds('2026-03');

  return [
    {
      id: 'bill_sunrise_water',
      owner_id: OWNER_ID,
      scope: 'property',
      property_id: 'prop_sunrise_01',
      unit_id: null,
      type: 'water',
      period_start: marBounds.period_start,
      period_end: marBounds.period_end,
      amount_paise: 360000,
      units_consumed: 48,
      bill_number: 'BW-9012',
      bill_due_date: '2026-03-25',
      bill_document_id: null,
      split_mode: 'equal',
      charge_tenant: true,
      shares: [
        {
          unit_id: 'unit_sunrise_1a',
          tenancy_id: 'ten_1a_active',
          amount_paise: 180000,
          charge_id: 'chg_bill_water_1a',
        },
        {
          unit_id: 'unit_sunrise_1b',
          tenancy_id: 'ten_1b_active',
          amount_paise: 180000,
          charge_id: 'chg_bill_water_1b',
        },
      ],
      owner_absorbed_paise: 0,
      warnings: ['2 vacant unit(s) excluded from split.'],
      notes: 'Whole-building BWSSB sump tanker & meter bill',
      is_edited: true,
      last_edited_at: '2026-03-11T10:15:00Z',
      cancelled_at: null,
      cancel_reason: null,
      created_at: '2026-03-10T09:00:00Z',
      updated_at: '2026-03-11T10:15:00Z',
    },
    {
      id: 'bill_mock_1',
      owner_id: OWNER_ID,
      scope: 'unit',
      property_id: 'prop_sunrise_01',
      unit_id: 'unit_sunrise_1a',
      type: 'electricity',
      period_start: febBounds.period_start,
      period_end: febBounds.period_end,
      amount_paise: 145000,
      units_consumed: 142,
      bill_number: 'EL-1042',
      bill_due_date: '2026-02-20',
      bill_document_id: null,
      split_mode: null,
      charge_tenant: true,
      shares: [
        {
          unit_id: 'unit_sunrise_1a',
          tenancy_id: 'ten_1a_active',
          amount_paise: 145000,
          charge_id: 'chg_1a_feb_elec',
        },
      ],
      owner_absorbed_paise: 0,
      warnings: [],
      notes: 'Feb BESCOM sub-meter reading',
      is_edited: false,
      last_edited_at: null,
      cancelled_at: null,
      cancel_reason: null,
      created_at: '2026-02-15T10:00:00Z',
      updated_at: '2026-02-15T10:00:00Z',
    },
    {
      id: 'bill_kaveri_municipal',
      owner_id: OWNER_ID,
      scope: 'property',
      property_id: 'prop_kaveri_02',
      unit_id: null,
      type: 'municipal',
      period_start: febBounds.period_start,
      period_end: febBounds.period_end,
      amount_paise: 220000,
      units_consumed: null,
      bill_number: 'BBMP-771',
      bill_due_date: '2026-02-28',
      bill_document_id: null,
      split_mode: 'owner_pays',
      charge_tenant: true,
      shares: [],
      owner_absorbed_paise: 220000,
      warnings: ['Owner pays mode; entire bill absorbed by owner.'],
      notes: 'Annual BBMP garbage & civic cess',
      is_edited: false,
      last_edited_at: null,
      cancelled_at: null,
      cancel_reason: null,
      created_at: '2026-02-10T08:30:00Z',
      updated_at: '2026-02-10T08:30:00Z',
    },
  ];
}

function seedLinkedWaterCharges(): void {
  const existingIds = new Set(mockLedgerStore.charges.map((c) => c.id));
  const marBounds = monthKeyToPeriodBounds('2026-03');
  if (!existingIds.has('chg_bill_water_1a')) {
    mockLedgerStore.charges.push({
      id: 'chg_bill_water_1a',
      owner_id: OWNER_ID,
      tenancy_id: 'ten_1a_active',
      unit_id: 'unit_sunrise_1a',
      tenant_id: 'tenant_aarav',
      type: 'water',
      label: 'Water Bill (Mar 2026) · #BW-9012',
      period_start: marBounds.period_start,
      period_end: marBounds.period_end,
      amount_paise: 180000,
      due_date: '2026-03-25',
      source: 'bill',
      bill_id: 'bill_sunrise_water',
      notes: 'Whole-building BWSSB sump tanker & meter bill',
      is_edited: false,
      last_edited_at: null,
      cancelled_at: null,
      cancel_reason: null,
      unit_name: 'Flat 1A',
      tenant_name: 'Aarav Mehta',
      property_id: 'prop_sunrise_01',
      property_name: 'Sunrise Apartments',
      created_at: '2026-03-10T09:00:00Z',
      updated_at: '2026-03-10T09:00:00Z',
    });
  }
  if (!existingIds.has('chg_bill_water_1b')) {
    mockLedgerStore.charges.push({
      id: 'chg_bill_water_1b',
      owner_id: OWNER_ID,
      tenancy_id: 'ten_1b_active',
      unit_id: 'unit_sunrise_1b',
      tenant_id: 'tenant_priya',
      type: 'water',
      label: 'Water Bill (Mar 2026) · #BW-9012',
      period_start: marBounds.period_start,
      period_end: marBounds.period_end,
      amount_paise: 180000,
      due_date: '2026-03-25',
      source: 'bill',
      bill_id: 'bill_sunrise_water',
      notes: 'Whole-building BWSSB sump tanker & meter bill',
      is_edited: false,
      last_edited_at: null,
      cancelled_at: null,
      cancel_reason: null,
      unit_name: 'Flat 1B',
      tenant_name: 'Priya Nair',
      property_id: 'prop_sunrise_01',
      property_name: 'Sunrise Apartments',
      created_at: '2026-03-10T09:00:00Z',
      updated_at: '2026-03-10T09:00:00Z',
    });
  }

  mockLedgerStore.reallocateAllForTenancy('ten_1a_active');
  mockLedgerStore.reallocateAllForTenancy('ten_1b_active');

  if (!mockLedgerStore.auditLogs.some((a) => a.entity_id === 'bill_sunrise_water')) {
    mockLedgerStore.auditLogs.unshift({
      id: 'aud_bill_water_update',
      owner_id: OWNER_ID,
      actor_id: OWNER_ID,
      entity_type: 'bill',
      entity_id: 'bill_sunrise_water',
      action: 'update',
      before: {
        amount_paise: 320000,
        units_consumed: 42,
      },
      after: {
        amount_paise: 360000,
        units_consumed: 48,
      },
      at: '2026-03-11T10:15:00Z',
      request_id: 'req_mock_bill_1',
    });
    mockLedgerStore.auditLogs.unshift({
      id: 'aud_bill_water_create',
      owner_id: OWNER_ID,
      actor_id: OWNER_ID,
      entity_type: 'bill',
      entity_id: 'bill_sunrise_water',
      action: 'create',
      before: null,
      after: {
        amount_paise: 320000,
        split_mode: 'equal',
        units_consumed: 42,
      },
      at: '2026-03-10T09:00:00Z',
      request_id: 'req_mock_bill_0',
    });
  }
}

class MockBillStore {
  bills: StoredBill[] = [];
  seq = 200;

  constructor() {
    this.reset();
  }

  reset() {
    this.bills = buildInitialBills();
    this.seq = 200;
    seedLinkedWaterCharges();
  }

  nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}_${this.seq}`;
  }

  recordBillAudit(
    billId: string,
    action: 'create' | 'update' | 'cancel',
    before: Record<string, unknown> | null,
    after: Record<string, unknown> | null
  ) {
    mockLedgerStore.auditLogs.unshift({
      id: this.nextId('aud_bill'),
      owner_id: OWNER_ID,
      actor_id: OWNER_ID,
      entity_type: 'bill',
      entity_id: billId,
      action,
      before,
      after,
      at: new Date().toISOString(),
      request_id: `req_mock_bill_${this.seq}`,
    });
  }

  enrich(bill: StoredBill): BillOut {
    const prop = mockPortfolioStore.properties.find((p) => p.id === bill.property_id);
    const unit = bill.unit_id
      ? mockPortfolioStore.units.find((u) => u.id === bill.unit_id)
      : undefined;

    const sharesOut: BillShareOut[] = bill.shares.map((s) => {
      const sUnit = mockPortfolioStore.units.find((u) => u.id === s.unit_id);
      const sTenancy = s.tenancy_id
        ? mockTenancyStore.tenancies.find((t) => t.id === s.tenancy_id)
        : undefined;
      const rawCharge = s.charge_id
        ? mockLedgerStore.charges.find((c) => c.id === s.charge_id)
        : undefined;
      const chargeOut = rawCharge ? mockLedgerStore.toChargeOut(rawCharge) : undefined;

      return {
        unit_id: s.unit_id,
        unit_name: sUnit?.name ?? null,
        tenancy_id: s.tenancy_id,
        tenant_id: sTenancy?.tenant_id ?? null,
        tenant_name: sTenancy ? getTenancyTenantName(sTenancy) : null,
        amount_paise: s.amount_paise,
        charge_id: s.charge_id,
        charge_status: chargeOut?.status ?? null,
        charge_allocated_paise: chargeOut?.allocated_paise ?? null,
        charge_outstanding_paise: chargeOut?.outstanding_paise ?? null,
        charge_is_overdue: chargeOut?.is_overdue ?? null,
      };
    });

    return {
      ...bill,
      property_name: prop?.name ?? null,
      unit_name: unit?.name ?? null,
      shares: sharesOut,
    };
  }
}

export const mockBillStore = new MockBillStore();

export function resetBillsMocks(): void {
  mockBillStore.reset();
}

export function clearBillsMocksForEmptyTest(): void {
  mockBillStore.bills = [];
}

function makeBillChargeLabel(
  type: UtilityType,
  periodStart: string,
  periodEnd: string,
  billNumber?: string | null
): string {
  const typeLabel = type.charAt(0).toUpperCase() + type.slice(1);
  const periodStr = formatBillPeriodLabel(periodStart, periodEnd);
  const base = `${typeLabel} Bill (${periodStr})`;
  return billNumber ? `${base} · #${billNumber}` : base;
}

export const billsHandlers = [
  http.post(`${BASE}/bills/preview-split`, async ({ request }) => {
    const body = (await request.json()) as BillPreviewSplitPayload;
    const prop = mockPortfolioStore.properties.find((p) => p.id === body.property_id);
    if (!prop) {
      return mockErrorJson(404, 'not_found', 'Property not found.');
    }
    const plan = computePropertySplitPlan({
      property_id: body.property_id,
      period_start: body.period_start,
      period_end: body.period_end,
      amount_paise: body.amount_paise,
      split_mode: body.split_mode,
      manual_shares: body.manual_shares,
    });
    if (plan.error) {
      return mockErrorJson(plan.error.status, plan.error.code, plan.error.message);
    }
    const res: BillPreviewSplitOut = {
      shares: plan.shares,
      owner_absorbed_paise: plan.owner_absorbed_paise,
      warnings: plan.warnings,
    };
    return HttpResponse.json(res);
  }),

  http.get(`${BASE}/bills`, ({ request }) => {
    const url = new URL(request.url);
    const propertyId = url.searchParams.get('property_id');
    const unitId = url.searchParams.get('unit_id');
    const tenancyId = url.searchParams.get('tenancy_id');
    const billType = url.searchParams.get('type');
    const period = url.searchParams.get('period');
    const includeCancelled = url.searchParams.get('include_cancelled') !== 'false';
    const cursor = url.searchParams.get('cursor');
    const limitParam = url.searchParams.get('limit');

    const filtered = mockBillStore.bills
      .filter((b) => {
        if (propertyId && b.property_id !== propertyId) return false;
        if (unitId && b.unit_id !== unitId && !b.shares.some((s) => s.unit_id === unitId)) {
          return false;
        }
        if (tenancyId && !b.shares.some((s) => s.tenancy_id === tenancyId)) return false;
        if (billType && b.type !== billType) return false;
        if (period) {
          const bounds = monthKeyToPeriodBounds(period);
          if (b.period_start > bounds.period_end || b.period_end < bounds.period_start) {
            return false;
          }
        }
        if (!includeCancelled && b.cancelled_at) return false;
        return true;
      })
      .sort(
        (a, b) =>
          b.period_start.localeCompare(a.period_start) || b.created_at.localeCompare(a.created_at)
      )
      .map((b) => mockBillStore.enrich(b));

    return HttpResponse.json(paginateMockItems(filtered, cursor, limitParam));
  }),

  http.post(`${BASE}/bills`, async ({ request }) => {
    const body = (await request.json()) as BillCreatePayload;
    const prop = mockPortfolioStore.properties.find((p) => p.id === body.property_id);
    if (!prop) {
      return mockErrorJson(404, 'not_found', 'Property not found.');
    }

    const defaultBounds = monthKeyToPeriodBounds('2026-03');
    const periodStart = body.period_start ?? defaultBounds.period_start;
    const periodEnd = body.period_end ?? defaultBounds.period_end;
    if (periodEnd < periodStart) {
      return mockErrorJson(
        422,
        'bill_period_invalid',
        'period_end must be on or after period_start'
      );
    }

    const now = new Date().toISOString();
    const billId = mockBillStore.nextId('bill');
    const dueDate = body.bill_due_date ?? periodEnd;
    const label = makeBillChargeLabel(body.type, periodStart, periodEnd, body.bill_number);

    let sharesToCreate: BillPreviewShareOut[] = [];
    let ownerAbsorbed = 0;
    let warnings: string[] = [];

    if (body.scope === 'unit') {
      if (!body.unit_id) {
        return mockErrorJson(422, 'validation_error', 'unit_id is required for unit scope');
      }
      const unit = mockPortfolioStore.units.find(
        (u) => u.id === body.unit_id && u.property_id === body.property_id
      );
      if (!unit) {
        return mockErrorJson(404, 'not_found', 'Flat not found.');
      }
      if (!body.charge_tenant) {
        ownerAbsorbed = body.amount_paise;
        warnings = ['Owner pays mode selected; entire bill absorbed by owner.'];
      } else {
        const tenancy = selectOverlappingTenancy(unit.id, periodStart, periodEnd);
        if (!tenancy) {
          ownerAbsorbed = body.amount_paise;
          warnings = ['Unit was vacant during billing period; entire bill absorbed by owner.'];
        } else {
          sharesToCreate = [
            {
              unit_id: unit.id,
              unit_name: unit.name,
              tenancy_id: tenancy.id,
              tenant_id: tenancy.tenant_id,
              tenant_name: getTenancyTenantName(tenancy),
              amount_paise: body.amount_paise,
            },
          ];
        }
      }
    } else {
      if (!body.split_mode) {
        return mockErrorJson(
          422,
          'bill_split_invalid',
          'split_mode is required when scope is property'
        );
      }
      const plan = computePropertySplitPlan({
        property_id: body.property_id,
        period_start: periodStart,
        period_end: periodEnd,
        amount_paise: body.amount_paise,
        split_mode: body.split_mode,
        manual_shares: body.manual_shares,
      });
      if (plan.error) {
        return mockErrorJson(plan.error.status, plan.error.code, plan.error.message);
      }
      sharesToCreate = plan.shares;
      ownerAbsorbed = plan.owner_absorbed_paise;
      warnings = plan.warnings;
    }

    const persistedShares: StoredBill['shares'] = [];
    const affectedTenancies = new Set<string>();

    for (const share of sharesToCreate) {
      if (share.amount_paise <= 0) continue;
      const chargeId = mockLedgerStore.nextId('chg');
      const tenancy = mockTenancyStore.tenancies.find((t) => t.id === share.tenancy_id);
      mockLedgerStore.charges.unshift({
        id: chargeId,
        owner_id: OWNER_ID,
        tenancy_id: share.tenancy_id,
        unit_id: share.unit_id,
        tenant_id: share.tenant_id ?? tenancy?.tenant_id ?? null,
        type: body.type,
        label,
        period_start: periodStart,
        period_end: periodEnd,
        amount_paise: share.amount_paise,
        due_date: dueDate,
        source: 'bill',
        bill_id: billId,
        notes: body.notes ?? null,
        is_edited: false,
        last_edited_at: null,
        cancelled_at: null,
        cancel_reason: null,
        unit_name: share.unit_name,
        tenant_name: share.tenant_name ?? null,
        property_id: prop.id,
        property_name: prop.name,
        created_at: now,
        updated_at: now,
      });
      affectedTenancies.add(share.tenancy_id);
      persistedShares.push({
        unit_id: share.unit_id,
        tenancy_id: share.tenancy_id,
        amount_paise: share.amount_paise,
        charge_id: chargeId,
      });
    }

    for (const tid of affectedTenancies) {
      mockLedgerStore.applyAvailableCreditFifo(tid);
    }

    const created: StoredBill = {
      id: billId,
      owner_id: OWNER_ID,
      scope: body.scope,
      property_id: body.property_id,
      unit_id: body.unit_id ?? null,
      type: body.type,
      period_start: periodStart,
      period_end: periodEnd,
      amount_paise: body.amount_paise,
      units_consumed: body.units_consumed ?? null,
      bill_number: body.bill_number ?? null,
      bill_due_date: body.bill_due_date ?? null,
      bill_document_id: body.bill_document_id ?? null,
      split_mode: body.scope === 'property' ? (body.split_mode ?? null) : null,
      charge_tenant: body.charge_tenant ?? true,
      shares: persistedShares,
      owner_absorbed_paise: ownerAbsorbed,
      warnings,
      notes: body.notes ?? null,
      is_edited: false,
      last_edited_at: null,
      cancelled_at: null,
      cancel_reason: null,
      created_at: now,
      updated_at: now,
    };

    mockBillStore.bills.unshift(created);
    mockBillStore.recordBillAudit(billId, 'create', null, {
      amount_paise: created.amount_paise,
      split_mode: created.split_mode,
      owner_absorbed_paise: created.owner_absorbed_paise,
    });

    return HttpResponse.json(mockBillStore.enrich(created), { status: 201 });
  }),

  http.get(`${BASE}/bills/:id`, ({ params }) => {
    const id = String(params.id);
    const bill = mockBillStore.bills.find((b) => b.id === id);
    if (!bill) {
      return mockErrorJson(404, 'not_found', 'Bill not found.');
    }
    return HttpResponse.json(mockBillStore.enrich(bill));
  }),

  http.patch(`${BASE}/bills/:id`, async ({ params, request }) => {
    const id = String(params.id);
    const bill = mockBillStore.bills.find((b) => b.id === id);
    if (!bill) {
      return mockErrorJson(404, 'not_found', 'Bill not found.');
    }
    if (bill.cancelled_at) {
      return mockErrorJson(409, 'conflict', 'Cancelled bill cannot be edited.');
    }

    const body = (await request.json()) as BillUpdatePayload;
    const before = {
      type: bill.type,
      period_start: bill.period_start,
      period_end: bill.period_end,
      amount_paise: bill.amount_paise,
      units_consumed: bill.units_consumed,
      bill_number: bill.bill_number,
      bill_due_date: bill.bill_due_date,
      split_mode: bill.split_mode,
      charge_tenant: bill.charge_tenant,
      owner_absorbed_paise: bill.owner_absorbed_paise,
    };

    const nextType = body.type ?? bill.type;
    const nextStart = body.period_start ?? bill.period_start;
    const nextEnd = body.period_end ?? bill.period_end;
    if (nextEnd < nextStart) {
      return mockErrorJson(
        422,
        'bill_period_invalid',
        'period_end must be on or after period_start'
      );
    }
    const nextAmount = body.amount_paise ?? bill.amount_paise;
    const nextSplitMode = body.split_mode ?? bill.split_mode;
    const nextChargeTenant = body.charge_tenant ?? bill.charge_tenant;
    const nextDueDate = body.bill_due_date !== undefined ? body.bill_due_date : bill.bill_due_date;
    const nextNumber = body.bill_number !== undefined ? body.bill_number : bill.bill_number;
    const nextNotes = body.notes !== undefined ? body.notes : bill.notes;
    const nextUnits = body.units_consumed !== undefined ? body.units_consumed : bill.units_consumed;
    const nextDocId =
      body.bill_document_id !== undefined ? body.bill_document_id : bill.bill_document_id;

    let sharesToCreate: BillPreviewShareOut[] = [];
    let ownerAbsorbed = 0;
    let warnings: string[] = [];

    if (bill.scope === 'unit' && bill.unit_id) {
      const unit = mockPortfolioStore.units.find((u) => u.id === bill.unit_id);
      if (!nextChargeTenant) {
        ownerAbsorbed = nextAmount;
        warnings = ['Owner pays mode selected; entire bill absorbed by owner.'];
      } else {
        const tenancy = selectOverlappingTenancy(bill.unit_id, nextStart, nextEnd);
        if (!tenancy || !unit) {
          ownerAbsorbed = nextAmount;
          warnings = ['Unit was vacant during billing period; entire bill absorbed by owner.'];
        } else {
          sharesToCreate = [
            {
              unit_id: unit.id,
              unit_name: unit.name,
              tenancy_id: tenancy.id,
              tenant_id: tenancy.tenant_id,
              tenant_name: getTenancyTenantName(tenancy),
              amount_paise: nextAmount,
            },
          ];
        }
      }
    } else if (bill.scope === 'property' && nextSplitMode) {
      const effectiveManual =
        body.manual_shares !== undefined
          ? body.manual_shares
          : nextSplitMode === 'manual'
            ? bill.shares.map((s) => ({ unit_id: s.unit_id, amount_paise: s.amount_paise }))
            : null;
      const plan = computePropertySplitPlan({
        property_id: bill.property_id,
        period_start: nextStart,
        period_end: nextEnd,
        amount_paise: nextAmount,
        split_mode: nextSplitMode,
        manual_shares: effectiveManual,
      });
      if (plan.error) {
        return mockErrorJson(plan.error.status, plan.error.code, plan.error.message);
      }
      sharesToCreate = plan.shares;
      ownerAbsorbed = plan.owner_absorbed_paise;
      warnings = plan.warnings;
    }

    const now = new Date().toISOString();
    const affectedTenancies = new Set<string>();

    for (const ch of mockLedgerStore.charges) {
      if (ch.bill_id === bill.id && !ch.cancelled_at) {
        ch.cancelled_at = now;
        ch.cancel_reason = 'Utility bill updated';
        ch.is_edited = true;
        ch.last_edited_at = now;
        ch.updated_at = now;
        affectedTenancies.add(ch.tenancy_id);
      }
    }

    const prop = mockPortfolioStore.properties.find((p) => p.id === bill.property_id);
    const label = makeBillChargeLabel(nextType, nextStart, nextEnd, nextNumber);
    const dueDate = nextDueDate ?? nextEnd;
    const newShares: StoredBill['shares'] = [];

    for (const share of sharesToCreate) {
      if (share.amount_paise <= 0) continue;
      const chargeId = mockLedgerStore.nextId('chg');
      mockLedgerStore.charges.unshift({
        id: chargeId,
        owner_id: OWNER_ID,
        tenancy_id: share.tenancy_id,
        unit_id: share.unit_id,
        tenant_id: share.tenant_id ?? null,
        type: nextType,
        label,
        period_start: nextStart,
        period_end: nextEnd,
        amount_paise: share.amount_paise,
        due_date: dueDate,
        source: 'bill',
        bill_id: bill.id,
        notes: nextNotes ?? null,
        is_edited: false,
        last_edited_at: null,
        cancelled_at: null,
        cancel_reason: null,
        unit_name: share.unit_name,
        tenant_name: share.tenant_name ?? null,
        property_id: bill.property_id,
        property_name: prop?.name ?? null,
        created_at: now,
        updated_at: now,
      });
      affectedTenancies.add(share.tenancy_id);
      newShares.push({
        unit_id: share.unit_id,
        tenancy_id: share.tenancy_id,
        amount_paise: share.amount_paise,
        charge_id: chargeId,
      });
    }

    for (const tid of affectedTenancies) {
      mockLedgerStore.reallocateAllForTenancy(tid);
    }

    bill.type = nextType;
    bill.period_start = nextStart;
    bill.period_end = nextEnd;
    bill.amount_paise = nextAmount;
    bill.units_consumed = nextUnits;
    bill.bill_number = nextNumber ?? null;
    bill.bill_due_date = nextDueDate ?? null;
    bill.bill_document_id = nextDocId ?? null;
    bill.split_mode = nextSplitMode;
    bill.charge_tenant = nextChargeTenant;
    bill.shares = newShares;
    bill.owner_absorbed_paise = ownerAbsorbed;
    bill.warnings = warnings;
    bill.notes = nextNotes ?? null;
    bill.is_edited = true;
    bill.last_edited_at = now;
    bill.updated_at = now;

    mockBillStore.recordBillAudit(bill.id, 'update', before, {
      type: bill.type,
      period_start: bill.period_start,
      period_end: bill.period_end,
      amount_paise: bill.amount_paise,
      units_consumed: bill.units_consumed,
      bill_number: bill.bill_number,
      bill_due_date: bill.bill_due_date,
      split_mode: bill.split_mode,
      charge_tenant: bill.charge_tenant,
      owner_absorbed_paise: bill.owner_absorbed_paise,
    });

    return HttpResponse.json(mockBillStore.enrich(bill));
  }),

  http.post(`${BASE}/bills/:id/cancel`, async ({ params, request }) => {
    const id = String(params.id);
    const bill = mockBillStore.bills.find((b) => b.id === id);
    if (!bill) {
      return mockErrorJson(404, 'not_found', 'Bill not found.');
    }
    if (bill.cancelled_at) {
      return mockErrorJson(409, 'conflict', 'Bill is already cancelled.');
    }

    const body = ((await request.json().catch(() => null)) as BillCancelPayload | null) ?? null;
    const reason = body?.reason?.trim() || null;
    const now = new Date().toISOString();
    const before = { cancelled_at: null, cancel_reason: null };

    bill.cancelled_at = now;
    bill.cancel_reason = reason;
    bill.is_edited = true;
    bill.last_edited_at = now;
    bill.updated_at = now;

    const affectedTenancies = new Set<string>();
    for (const ch of mockLedgerStore.charges) {
      if (ch.bill_id === bill.id && !ch.cancelled_at) {
        ch.cancelled_at = now;
        ch.cancel_reason = reason ?? 'Utility bill cancelled';
        ch.is_edited = true;
        ch.last_edited_at = now;
        ch.updated_at = now;
        affectedTenancies.add(ch.tenancy_id);
      }
    }
    for (const tid of affectedTenancies) {
      mockLedgerStore.reallocateAllForTenancy(tid);
    }

    mockBillStore.recordBillAudit(bill.id, 'cancel', before, {
      cancelled_at: bill.cancelled_at,
      cancel_reason: bill.cancel_reason,
    });

    return HttpResponse.json(mockBillStore.enrich(bill));
  }),
];
