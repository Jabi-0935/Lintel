import { http, HttpResponse } from 'msw';
import {
  mockErrorJson,
  mockPortfolioStore,
  paginateMockItems,
  resetPropertiesMocks,
} from '@/features/properties/mocks';
import type {
  TenancyCreatePayload,
  TenancyOut,
  TenancyPreviewPeriod,
  TenancyPreviewRequest,
  TenancyPreviewResponse,
} from '@/features/tenancies/schemas';
import type { TenantCreatePayload, TenantOut, TenantUpdatePayload } from './schemas';

const BASE = '*/api/v1';
const OWNER_ID = '507f1f77bcf86cd799439011';

export function maskIdNumberServer(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const clean = raw.replace(/\s+/g, '');
  if (clean.length <= 4) return `••••${clean}`;
  return `••••${clean.slice(-4)}`;
}

const INITIAL_TENANTS: TenantOut[] = [
  {
    id: 'tenant_aarav',
    owner_id: OWNER_ID,
    full_name: 'Aarav Mehta',
    phone: '+91 98765 43210',
    alt_phone: '+91 98765 00001',
    email: 'aarav.m@example.com',
    permanent_address: '14 Residency Road, Pune, Maharashtra',
    occupation: 'Software Engineer',
    emergency_contact: {
      name: 'Meera Mehta',
      phone: '+91 98450 99110',
      relation: 'Mother',
    },
    id_proof_type: 'aadhaar',
    id_number: '7812 9904 4821',
    notes: 'Prefers WhatsApp receipts.',
    user_id: null,
    archived_at: null,
    created_at: '2025-10-01T09:00:00Z',
    updated_at: '2026-03-01T09:00:00Z',
  },
  {
    id: 'tenant_priya',
    owner_id: OWNER_ID,
    full_name: 'Priya Nair',
    phone: '+91 98111 22334',
    alt_phone: null,
    email: 'priya.nair@example.com',
    permanent_address: '22 MG Road, Kochi, Kerala',
    occupation: 'Product Designer',
    emergency_contact: {
      name: 'Suresh Nair',
      phone: '+91 98470 55443',
      relation: 'Father',
    },
    id_proof_type: 'pan',
    id_number: 'ABCDE1234F',
    notes: null,
    user_id: null,
    archived_at: null,
    created_at: '2025-05-28T09:00:00Z',
    updated_at: '2026-02-15T09:00:00Z',
  },
  {
    id: 'tenant_rohan',
    owner_id: OWNER_ID,
    full_name: 'Rohan Kulkarni',
    phone: '+91 99000 11223',
    alt_phone: null,
    email: 'rohan.k@example.com',
    permanent_address: '8 Law College Road, Pune, Maharashtra',
    occupation: 'Architect',
    emergency_contact: {
      name: 'Ananya Kulkarni',
      phone: '+91 98450 11223',
      relation: 'Spouse',
    },
    id_proof_type: 'aadhaar',
    id_number: '9104 3318 2209',
    notes: 'Covered car parking included.',
    user_id: null,
    archived_at: null,
    created_at: '2025-04-02T09:00:00Z',
    updated_at: '2026-02-18T09:00:00Z',
  },
  {
    id: 'tenant_sneha',
    owner_id: OWNER_ID,
    full_name: 'Sneha Deshmukh',
    phone: '+91 97400 55190',
    alt_phone: null,
    email: 'sneha.d@example.com',
    permanent_address: '5 Shivajinagar, Nagpur, Maharashtra',
    occupation: 'Chartered Accountant',
    emergency_contact: null,
    id_proof_type: 'driving_license',
    id_number: 'KA01 20210014412',
    notes: 'Former Flat 2A tenant, moved out cleanly.',
    user_id: null,
    archived_at: null,
    created_at: '2023-04-28T09:00:00Z',
    updated_at: '2025-10-02T09:00:00Z',
  },
  {
    id: 'tenant_karthik',
    owner_id: OWNER_ID,
    full_name: 'Karthik Iyer',
    phone: '+91 96200 44112',
    alt_phone: null,
    email: null,
    permanent_address: '19 Adyar, Chennai, Tamil Nadu',
    occupation: 'Consultant',
    emergency_contact: null,
    id_proof_type: 'passport',
    id_number: 'Z4829103',
    notes: null,
    user_id: null,
    archived_at: null,
    created_at: '2022-01-01T09:00:00Z',
    updated_at: '2023-04-16T09:00:00Z',
  },
  {
    id: 'tenant_meera',
    owner_id: OWNER_ID,
    full_name: 'Meera Joshi',
    phone: '+91 95350 77889',
    alt_phone: null,
    email: 'meera.joshi@example.com',
    permanent_address: null,
    occupation: 'Data Analyst',
    emergency_contact: null,
    id_proof_type: 'pan',
    id_number: 'FGHIJ5678K',
    notes: 'Prospective tenant; no tenancy created yet.',
    user_id: null,
    archived_at: null,
    created_at: '2026-03-01T09:00:00Z',
    updated_at: '2026-03-01T09:00:00Z',
  },
];

