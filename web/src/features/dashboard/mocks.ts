import { http, HttpResponse } from 'msw';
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
import {
  getCurrentMonthIst,
  isValidMonthParam,
  type DashboardSummaryRead,
  type OverdueSort,
  type OverdueTenancyItem,
  type RecentPaymentItem,
  type UpcomingDueItem,
  type VacantUnitItem,
  type WhoOwesItem,
  type WhoOwesSort,
} from './schemas';

const BASE = '*/api/v1';

interface DashboardMockConfig {
  ownerAbsorbedPaise: number;
}

const mockDashboardConfig: DashboardMockConfig = {
  ownerAbsorbedPaise: 0,
};

export function resetDashboardMocks(): void {
  mockDashboardConfig.ownerAbsorbedPaise = 0;
}

export function setMockOwnerAbsorbedPaise(paise: number): void {
  mockDashboardConfig.ownerAbsorbedPaise = paise;
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y = 2026, m = 1, d = 1] = isoDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function diffDays(laterIso: string, earlierIso: string): number {
  const [y1 = 2026, m1 = 1, d1 = 1] = laterIso.split('-').map((n) => Number.parseInt(n, 10));
  const [y2 = 2026, m2 = 1, d2 = 1] = earlierIso.split('-').map((n) => Number.parseInt(n, 10));
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t1 - t2) / 86_400_000);
}

function monthBounds(month: string): { start: string; end: string } {
  const [yStr = '2026', mStr = '1'] = month.split('-');
  const y = Number.parseInt(yStr, 10);
  const m = Number.parseInt(mStr, 10);
  const start = `${yStr}-${mStr}-01`;
  const lastDay = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { start, end: lastDay };
}

function resolveScopedContext(propertyIdParam: string | null) {
  const activeProperties = mockPortfolioStore.properties.filter((p) => !p.archived_at);
  if (propertyIdParam) {
    const found = activeProperties.find((p) => p.id === propertyIdParam);
    if (!found) {
      return { error: mockErrorJson(404, 'not_found', 'Property not found.') };
    }
  }

  const activePropIds = new Set(
    activeProperties.filter((p) => !propertyIdParam || p.id === propertyIdParam).map((p) => p.id)
  );

  const scopedUnits = mockPortfolioStore.units.filter(
    (u) => !u.archived_at && activePropIds.has(u.property_id)
  );
  const scopedUnitIds = new Set(scopedUnits.map((u) => u.id));

  const scopedTenancies = mockTenancyStore.tenancies.filter((t) => {
    if (t.archived_at) return false;
    if (propertyIdParam) {
      return getTenancyPropertyId(t) === propertyIdParam || scopedUnitIds.has(t.unit_id);
    }
    return true;
  });

  const scopedTenancyIds = new Set(scopedTenancies.map((t) => t.id));

  return {
    activeProperties,
    scopedUnits,
    scopedTenancies,
    scopedTenancyIds,
  };
}

function paginateByCursor<T>(
  items: T[],
  getId: (item: T) => string,
  cursor: string | null,
  limitParam: string | null,
  defaultLimit = 20
): { items: T[]; next_cursor: string | null } {
  const limit = Math.min(
    100,
    Math.max(1, Number.parseInt(limitParam ?? String(defaultLimit), 10) || defaultLimit)
  );
  let startIndex = 0;
  if (cursor) {
    const idx = items.findIndex((item) => getId(item) === cursor);
    startIndex = idx >= 0 ? idx + 1 : 0;
  }
  const slice = items.slice(startIndex, startIndex + limit);
  const hasMore = startIndex + limit < items.length;
  const last = slice[slice.length - 1];
  return {
    items: slice,
    next_cursor: hasMore && last ? getId(last) : null,
  };
}

