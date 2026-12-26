import { http, HttpResponse } from 'msw';
import { mockErrorJson, mockPortfolioStore, paginateMockItems } from '@/features/properties/mocks';
import {
  buildMockTenancyFromPayload,
  computeMockPreview,
  mockTenancyStore,
  resetTenanciesMocks,
} from '@/features/tenants/mocks';
import {
  getTodayIstIso,
  type EndTenancyPayload,
  type RentRevisionCreatePayload,
  type TenancyCreatePayload,
  type TenancyOut,
  type TenancyPreviewRequest,
  type TenancyUpdatePayload,
} from './schemas';

export { resetTenanciesMocks };

const BASE = '*/api/v1';

function resolveCurrentAndNextRevision(tenancy: TenancyOut, todayIso: string): void {
  const sorted = [...tenancy.rent_revisions].sort((a, b) =>
    a.effective_from.localeCompare(b.effective_from)
  );
  tenancy.rent_revisions = sorted;
  let current = sorted[0]?.amount_paise ?? tenancy.current_rent_paise;
  let nextRev: TenancyOut['next_revision'] = null;
  for (const rev of sorted) {
    if (rev.effective_from <= todayIso) {
      current = rev.amount_paise;
    } else if (!nextRev) {
      nextRev = rev;
    }
  }
  tenancy.current_rent_paise = current;
  tenancy.next_revision = nextRev;
}