const INITIAL_TENANCIES: TenancyOut[] = [
  {
    id: 'ten_1a_active',
    owner_id: OWNER_ID,
    unit_id: 'unit_sunrise_1a',
    tenant_id: 'tenant_aarav',
    property_id: 'prop_sunrise_01',
    property_name: 'Sunrise Apartments',
    unit_name: 'Flat 1A',
    tenant_name: 'Aarav Mehta',
    tenant_phone: '+91 98765 43210',
    unit_summary: {
      id: 'unit_sunrise_1a',
      property_id: 'prop_sunrise_01',
      property_name: 'Sunrise Apartments',
      name: 'Flat 1A',
    },
    tenant_summary: {
      id: 'tenant_aarav',
      full_name: 'Aarav Mehta',
      phone: '+91 98765 43210',
    },
    status: 'active',
    start_date: '2025-10-03',
    end_date: null,
    agreement_end_date: '2027-10-02',
    billing_day: 3,
    grace_days: 5,
    first_period_mode: 'full',
    rent_revisions: [
      {
        effective_from: '2025-10-03',
        amount_paise: 1800000,
        reason: 'Initial agreed rent',
        created_at: '2025-10-03T09:00:00Z',
      },
      {
        effective_from: '2027-04-03',
        amount_paise: 1900000,
        reason: 'Annual 5.5% renewal hike',
        created_at: '2026-02-01T09:00:00Z',
      },
    ],
    current_rent_paise: 1800000,
    next_revision: {
      effective_from: '2027-04-03',
      amount_paise: 1900000,
      reason: 'Annual 5.5% renewal hike',
      created_at: '2026-02-01T09:00:00Z',
    },
    deposit: {
      amount_paise: 5400000,
      received_on: null,
      mode: null,
      notes: '3 months security deposit',
    },
    notes: '11-month renewable agreement.',
    is_edited: false,
    last_edited_at: null,
    archived_at: null,
    created_at: '2025-10-03T09:00:00Z',
    updated_at: '2026-02-01T09:00:00Z',
  },
  {
    id: 'ten_1b_active',
    owner_id: OWNER_ID,
    unit_id: 'unit_sunrise_1b',
    tenant_id: 'tenant_priya',
    property_id: 'prop_sunrise_01',
    property_name: 'Sunrise Apartments',
    unit_name: 'Flat 1B',
    tenant_name: 'Priya Nair',
    tenant_phone: '+91 98111 22334',
    unit_summary: {
      id: 'unit_sunrise_1b',
      property_id: 'prop_sunrise_01',
      property_name: 'Sunrise Apartments',
      name: 'Flat 1B',
    },
    tenant_summary: {
      id: 'tenant_priya',
      full_name: 'Priya Nair',
      phone: '+91 98111 22334',
    },
    status: 'active',
    start_date: '2025-06-01',
    end_date: null,
    agreement_end_date: '2026-05-31',
    billing_day: 1,
    grace_days: 3,
    first_period_mode: 'full',
    rent_revisions: [
      {
        effective_from: '2025-06-01',
        amount_paise: 1850000,
        reason: 'Initial agreed rent',
        created_at: '2025-06-01T09:00:00Z',
      },
    ],
    current_rent_paise: 1850000,
    next_revision: null,
    deposit: {
      amount_paise: 5550000,
      received_on: '2025-06-01',
      mode: 'bank_transfer',
      notes: null,
    },
    notes: null,
    is_edited: false,
    last_edited_at: null,
    archived_at: null,
    created_at: '2025-06-01T09:00:00Z',
    updated_at: '2025-06-01T09:00:00Z',
  },
  {
    id: 'ten_kav_gf',
    owner_id: OWNER_ID,
    unit_id: 'unit_kaveri_gf',
    tenant_id: 'tenant_rohan',
    property_id: 'prop_kaveri_02',
    property_name: 'Kaveri Villa',
    unit_name: 'Ground Floor',
    tenant_name: 'Rohan Kulkarni',
    tenant_phone: '+91 99000 11223',
    unit_summary: {
      id: 'unit_kaveri_gf',
      property_id: 'prop_kaveri_02',
      property_name: 'Kaveri Villa',
      name: 'Ground Floor',
    },
    tenant_summary: {
      id: 'tenant_rohan',
      full_name: 'Rohan Kulkarni',
      phone: '+91 99000 11223',
    },
    status: 'active',
    start_date: '2025-04-05',
    end_date: null,
    agreement_end_date: '2026-04-04',
    billing_day: 5,
    grace_days: 5,
    first_period_mode: 'full',
    rent_revisions: [
      {
        effective_from: '2025-04-05',
        amount_paise: 3200000,
        reason: 'Initial agreed rent',
        created_at: '2025-04-05T09:00:00Z',
      },
    ],
    current_rent_paise: 3200000,
    next_revision: null,
    deposit: {
      amount_paise: 10000000,
      received_on: '2025-04-05',
      mode: 'upi',
      notes: null,
    },
    notes: null,
    is_edited: false,
    last_edited_at: null,
    archived_at: null,
    created_at: '2025-04-05T09:00:00Z',
    updated_at: '2025-04-05T09:00:00Z',
  },
  {
    id: 'ten_2a_past',
    owner_id: OWNER_ID,
    unit_id: 'unit_sunrise_2a',
    tenant_id: 'tenant_sneha',
    property_id: 'prop_sunrise_01',
    property_name: 'Sunrise Apartments',
    unit_name: 'Flat 2A',
    tenant_name: 'Sneha Deshmukh',
    tenant_phone: '+91 97400 55190',
    unit_summary: {
      id: 'unit_sunrise_2a',
      property_id: 'prop_sunrise_01',
      property_name: 'Sunrise Apartments',
      name: 'Flat 2A',
    },
    tenant_summary: {
      id: 'tenant_sneha',
      full_name: 'Sneha Deshmukh',
      phone: '+91 97400 55190',
    },
    status: 'ended',
    start_date: '2023-05-01',
    end_date: '2025-09-30',
    agreement_end_date: '2025-09-30',
    billing_day: 1,
    grace_days: 5,
    first_period_mode: 'full',
    rent_revisions: [
      {
        effective_from: '2023-05-01',
        amount_paise: 1650000,
        reason: 'Initial agreed rent',
        created_at: '2023-05-01T09:00:00Z',
      },
    ],
    current_rent_paise: 1650000,
    next_revision: null,
    deposit: {
      amount_paise: 5000000,
      received_on: '2023-05-01',
      mode: 'bank_transfer',
      notes: 'Refunded on move-out',
    },
    notes: null,
    is_edited: false,
    last_edited_at: null,
    archived_at: null,
    created_at: '2023-05-01T09:00:00Z',
    updated_at: '2025-10-01T09:00:00Z',
  },
  {
    id: 'ten_1a_past',
    owner_id: OWNER_ID,
    unit_id: 'unit_sunrise_1a',
    tenant_id: 'tenant_karthik',
    property_id: 'prop_sunrise_01',
    property_name: 'Sunrise Apartments',
    unit_name: 'Flat 1A',
    tenant_name: 'Karthik Iyer',
    tenant_phone: '+91 96200 44112',
    unit_summary: {
      id: 'unit_sunrise_1a',
      property_id: 'prop_sunrise_01',
      property_name: 'Sunrise Apartments',
      name: 'Flat 1A',
    },
    tenant_summary: {
      id: 'tenant_karthik',
      full_name: 'Karthik Iyer',
      phone: '+91 96200 44112',
    },
    status: 'ended',
    start_date: '2022-01-01',
    end_date: '2023-04-15',
    agreement_end_date: '2023-04-30',
    billing_day: 1,
    grace_days: 0,
    first_period_mode: 'full',
    rent_revisions: [
      {
        effective_from: '2022-01-01',
        amount_paise: 1500000,
        reason: 'Initial agreed rent',
        created_at: '2022-01-01T09:00:00Z',
      },
    ],
    current_rent_paise: 1500000,
    next_revision: null,
    deposit: null,
    notes: null,
    is_edited: false,
    last_edited_at: null,
    archived_at: null,
    created_at: '2022-01-01T09:00:00Z',
    updated_at: '2023-04-15T09:00:00Z',
  },
];