export const dashboardHandlers = [
  http.get(`${BASE}/dashboard/summary`, ({ request }) => {
    const url = new URL(request.url);
    const propertyId = url.searchParams.get('property_id');
    const monthParam = url.searchParams.get('month');

    if (monthParam !== null && !isValidMonthParam(monthParam)) {
      return mockErrorJson(422, 'validation_error', 'Month must be in YYYY-MM format.');
    }

    const ctx = resolveScopedContext(propertyId);
    if ('error' in ctx) return ctx.error;

    const month = monthParam ?? getCurrentMonthIst();
    const { start, end } = monthBounds(month);

    const scopedCharges = mockLedgerStore.charges
      .filter((c) => !c.cancelled_at && ctx.scopedTenancyIds.has(c.tenancy_id))
      .map((c) => mockLedgerStore.toChargeOut(c));

    const scopedPayments = mockLedgerStore.payments
      .filter(
        (p) => !p.cancelled_at && p.status === 'confirmed' && ctx.scopedTenancyIds.has(p.tenancy_id)
      )
      .map((p) => mockLedgerStore.toPaymentOut(p));

    const monthCharges = scopedCharges.filter((c) => c.due_date >= start && c.due_date <= end);
    const expectedPaise = monthCharges.reduce((s, c) => s + c.amount_paise, 0);
    const pendingPaise = Math.max(
      0,
      monthCharges.reduce((s, c) => s + c.outstanding_paise, 0)
    );

    const collectedPaise = scopedPayments
      .filter((p) => p.paid_on >= start && p.paid_on <= end)
      .reduce((s, p) => s + p.amount_paise, 0);

    const overduePaise = scopedCharges
      .filter((c) => c.is_overdue && c.outstanding_paise > 0)
      .reduce((s, c) => s + c.outstanding_paise, 0);

    let creditPaise = 0;
    let depositsHeldPaise = 0;

    for (const tenancy of ctx.scopedTenancies) {
      const bal = mockLedgerStore.computeBalance(tenancy.id);
      creditPaise += bal.credit;
      if (tenancy.status === 'active' && tenancy.deposit?.received_on) {
        depositsHeldPaise += tenancy.deposit.amount_paise;
      }
    }

    const activeUnitIds = new Set(
      mockTenancyStore.tenancies
        .filter((t) => !t.archived_at && t.status === 'active')
        .map((t) => t.unit_id)
    );

    let occupied = 0;
    let maintenance = 0;
    let vacant = 0;
    for (const u of ctx.scopedUnits) {
      if (activeUnitIds.has(u.id)) {
        occupied += 1;
      } else if (u.under_maintenance) {
        maintenance += 1;
      } else {
        vacant += 1;
      }
    }

    const summary: DashboardSummaryRead = {
      month,
      property_id: propertyId ?? null,
      expected_paise: expectedPaise,
      collected_paise: collectedPaise,
      pending_paise: pendingPaise,
      overdue_paise: overduePaise,
      credit_paise: creditPaise,
      occupancy: {
        total: occupied + vacant + maintenance,
        occupied,
        vacant,
        maintenance,
      },
      deposits_held_paise: depositsHeldPaise,
      owner_absorbed_paise: mockDashboardConfig.ownerAbsorbedPaise,
    };

    return HttpResponse.json(summary);
  }),

  http.get(`${BASE}/dashboard/overdue`, ({ request }) => {
    const url = new URL(request.url);
    const propertyId = url.searchParams.get('property_id');
    const sort = (url.searchParams.get('sort') as OverdueSort | null) ?? 'overdue_desc';
    const cursor = url.searchParams.get('cursor');
    const limitParam = url.searchParams.get('limit');

    const ctx = resolveScopedContext(propertyId);
    if ('error' in ctx) return ctx.error;

    const today = getTodayIstIso();
    const items: OverdueTenancyItem[] = [];

    for (const tenancy of ctx.scopedTenancies) {
      const allCharges = mockLedgerStore.charges
        .filter((c) => c.tenancy_id === tenancy.id && !c.cancelled_at)
        .map((c) => mockLedgerStore.toChargeOut(c));

      const overdueCharges = allCharges.filter((c) => c.is_overdue && c.outstanding_paise > 0);
      if (overdueCharges.length === 0) continue;

      const overduePaise = overdueCharges.reduce((s, c) => s + c.outstanding_paise, 0);
      const outstandingPaise = allCharges.reduce((s, c) => s + c.outstanding_paise, 0);
      const oldestDate = overdueCharges
        .map((c) => c.due_date)
        .sort((a, b) => a.localeCompare(b))[0]!;

      const payments = mockLedgerStore.payments
        .filter((p) => p.tenancy_id === tenancy.id && !p.cancelled_at && p.status === 'confirmed')
        .sort((a, b) => b.paid_on.localeCompare(a.paid_on));

      const unit = mockPortfolioStore.units.find((u) => u.id === tenancy.unit_id);
      const prop = mockPortfolioStore.properties.find(
        (p) => p.id === (getTenancyPropertyId(tenancy) ?? unit?.property_id)
      );
      const tenant = mockTenancyStore.tenants.find((t) => t.id === tenancy.tenant_id);

      items.push({
        tenancy_id: tenancy.id,
        tenancy_status: tenancy.status,
        unit_id: tenancy.unit_id,
        unit_name: unit?.name ?? getTenancyUnitName(tenancy),
        property_id: getTenancyPropertyId(tenancy) ?? unit?.property_id ?? '',
        property_name: getTenancyPropertyName(tenancy) ?? prop?.name ?? 'Property',
        tenant_id: tenancy.tenant_id,
        tenant_name: tenant?.full_name ?? getTenancyTenantName(tenancy),
        tenant_phone: tenant?.phone ?? getTenancyTenantPhone(tenancy) ?? '',
        overdue_paise: overduePaise,
        outstanding_paise: outstandingPaise,
        overdue_charges_count: overdueCharges.length,
        oldest_overdue_date: oldestDate,
        days_overdue: Math.max(1, diffDays(today, oldestDate)),
        last_payment_date: payments[0]?.paid_on ?? null,
      });
    }

    items.sort((a, b) => {
      if (sort === 'oldest_asc') {
        return (
          a.oldest_overdue_date.localeCompare(b.oldest_overdue_date) ||
          b.overdue_paise - a.overdue_paise ||
          a.tenancy_id.localeCompare(b.tenancy_id)
        );
      }
      return (
        b.overdue_paise - a.overdue_paise ||
        a.oldest_overdue_date.localeCompare(b.oldest_overdue_date) ||
        a.tenancy_id.localeCompare(b.tenancy_id)
      );
    });

    return HttpResponse.json(paginateByCursor(items, (i) => i.tenancy_id, cursor, limitParam));
  }),

  http.get(`${BASE}/dashboard/who-owes`, ({ request }) => {
    const url = new URL(request.url);
    const propertyId = url.searchParams.get('property_id');
    const sort = (url.searchParams.get('sort') as WhoOwesSort | null) ?? 'outstanding_desc';
    const cursor = url.searchParams.get('cursor');
    const limitParam = url.searchParams.get('limit');

    const ctx = resolveScopedContext(propertyId);
    if ('error' in ctx) return ctx.error;

    const today = getTodayIstIso();
    const items: WhoOwesItem[] = [];

    for (const tenancy of ctx.scopedTenancies) {
      const bal = mockLedgerStore.computeBalance(tenancy.id);
      if (bal.outstanding <= 0) continue;

      const allCharges = mockLedgerStore.charges
        .filter((c) => c.tenancy_id === tenancy.id && !c.cancelled_at)
        .map((c) => mockLedgerStore.toChargeOut(c));

      const unpaidCharges = allCharges.filter((c) => c.outstanding_paise > 0);
      const overdueCharges = unpaidCharges.filter((c) => c.is_overdue);

      const oldestUnpaid = unpaidCharges
        .map((c) => c.due_date)
        .sort((a, b) => a.localeCompare(b))[0]!;
      const oldestOverdue =
        overdueCharges.length > 0
          ? overdueCharges.map((c) => c.due_date).sort((a, b) => a.localeCompare(b))[0]!
          : null;

      const payments = mockLedgerStore.payments
        .filter((p) => p.tenancy_id === tenancy.id && !p.cancelled_at && p.status === 'confirmed')
        .sort((a, b) => b.paid_on.localeCompare(a.paid_on));

      const unit = mockPortfolioStore.units.find((u) => u.id === tenancy.unit_id);
      const prop = mockPortfolioStore.properties.find(
        (p) => p.id === (getTenancyPropertyId(tenancy) ?? unit?.property_id)
      );
      const tenant = mockTenancyStore.tenants.find((t) => t.id === tenancy.tenant_id);

      items.push({
        tenancy_id: tenancy.id,
        tenancy_status: tenancy.status,
        unit_id: tenancy.unit_id,
        unit_name: unit?.name ?? getTenancyUnitName(tenancy),
        property_id: getTenancyPropertyId(tenancy) ?? unit?.property_id ?? '',
        property_name: getTenancyPropertyName(tenancy) ?? prop?.name ?? 'Property',
        tenant_id: tenancy.tenant_id,
        tenant_name: tenant?.full_name ?? getTenancyTenantName(tenancy),
        tenant_phone: tenant?.phone ?? getTenancyTenantPhone(tenancy) ?? '',
        outstanding_paise: bal.outstanding,
        overdue_paise: bal.overdue_paise,
        credit_paise: bal.credit,
        oldest_unpaid_due_date: oldestUnpaid,
        oldest_overdue_date: oldestOverdue,
        days_overdue: oldestOverdue ? Math.max(1, diffDays(today, oldestOverdue)) : 0,
        last_payment_date: payments[0]?.paid_on ?? null,
      });
    }

    items.sort((a, b) => {
      switch (sort) {
        case 'outstanding_asc':
          return (
            a.outstanding_paise - b.outstanding_paise || a.tenancy_id.localeCompare(b.tenancy_id)
          );
        case 'overdue_desc':
          return (
            b.overdue_paise - a.overdue_paise ||
            b.days_overdue - a.days_overdue ||
            b.outstanding_paise - a.outstanding_paise
          );
        case 'due_date_asc':
          return (
            a.oldest_unpaid_due_date.localeCompare(b.oldest_unpaid_due_date) ||
            b.outstanding_paise - a.outstanding_paise
          );
        case 'tenant_asc':
          return (
            a.tenant_name.localeCompare(b.tenant_name, 'en') ||
            b.outstanding_paise - a.outstanding_paise
          );
        case 'outstanding_desc':
        default:
          return (
            b.outstanding_paise - a.outstanding_paise ||
            a.oldest_unpaid_due_date.localeCompare(b.oldest_unpaid_due_date)
          );
      }
    });

    return HttpResponse.json(paginateByCursor(items, (i) => i.tenancy_id, cursor, limitParam));
  }),

  http.get(`${BASE}/dashboard/recent-payments`, ({ request }) => {
    const url = new URL(request.url);
    const propertyId = url.searchParams.get('property_id');
    const limitParam = url.searchParams.get('limit');
    const limit = Math.min(50, Math.max(1, Number.parseInt(limitParam ?? '10', 10) || 10));

    const ctx = resolveScopedContext(propertyId);
    if ('error' in ctx) return ctx.error;

    const payments: RecentPaymentItem[] = mockLedgerStore.payments
      .filter(
        (p) => !p.cancelled_at && p.status === 'confirmed' && ctx.scopedTenancyIds.has(p.tenancy_id)
      )
      .sort(
        (a, b) =>
          b.paid_on.localeCompare(a.paid_on) ||
          b.created_at.localeCompare(a.created_at) ||
          b.id.localeCompare(a.id)
      )
      .slice(0, limit)
      .map((p) => {
        const out = mockLedgerStore.toPaymentOut(p);
        return {
          id: out.id,
          tenancy_id: out.tenancy_id,
          unit_id: ctx.scopedTenancies.find((t) => t.id === out.tenancy_id)?.unit_id ?? '',
          unit_name: out.unit_name ?? 'Flat',
          property_id: out.property_id ?? '',
          property_name: out.property_name ?? 'Property',
          tenant_id: out.tenant_id ?? '',
          tenant_name: out.tenant_name ?? 'Tenant',
          amount_paise: out.amount_paise,
          paid_on: out.paid_on,
          mode: out.mode,
          reference: out.reference ?? null,
          allocated_paise: out.allocated_paise,
          unallocated_paise: out.unallocated_paise,
          created_at: out.created_at,
        };
      });

    return HttpResponse.json({ items: payments });
  }),

  http.get(`${BASE}/dashboard/upcoming-dues`, ({ request }) => {
    const url = new URL(request.url);
    const propertyId = url.searchParams.get('property_id');
    const daysParam = url.searchParams.get('days');
    const days = Math.min(90, Math.max(1, Number.parseInt(daysParam ?? '7', 10) || 7));

    const ctx = resolveScopedContext(propertyId);
    if ('error' in ctx) return ctx.error;

    const today = getTodayIstIso();
    const horizon = addDaysIso(today, days);

    const items: UpcomingDueItem[] = mockLedgerStore.charges
      .filter((c) => !c.cancelled_at && ctx.scopedTenancyIds.has(c.tenancy_id))
      .map((c) => mockLedgerStore.toChargeOut(c))
      .filter((c) => c.outstanding_paise > 0 && c.due_date >= today && c.due_date <= horizon)
      .sort(
        (a, b) =>
          a.due_date.localeCompare(b.due_date) ||
          b.outstanding_paise - a.outstanding_paise ||
          a.id.localeCompare(b.id)
      )
      .map((c) => {
        const tenancy = ctx.scopedTenancies.find((t) => t.id === c.tenancy_id);
        const tenant = mockTenancyStore.tenants.find((t) => t.id === tenancy?.tenant_id);
        return {
          charge_id: c.id,
          tenancy_id: c.tenancy_id,
          unit_id: c.unit_id ?? tenancy?.unit_id ?? '',
          unit_name: c.unit_name ?? (tenancy ? getTenancyUnitName(tenancy) : 'Flat'),
          property_id: c.property_id ?? (tenancy ? getTenancyPropertyId(tenancy) : null) ?? '',
          property_name:
            c.property_name ?? (tenancy ? getTenancyPropertyName(tenancy) : null) ?? 'Property',
          tenant_id: c.tenant_id ?? tenancy?.tenant_id ?? '',
          tenant_name: c.tenant_name ?? (tenancy ? getTenancyTenantName(tenancy) : 'Tenant'),
          tenant_phone: (tenancy ? getTenancyTenantPhone(tenancy) : null) ?? tenant?.phone ?? '',
          type: c.type,
          label: c.label,
          amount_paise: c.amount_paise,
          allocated_paise: c.allocated_paise,
          outstanding_paise: c.outstanding_paise,
          due_date: c.due_date,
          days_until_due: Math.max(0, diffDays(c.due_date, today)),
        };
      });

    const totalOutstandingPaise = items.reduce((s, i) => s + i.outstanding_paise, 0);

    return HttpResponse.json({
      days,
      total_outstanding_paise: totalOutstandingPaise,
      items,
    });
  }),

  http.get(`${BASE}/dashboard/vacant-units`, ({ request }) => {
    const url = new URL(request.url);
    const propertyId = url.searchParams.get('property_id');

    const ctx = resolveScopedContext(propertyId);
    if ('error' in ctx) return ctx.error;

    const today = getTodayIstIso();
    const activeUnitIds = new Set(
      mockTenancyStore.tenancies
        .filter((t) => !t.archived_at && t.status === 'active')
        .map((t) => t.unit_id)
    );

    const items: VacantUnitItem[] = ctx.scopedUnits
      .filter((u) => !activeUnitIds.has(u.id) && !u.under_maintenance)
      .map((u) => {
        const endedTenancies = mockTenancyStore.tenancies
          .filter((t) => !t.archived_at && t.unit_id === u.id && t.status === 'ended' && t.end_date)
          .sort((a, b) => (b.end_date ?? '').localeCompare(a.end_date ?? ''));
        const vacantSince = endedTenancies[0]?.end_date ?? null;
        const prop = mockPortfolioStore.properties.find((p) => p.id === u.property_id);

        return {
          unit_id: u.id,
          unit_name: u.name,
          property_id: u.property_id,
          property_name: prop?.name ?? 'Property',
          floor: u.floor ?? null,
          bhk: u.bhk ?? null,
          area_sqft: u.area_sqft ?? null,
          listed_rent_paise: u.listed_rent_paise,
          vacant_since: vacantSince,
          days_vacant: vacantSince ? Math.max(0, diffDays(today, vacantSince)) : null,
        };
      })
      .sort(
        (a, b) =>
          a.property_name.localeCompare(b.property_name, 'en') ||
          a.unit_name.localeCompare(b.unit_name, 'en')
      );

    return HttpResponse.json({ items });
  }),
];