export const tenanciesHandlers = [
  http.post(`${BASE}/tenancies/preview`, async ({ request }) => {
    const body = (await request.json()) as TenancyPreviewRequest;
    if (!body.start_date || body.billing_day < 1 || body.billing_day > 28 || body.rent_paise <= 0) {
      return mockErrorJson(422, 'validation_error', 'Invalid preview parameters.');
    }
    return HttpResponse.json(computeMockPreview(body));
  }),

  http.get(`${BASE}/tenancies`, ({ request }) => {
    const url = new URL(request.url);
    const status = url.searchParams.get('status');
    const unitId = url.searchParams.get('unit_id');
    const tenantId = url.searchParams.get('tenant_id');
    const cursor = url.searchParams.get('cursor');
    const limitParam = url.searchParams.get('limit');

    const filtered = mockTenancyStore.tenancies
      .filter((t) => {
        if (status && status !== 'all' && t.status !== status) return false;
        if (unitId && t.unit_id !== unitId) return false;
        if (tenantId && t.tenant_id !== tenantId) return false;
        return true;
      })
      .sort((a, b) => b.start_date.localeCompare(a.start_date));

    return HttpResponse.json(paginateMockItems(filtered, cursor, limitParam));
  }),

  http.post(`${BASE}/tenancies`, async ({ request }) => {
    const body = (await request.json()) as TenancyCreatePayload;
    const unit = mockPortfolioStore.units.find((u) => u.id === body.unit_id && !u.archived_at);
    if (!unit) {
      return mockErrorJson(404, 'not_found', 'Flat not found.');
    }
    if (unit.under_maintenance) {
      return mockErrorJson(
        409,
        'conflict',
        'Cannot create a tenancy on a flat that is under maintenance.'
      );
    }

    const tenant = mockTenancyStore.tenants.find((t) => t.id === body.tenant_id && !t.archived_at);
    if (!tenant) {
      return mockErrorJson(404, 'not_found', 'Tenant not found.');
    }

    const todayIso = getTodayIstIso();
    const intendedStatus = body.start_date > todayIso ? 'upcoming' : 'active';

    const existingActive = mockTenancyStore.tenancies.find(
      (t) => t.unit_id === unit.id && t.status === 'active'
    );
    if (existingActive && intendedStatus === 'active') {
      return mockErrorJson(
        409,
        'unit_has_active_tenancy',
        'This flat already has an active tenancy.'
      );
    }

    const overlaps = mockTenancyStore.tenancies.some((t) => {
      if (t.unit_id !== unit.id) return false;
      const tEnd = t.end_date ?? '9999-12-31';
      return body.start_date <= tEnd && body.start_date >= t.start_date;
    });
    if (overlaps) {
      return mockErrorJson(
        409,
        'tenancy_dates_overlap',
        'Tenancy dates overlap with an existing tenancy for this flat.'
      );
    }

    const prop = mockPortfolioStore.properties.find((p) => p.id === unit.property_id);
    const created = buildMockTenancyFromPayload(
      body,
      unit.name,
      unit.property_id,
      prop?.name ?? null,
      tenant.full_name,
      tenant.phone,
      todayIso
    );
    mockTenancyStore.tenancies.unshift(created);
    mockPortfolioStore.unitsWithHistory.add(unit.id);

    if (created.status === 'active') {
      unit.occupancy = 'occupied';
      unit.current_tenancy = {
        tenancy_id: created.id,
        tenant_name: tenant.full_name,
        agreed_rent_paise: created.current_rent_paise,
      };
      unit.updated_at = created.updated_at;
    }

    return HttpResponse.json(created, { status: 201 });
  }),

  http.get(`${BASE}/tenancies/:id`, ({ params }) => {
    const id = String(params.id);
    const tenancy = mockTenancyStore.tenancies.find((t) => t.id === id);
    if (!tenancy) {
      return mockErrorJson(404, 'not_found', 'Tenancy not found.');
    }
    return HttpResponse.json(tenancy);
  }),

  http.patch(`${BASE}/tenancies/:id`, async ({ params, request }) => {
    const id = String(params.id);
    const tenancy = mockTenancyStore.tenancies.find((t) => t.id === id);
    if (!tenancy) {
      return mockErrorJson(404, 'not_found', 'Tenancy not found.');
    }
    const body = (await request.json()) as TenancyUpdatePayload;
    if (body.grace_days !== undefined && body.grace_days !== null) {
      tenancy.grace_days = body.grace_days;
    }
    if (body.agreement_end_date !== undefined) {
      tenancy.agreement_end_date = body.agreement_end_date;
    }
    if (body.notes !== undefined) tenancy.notes = body.notes;
    if (body.billing_day !== undefined && body.billing_day !== null) {
      tenancy.billing_day = body.billing_day;
    }
    tenancy.is_edited = true;
    tenancy.last_edited_at = new Date().toISOString();
    tenancy.updated_at = tenancy.last_edited_at;
    return HttpResponse.json(tenancy);
  }),

  http.post(`${BASE}/tenancies/:id/rent-revisions`, async ({ params, request }) => {
    const id = String(params.id);
    const tenancy = mockTenancyStore.tenancies.find((t) => t.id === id);
    if (!tenancy) {
      return mockErrorJson(404, 'not_found', 'Tenancy not found.');
    }
    const body = (await request.json()) as RentRevisionCreatePayload;
    if (body.effective_from < tenancy.start_date) {
      return mockErrorJson(
        422,
        'rent_revision_invalid',
        'Effective date cannot be earlier than the tenancy start date.'
      );
    }
    const todayIso = getTodayIstIso();
    if (body.effective_from <= todayIso && !body.force) {
      return mockErrorJson(
        409,
        'rent_revision_invalid',
        'Effective date is on or before already-generated periods. Confirm force=true to apply.'
      );
    }
    const now = new Date().toISOString();
    tenancy.rent_revisions.push({
      effective_from: body.effective_from,
      amount_paise: body.amount_paise,
      reason: body.reason ?? null,
      created_at: now,
    });
    resolveCurrentAndNextRevision(tenancy, todayIso);
    tenancy.is_edited = true;
    tenancy.last_edited_at = now;
    tenancy.updated_at = now;

    const unit = mockPortfolioStore.units.find((u) => u.id === tenancy.unit_id);
    if (unit && unit.current_tenancy?.tenancy_id === tenancy.id) {
      unit.current_tenancy.agreed_rent_paise = tenancy.current_rent_paise;
    }

    return HttpResponse.json(tenancy, { status: 201 });
  }),

  http.delete(`${BASE}/tenancies/:id/rent-revisions/:index`, ({ params }) => {
    const id = String(params.id);
    const idx = Number.parseInt(String(params.index), 10);
    const tenancy = mockTenancyStore.tenancies.find((t) => t.id === id);
    if (!tenancy) {
      return mockErrorJson(404, 'not_found', 'Tenancy not found.');
    }
    if (Number.isNaN(idx) || idx <= 0 || idx >= tenancy.rent_revisions.length) {
      return mockErrorJson(
        422,
        'rent_revision_invalid',
        'Only future-dated additional rent revisions can be removed.'
      );
    }
    const target = tenancy.rent_revisions[idx]!;
    const todayIso = getTodayIstIso();
    if (target.effective_from <= todayIso) {
      return mockErrorJson(
        409,
        'rent_revision_invalid',
        'Cannot remove a revision that is already effective.'
      );
    }
    tenancy.rent_revisions.splice(idx, 1);
    resolveCurrentAndNextRevision(tenancy, todayIso);
    const now = new Date().toISOString();
    tenancy.is_edited = true;
    tenancy.last_edited_at = now;
    tenancy.updated_at = now;
    return HttpResponse.json(tenancy);
  }),

  http.post(`${BASE}/tenancies/:id/end`, async ({ params, request }) => {
    const id = String(params.id);
    const tenancy = mockTenancyStore.tenancies.find((t) => t.id === id);
    if (!tenancy) {
      return mockErrorJson(404, 'not_found', 'Tenancy not found.');
    }
    if (tenancy.status === 'ended') {
      return mockErrorJson(409, 'conflict', 'This tenancy has already ended.');
    }
    const body = (await request.json()) as EndTenancyPayload;
    if (body.end_date < tenancy.start_date) {
      return mockErrorJson(
        422,
        'validation_error',
        'Move-out date cannot be earlier than the tenancy start date.'
      );
    }
    const now = new Date().toISOString();
    tenancy.end_date = body.end_date;
    tenancy.status = 'ended';
    tenancy.is_edited = true;
    tenancy.last_edited_at = now;
    tenancy.updated_at = now;

    const unit = mockPortfolioStore.units.find((u) => u.id === tenancy.unit_id);
    if (unit && unit.current_tenancy?.tenancy_id === tenancy.id) {
      unit.current_tenancy = null;
      unit.occupancy = unit.under_maintenance ? 'maintenance' : 'vacant';
      unit.updated_at = now;
    }

    return HttpResponse.json(tenancy);
  }),

  http.get(`${BASE}/units/:id/tenancies`, ({ params, request }) => {
    const unitId = String(params.id);
    const unit = mockPortfolioStore.units.find((u) => u.id === unitId);
    if (!unit) {
      return mockErrorJson(404, 'not_found', 'Flat not found.');
    }
    const url = new URL(request.url);
    const list = mockTenancyStore.tenancies
      .filter((t) => t.unit_id === unitId)
      .sort((a, b) => b.start_date.localeCompare(a.start_date));
    return HttpResponse.json(
      paginateMockItems(
        list,
        url.searchParams.get('cursor'),
        url.searchParams.get('limit') ?? '100'
      )
    );
  }),
];