export interface MockTenancyStore {
  tenants: TenantOut[];
  tenancies: TenancyOut[];
  seq: number;
}

function cloneTenants(): TenantOut[] {
  return INITIAL_TENANTS.map((t) => ({
    ...t,
    emergency_contact: t.emergency_contact ? { ...t.emergency_contact } : null,
  }));
}

function cloneTenancies(): TenancyOut[] {
  return INITIAL_TENANCIES.map((ten) => ({
    ...ten,
    rent_revisions: ten.rent_revisions.map((r) => ({ ...r })),
    next_revision: ten.next_revision ? { ...ten.next_revision } : null,
    deposit: ten.deposit ? { ...ten.deposit } : null,
  }));
}

export const mockTenancyStore: MockTenancyStore = {
  tenants: cloneTenants(),
  tenancies: cloneTenancies(),
  seq: 500,
};

export function resetTenantsMocks(): void {
  mockTenancyStore.tenants = cloneTenants();
  mockTenancyStore.tenancies = cloneTenancies();
  mockTenancyStore.seq = 500;
}

export function resetTenanciesMocks(): void {
  resetPropertiesMocks();
  resetTenantsMocks();
}

export function clearTenantsMocksForEmptyTest(): void {
  mockTenancyStore.tenants = [];
  mockTenancyStore.tenancies = [];
}

