import { http, HttpResponse } from 'msw';
import { mockLedgerStore, resetLedgerMocks } from '@/features/ledger/mockStore';
import { mockErrorJson, paginateMockItems } from '@/features/properties/mocks';
import {
  getTenancyPropertyId,
  getTenancyPropertyName,
  getTenancyTenantName,
  getTenancyUnitName,
} from '@/features/tenancies/schemas';
import type { CancelPayload, ChargeCreatePayload, ChargeUpdatePayload } from './schemas';

export { resetLedgerMocks as resetChargesMocks };

const BASE = '*/api/v1';

export const chargesHandlers = [
  http.get(`${BASE}/charges`, ({ request }) => {
    const url = new URL(request.url);
    const tenancyId = url.searchParams.get('tenancy_id');
    const propertyId = url.searchParams.get('property_id');
    const chargeType = url.searchParams.get('type');
    const statusFilter = url.searchParams.get('status');
    const overdueParam = url.searchParams.get('overdue');
    const period = url.searchParams.get('period');
    const cursor = url.searchParams.get('cursor');
    const limitParam = url.searchParams.get('limit');

    const items = mockLedgerStore.charges
      .map((c) => mockLedgerStore.toChargeOut(c))
      .filter((c) => {
        if (tenancyId && c.tenancy_id !== tenancyId) return false;
        if (propertyId && c.property_id !== propertyId) return false;
        if (chargeType && c.type !== chargeType) return false;
        if (statusFilter && c.status !== statusFilter) return false;
        if (overdueParam === 'true' && !c.is_overdue) return false;
        if (overdueParam === 'false' && c.is_overdue) return false;
        if (period && !c.due_date.startsWith(period)) return false;
        return true;
      })
      .sort(
        (a, b) => b.due_date.localeCompare(a.due_date) || b.created_at.localeCompare(a.created_at)
      );

    return HttpResponse.json(paginateMockItems(items, cursor, limitParam));
  }),

  http.post(`${BASE}/charges`, async ({ request }) => {
    const body = (await request.json()) as ChargeCreatePayload;
    const tenancy = mockLedgerStore.getTenancy(body.tenancy_id);
    if (!tenancy) {
      return mockErrorJson(404, 'not_found', 'Tenancy not found.');
    }
    if (tenancy.archived_at) {
      return mockErrorJson(409, 'conflict', 'Cannot add charges to an archived tenancy.');
    }
    if (body.type !== 'late_fee' && body.type !== 'other') {
      return mockErrorJson(
        422,
        'validation_error',
        'Manual charges only support late_fee or other.'
      );
    }

    const now = new Date().toISOString();
    const created = {
      id: mockLedgerStore.nextId('chg'),
      owner_id: tenancy.owner_id,
      tenancy_id: tenancy.id,
      unit_id: tenancy.unit_id,
      tenant_id: tenancy.tenant_id,
      type: body.type,
      label: body.label.trim(),
      period_start: null,
      period_end: null,
      amount_paise: body.amount_paise,
      due_date: body.due_date,
      source: 'manual' as const,
      bill_id: null,
      notes: body.notes ?? null,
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

    mockLedgerStore.charges.unshift(created);
    mockLedgerStore.applyAvailableCreditFifo(tenancy.id);
    mockLedgerStore.recordAudit('charge', created.id, 'create', null, {
      type: created.type,
      label: created.label,
      amount_paise: created.amount_paise,
      due_date: created.due_date,
    });

    return HttpResponse.json(mockLedgerStore.toChargeOut(created), { status: 201 });
  }),

  http.get(`${BASE}/charges/:id`, ({ params }) => {
    const id = String(params.id);
    const charge = mockLedgerStore.charges.find((c) => c.id === id);
    if (!charge) {
      return mockErrorJson(404, 'not_found', 'Charge not found.');
    }
    return HttpResponse.json(mockLedgerStore.toChargeOut(charge));
  }),

  http.patch(`${BASE}/charges/:id`, async ({ params, request }) => {
    const id = String(params.id);
    const charge = mockLedgerStore.charges.find((c) => c.id === id);
    if (!charge) {
      return mockErrorJson(404, 'not_found', 'Charge not found.');
    }
    if (charge.cancelled_at) {
      return mockErrorJson(409, 'charge_cancelled', 'Charge is already cancelled.');
    }

    const body = (await request.json()) as ChargeUpdatePayload;
    const before = {
      label: charge.label,
      amount_paise: charge.amount_paise,
      due_date: charge.due_date,
      notes: charge.notes,
    };

    if (body.label !== undefined && body.label !== null) charge.label = body.label.trim();
    if (body.amount_paise !== undefined && body.amount_paise !== null) {
      charge.amount_paise = body.amount_paise;
    }
    if (body.due_date !== undefined && body.due_date !== null) charge.due_date = body.due_date;
    if (body.notes !== undefined) charge.notes = body.notes;

    const now = new Date().toISOString();
    charge.is_edited = true;
    charge.last_edited_at = now;
    charge.updated_at = now;

    mockLedgerStore.reallocateAllForTenancy(charge.tenancy_id);
    mockLedgerStore.recordAudit('charge', charge.id, 'update', before, {
      label: charge.label,
      amount_paise: charge.amount_paise,
      due_date: charge.due_date,
      notes: charge.notes,
    });

    return HttpResponse.json(mockLedgerStore.toChargeOut(charge));
  }),

  http.post(`${BASE}/charges/:id/cancel`, async ({ params, request }) => {
    const id = String(params.id);
    const charge = mockLedgerStore.charges.find((c) => c.id === id);
    if (!charge) {
      return mockErrorJson(404, 'not_found', 'Charge not found.');
    }
    if (charge.cancelled_at) {
      return mockErrorJson(409, 'charge_cancelled', 'Charge is already cancelled.');
    }
    const body = (await request.json()) as CancelPayload;
    if (!body.reason?.trim()) {
      return mockErrorJson(422, 'validation_error', 'Cancellation reason is required.');
    }

    const now = new Date().toISOString();
    const before = { cancelled_at: null, cancel_reason: null };
    charge.cancelled_at = now;
    charge.cancel_reason = body.reason.trim();
    charge.is_edited = true;
    charge.last_edited_at = now;
    charge.updated_at = now;

    mockLedgerStore.reallocateAllForTenancy(charge.tenancy_id);
    mockLedgerStore.recordAudit('charge', charge.id, 'cancel', before, {
      cancelled_at: charge.cancelled_at,
      cancel_reason: charge.cancel_reason,
    });

    return HttpResponse.json(mockLedgerStore.toChargeOut(charge));
  }),
];
