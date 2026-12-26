import { http, HttpResponse } from 'msw';
import { mockErrorJson, paginateMockItems } from '@/features/properties/mocks';
import {
  getTenancyPropertyId,
  getTenancyPropertyName,
  getTenancyTenantName,
  getTenancyUnitName,
  getTodayIstIso,
} from '@/features/tenancies/schemas';
import { mockLedgerStore, resetLedgerMocks } from './mockStore';

export { mockLedgerStore, resetLedgerMocks };

const BASE = '*/api/v1';

export const ledgerHandlers = [
  http.get(`${BASE}/tenancies/:id/ledger`, ({ params }) => {
    const tenancyId = String(params.id);
    const tenancy = mockLedgerStore.getTenancy(tenancyId);
    if (!tenancy) {
      return mockErrorJson(404, 'not_found', 'Tenancy not found.');
    }
    return HttpResponse.json(mockLedgerStore.getLedger(tenancyId));
  }),

  http.get(`${BASE}/tenancies/:id/balance`, ({ params }) => {
    const tenancyId = String(params.id);
    const tenancy = mockLedgerStore.getTenancy(tenancyId);
    if (!tenancy) {
      return mockErrorJson(404, 'not_found', 'Tenancy not found.');
    }
    return HttpResponse.json(mockLedgerStore.computeBalance(tenancyId));
  }),

  http.post(`${BASE}/tenancies/:id/generate-rent`, ({ params }) => {
    const tenancyId = String(params.id);
    const tenancy = mockLedgerStore.getTenancy(tenancyId);
    if (!tenancy) {
      return mockErrorJson(404, 'not_found', 'Tenancy not found.');
    }
    const today = getTodayIstIso();
    const currentMonthPrefix = today.slice(0, 7);
    const alreadyHasThisMonth = mockLedgerStore.charges.some(
      (c) =>
        c.tenancy_id === tenancyId &&
        c.type === 'rent' &&
        !c.cancelled_at &&
        c.due_date.startsWith(currentMonthPrefix)
    );

    if (alreadyHasThisMonth || tenancy.status !== 'active') {
      return HttpResponse.json({
        tenancy_id: tenancyId,
        as_of: today,
        charges_created: 0,
        charges: [],
      });
    }

    const now = new Date().toISOString();
    const monthLabel = `${new Intl.DateTimeFormat('en-IN', {
      month: 'long',
      timeZone: 'Asia/Kolkata',
    }).format(new Date())} Rent`;

    const id = mockLedgerStore.nextId('chg');
    const charge = {
      id,
      owner_id: tenancy.owner_id,
      tenancy_id: tenancyId,
      unit_id: tenancy.unit_id,
      tenant_id: tenancy.tenant_id,
      type: 'rent' as const,
      label: monthLabel,
      period_start: today,
      period_end: today,
      amount_paise: tenancy.current_rent_paise,
      due_date: today,
      source: 'system' as const,
      bill_id: null,
      notes: null,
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
    };

    mockLedgerStore.charges.unshift(charge);
    mockLedgerStore.applyAvailableCreditFifo(tenancyId);
    mockLedgerStore.recordAudit('charge', id, 'create', null, {
      label: charge.label,
      amount_paise: charge.amount_paise,
      due_date: charge.due_date,
    });

    return HttpResponse.json({
      tenancy_id: tenancyId,
      as_of: today,
      charges_created: 1,
      charges: [mockLedgerStore.toChargeOut(charge)],
    });
  }),

  http.get(`${BASE}/audit-logs`, ({ request }) => {
    const url = new URL(request.url);
    const entityType = url.searchParams.get('entity_type');
    const entityId = url.searchParams.get('entity_id');
    const cursor = url.searchParams.get('cursor');
    const limitParam = url.searchParams.get('limit');

    const filtered = mockLedgerStore.auditLogs
      .filter((log) => {
        if (entityType && log.entity_type !== entityType) return false;
        if (entityId && log.entity_id !== entityId) return false;
        return true;
      })
      .sort((a, b) => b.at.localeCompare(a.at));

    return HttpResponse.json(paginateMockItems(filtered, cursor, limitParam));
  }),
];