function toMaskedTenant(tenant: TenantOut): TenantOut {
  return {
    ...tenant,
    id_number: maskIdNumberServer(tenant.id_number),
  };
}

export const tenantsHandlers = [
  http.get(`${BASE}/tenants`, ({ request }) => {
    const url = new URL(request.url);
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const includeArchived = url.searchParams.get('include_archived') === 'true';
    const cursor = url.searchParams.get('cursor');
    const limitParam = url.searchParams.get('limit');

    const filtered = mockTenancyStore.tenants
      .filter((t) => (includeArchived ? true : !t.archived_at))
      .filter((t) => {
        if (!q) return true;
        return t.full_name.toLowerCase().includes(q) || t.phone.toLowerCase().includes(q);
      })
      .sort((a, b) => a.full_name.localeCompare(b.full_name, 'en'))
      .map(toMaskedTenant);

    return HttpResponse.json(paginateMockItems(filtered, cursor, limitParam));
  }),

  http.post(`${BASE}/tenants`, async ({ request }) => {
    const body = (await request.json()) as TenantCreatePayload;
    mockTenancyStore.seq += 1;
    const now = new Date().toISOString();
    const created: TenantOut = {
      id: `tenant_mock_${mockTenancyStore.seq}`,
      owner_id: OWNER_ID,
      full_name: body.full_name.trim(),
      phone: body.phone.trim(),
      alt_phone: body.alt_phone ?? null,
      email: body.email ?? null,
      permanent_address: body.permanent_address ?? null,
      occupation: body.occupation ?? null,
      emergency_contact: body.emergency_contact ?? null,
      id_proof_type: body.id_proof_type ?? null,
      id_number: body.id_number ?? null,
      notes: body.notes ?? null,
      user_id: null,
      archived_at: null,
      created_at: now,
      updated_at: now,
    };
    mockTenancyStore.tenants.unshift(created);
    return HttpResponse.json(created, { status: 201 });
  }),

  http.get(`${BASE}/tenants/:id`, ({ params }) => {
    const id = String(params.id);
    const tenant = mockTenancyStore.tenants.find((t) => t.id === id);
    if (!tenant) {
      return mockErrorJson(404, 'not_found', 'Tenant not found.');
    }
    return HttpResponse.json(tenant);
  }),

  http.patch(`${BASE}/tenants/:id`, async ({ params, request }) => {
    const id = String(params.id);
    const tenant = mockTenancyStore.tenants.find((t) => t.id === id);
    if (!tenant) {
      return mockErrorJson(404, 'not_found', 'Tenant not found.');
    }
    const body = (await request.json()) as TenantUpdatePayload;
    if (body.full_name !== undefined) tenant.full_name = body.full_name.trim();
    if (body.phone !== undefined) tenant.phone = body.phone.trim();
    if (body.alt_phone !== undefined) tenant.alt_phone = body.alt_phone;
    if (body.email !== undefined) tenant.email = body.email;
    if (body.permanent_address !== undefined) tenant.permanent_address = body.permanent_address;
    if (body.occupation !== undefined) tenant.occupation = body.occupation;
    if (body.emergency_contact !== undefined) tenant.emergency_contact = body.emergency_contact;
    if (body.id_proof_type !== undefined) tenant.id_proof_type = body.id_proof_type;
    if (body.id_number !== undefined) tenant.id_number = body.id_number;
    if (body.notes !== undefined) tenant.notes = body.notes;
    tenant.updated_at = new Date().toISOString();

    for (const ten of mockTenancyStore.tenancies) {
      if (ten.tenant_id === id) {
        ten.tenant_name = tenant.full_name;
        ten.tenant_phone = tenant.phone;
        if (ten.tenant_summary) {
          ten.tenant_summary.full_name = tenant.full_name;
          ten.tenant_summary.phone = tenant.phone;
        }
      }
    }
    for (const unit of mockPortfolioStore.units) {
      if (unit.current_tenancy?.tenant_id === id) {
        unit.current_tenancy.tenant_name = tenant.full_name;
        unit.current_tenancy.tenant_phone = tenant.phone;
      }
    }

    return HttpResponse.json(tenant);
  }),

  http.post(`${BASE}/tenants/:id/archive`, ({ params }) => {
    const id = String(params.id);
    const tenant = mockTenancyStore.tenants.find((t) => t.id === id);
    if (!tenant) {
      return mockErrorJson(404, 'not_found', 'Tenant not found.');
    }
    const now = new Date().toISOString();
    tenant.archived_at = now;
    tenant.updated_at = now;
    return HttpResponse.json(tenant);
  }),

  http.post(`${BASE}/tenants/:id/unarchive`, ({ params }) => {
    const id = String(params.id);
    const tenant = mockTenancyStore.tenants.find((t) => t.id === id);
    if (!tenant) {
      return mockErrorJson(404, 'not_found', 'Tenant not found.');
    }
    tenant.archived_at = null;
    tenant.updated_at = new Date().toISOString();
    return HttpResponse.json(tenant);
  }),

  http.delete(`${BASE}/tenants/:id`, ({ params }) => {
    const id = String(params.id);
    const idx = mockTenancyStore.tenants.findIndex((t) => t.id === id);
    if (idx < 0) {
      return mockErrorJson(404, 'not_found', 'Tenant not found.');
    }
    const hasHistory = mockTenancyStore.tenancies.some((ten) => ten.tenant_id === id);
    if (hasHistory) {
      return mockErrorJson(
        409,
        'entity_in_use',
        'Tenant has tenancy history and cannot be deleted; archive instead.'
      );
    }
    mockTenancyStore.tenants.splice(idx, 1);
    return HttpResponse.json({ ok: true });
  }),

  http.get(`${BASE}/tenants/:id/tenancies`, ({ params }) => {
    const id = String(params.id);
    const tenant = mockTenancyStore.tenants.find((t) => t.id === id);
    if (!tenant) {
      return mockErrorJson(404, 'not_found', 'Tenant not found.');
    }
    const list = mockTenancyStore.tenancies
      .filter((ten) => ten.tenant_id === id)
      .sort((a, b) => b.start_date.localeCompare(a.start_date));
    return HttpResponse.json(list);
  }),
];

export function computeMockPreview(req: TenancyPreviewRequest): TenancyPreviewResponse {
  const [yStr = '2026', mStr = '1', dStr = '1'] = req.start_date.split('-');
  const year = Number.parseInt(yStr, 10);
  const month = Number.parseInt(mStr, 10);
  const day = Number.parseInt(dStr, 10);
  const bday = Math.min(28, Math.max(1, req.billing_day));

  const parseUtc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));
  const fmt = (dt: Date) => dt.toISOString().slice(0, 10);
  const addDays = (dt: Date, n: number) => {
    const copy = new Date(dt.getTime());
    copy.setUTCDate(copy.getUTCDate() + n);
    return copy;
  };
  const addMonth = (y: number, m: number): [number, number] => (m === 12 ? [y + 1, 1] : [y, m + 1]);
  const subMonth = (y: number, m: number): [number, number] => (m === 1 ? [y - 1, 12] : [y, m - 1]);

  const startDt = parseUtc(year, month, day);
  let periodStartDt: Date;
  if (day >= bday) {
    periodStartDt = parseUtc(year, month, bday);
  } else {
    const [py, pm] = subMonth(year, month);
    periodStartDt = parseUtc(py, pm, bday);
  }

  const fullPeriodFrom = (s: Date): TenancyPreviewPeriod => {
    const [ny, nm] = addMonth(s.getUTCFullYear(), s.getUTCMonth() + 1);
    const nextBilling = parseUtc(ny, nm, s.getUTCDate());
    const end = addDays(nextBilling, -1);
    const days = Math.round((end.getTime() - s.getTime()) / 86_400_000) + 1;
    return { start: fmt(s), end: fmt(end), days, is_stub: false };
  };

  const containing = fullPeriodFrom(periodStartDt);
  const isStub = day !== bday;
  const firstDays = isStub
    ? Math.round(
        (parseUtc(
          Number(containing.end.slice(0, 4)),
          Number(containing.end.slice(5, 7)),
          Number(containing.end.slice(8, 10))
        ).getTime() -
          startDt.getTime()) /
          86_400_000
      ) + 1
    : containing.days;

  const firstPeriod: TenancyPreviewPeriod = {
    start: req.start_date,
    end: containing.end,
    days: firstDays,
    is_stub: isStub,
  };

  const halfUp = (num: number, den: number) => Math.floor((num + Math.floor(den / 2)) / den);
  const firstChargePaise =
    !isStub || req.first_period_mode === 'full'
      ? req.rent_paise
      : halfUp(req.rent_paise * firstDays, containing.days);

  const nextPeriods: TenancyPreviewPeriod[] = [];
  let cursorEnd = parseUtc(
    Number(firstPeriod.end.slice(0, 4)),
    Number(firstPeriod.end.slice(5, 7)),
    Number(firstPeriod.end.slice(8, 10))
  );
  for (let i = 0; i < 3; i += 1) {
    const nextStart = addDays(cursorEnd, 1);
    const p = fullPeriodFrom(nextStart);
    nextPeriods.push(p);
    cursorEnd = parseUtc(
      Number(p.end.slice(0, 4)),
      Number(p.end.slice(5, 7)),
      Number(p.end.slice(8, 10))
    );
  }

  return {
    first_period: firstPeriod,
    first_charge_paise: firstChargePaise,
    next_periods: nextPeriods,
  };
}

export function buildMockTenancyFromPayload(
  body: TenancyCreatePayload,
  unitName: string,
  propertyId: string,
  propertyName: string | null,
  tenantName: string,
  tenantPhone: string,
  todayIso: string
): TenancyOut {
  mockTenancyStore.seq += 1;
  const now = new Date().toISOString();
  const status = body.start_date > todayIso ? 'upcoming' : 'active';
  return {
    id: `ten_mock_${mockTenancyStore.seq}`,
    owner_id: OWNER_ID,
    unit_id: body.unit_id,
    tenant_id: body.tenant_id,
    property_id: propertyId,
    property_name: propertyName,
    unit_name: unitName,
    tenant_name: tenantName,
    tenant_phone: tenantPhone,
    unit_summary: {
      id: body.unit_id,
      property_id: propertyId,
      property_name: propertyName ?? 'Property',
      name: unitName,
    },
    tenant_summary: {
      id: body.tenant_id,
      full_name: tenantName,
      phone: tenantPhone,
    },
    status,
    start_date: body.start_date,
    end_date: null,
    agreement_end_date: body.agreement_end_date ?? null,
    billing_day: body.billing_day,
    grace_days: body.grace_days ?? 0,
    first_period_mode: body.first_period_mode ?? 'full',
    rent_revisions: [
      {
        effective_from: body.start_date,
        amount_paise: body.agreed_rent_paise,
        reason: 'Initial agreed rent',
        created_at: now,
      },
    ],
    current_rent_paise: body.agreed_rent_paise,
    next_revision: null,
    deposit:
      body.deposit_amount_paise !== undefined && body.deposit_amount_paise !== null
        ? {
            amount_paise: body.deposit_amount_paise,
            received_on: null,
            mode: null,
            notes: null,
          }
        : null,
    notes: body.notes ?? null,
    is_edited: false,
    last_edited_at: null,
    archived_at: null,
    created_at: now,
    updated_at: now,
  };
}
