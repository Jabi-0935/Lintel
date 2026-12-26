import { http, HttpResponse } from 'msw';
import type { PropertyCreatePayload, PropertyOut, PropertyUpdatePayload } from './schemas';
import type { UnitOut } from '@/features/units/schemas';

const BASE = '*/api/v1';
const OWNER_ID = '507f1f77bcf86cd799439011';

export function mockErrorJson(
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>
) {
  return HttpResponse.json(
    {
      error: {
        code,
        message,
        details,
        request_id: `req_mock_${Date.now()}`,
      },
    },
    { status }
  );
}

const INITIAL_PROPERTIES: Omit<PropertyOut, 'unit_count' | 'occupied_count'>[] = [
  {
    id: 'prop_sunrise_01',
    owner_id: OWNER_ID,
    name: 'Sunrise Apartments',
    type: 'apartment_building',
    address_line: '42 12th Main Rd, Indiranagar',
    city: 'Bengaluru',
    state: 'Karnataka',
    pincode: '560038',
    notes: '8-flat residential building near 100ft Road.',
    utility_connections: [
      {
        type: 'electricity',
        provider: 'BESCOM',
        consumer_number: 'BESCOM-99104',
        meter_number: 'CM-99104',
        notes: 'Common staircase & lift meter',
      },
      {
        type: 'water',
        provider: 'BWSSB',
        consumer_number: 'BWSSB-448102',
        meter_number: 'WTR-448102',
        notes: 'Whole-building sump connection',
      },
      {
        type: 'municipal',
        provider: 'BBMP',
        consumer_number: 'PID-089-214',
        meter_number: null,
        notes: 'Annual property tax PID',
      },
    ],
    archived_at: null,
    created_at: '2026-01-05T09:00:00Z',
    updated_at: '2026-03-01T09:00:00Z',
  },
  {
    id: 'prop_kaveri_02',
    owner_id: OWNER_ID,
    name: 'Kaveri Villa',
    type: 'independent_house',
    address_line: '18 4th Block, Koramangala',
    city: 'Bengaluru',
    state: 'Karnataka',
    pincode: '560034',
    notes: '2-portion independent house (Ground & First).',
    utility_connections: [
      {
        type: 'water',
        provider: 'BWSSB',
        consumer_number: 'WTR-221094',
        meter_number: null,
      },
    ],
    archived_at: null,
    created_at: '2026-01-12T09:00:00Z',
    updated_at: '2026-02-18T09:00:00Z',
  },
  {
    id: 'prop_mg_studio_03',
    owner_id: OWNER_ID,
    name: 'MG Road Studio',
    type: 'commercial',
    address_line: '7 Church Street Cross, MG Road',
    city: 'Bengaluru',
    state: 'Karnataka',
    pincode: '560001',
    notes: 'Single studio unit, currently vacant.',
    utility_connections: [],
    archived_at: null,
    created_at: '2026-02-01T09:00:00Z',
    updated_at: '2026-02-20T09:00:00Z',
  },
];

const INITIAL_UNITS: UnitOut[] = [
  {
    id: 'unit_sunrise_1a',
    owner_id: OWNER_ID,
    property_id: 'prop_sunrise_01',
    property_name: 'Sunrise Apartments',
    name: 'Flat 1A',
    floor: '1st Floor',
    bhk: '2BHK',
    area_sqft: 980,
    listed_rent_paise: 1800000,
    under_maintenance: false,
    occupancy: 'occupied',
    current_tenancy: {
      tenancy_id: 'ten_1a_active',
      tenant_id: 'tenant_aarav',
      tenant_name: 'Aarav Mehta',
      tenant_phone: '+91 98765 43210',
      agreed_rent_paise: 1800000,
      billing_day: 3,
      start_date: '2025-10-03',
    },
    notes: 'Corner east-facing flat.',
    utility_connections: [
      {
        type: 'electricity',
        provider: 'BESCOM',
        consumer_number: '1094810',
        meter_number: 'E-4029182',
      },
      {
        type: 'water',
        provider: 'Sub-meter',
        consumer_number: null,
        meter_number: 'W-2A-114',
      },
    ],
    archived_at: null,
    created_at: '2026-01-05T09:10:00Z',
    updated_at: '2026-03-01T09:00:00Z',
  },
  {
    id: 'unit_sunrise_1b',
    owner_id: OWNER_ID,
    property_id: 'prop_sunrise_01',
    property_name: 'Sunrise Apartments',
    name: 'Flat 1B',
    floor: '1st Floor',
    bhk: '2BHK',
    area_sqft: 960,
    listed_rent_paise: 1850000,
    under_maintenance: false,
    occupancy: 'occupied',
    current_tenancy: {
      tenancy_id: 'ten_1b_active',
      tenant_id: 'tenant_priya',
      tenant_name: 'Priya Nair',
      tenant_phone: '+91 98111 22334',
      agreed_rent_paise: 1850000,
      billing_day: 1,
      start_date: '2025-06-01',
    },
    notes: null,
    utility_connections: [
      {
        type: 'electricity',
        provider: 'BESCOM',
        consumer_number: '1094811',
        meter_number: 'E-4029183',
      },
    ],
    archived_at: null,
    created_at: '2026-01-05T09:15:00Z',
    updated_at: '2026-03-01T09:00:00Z',
  },
  {
    id: 'unit_sunrise_2a',
    owner_id: OWNER_ID,
    property_id: 'prop_sunrise_01',
    property_name: 'Sunrise Apartments',
    name: 'Flat 2A',
    floor: '2nd Floor',
    bhk: '2BHK',
    area_sqft: 980,
    listed_rent_paise: 1800000,
    under_maintenance: false,
    occupancy: 'vacant',
    current_tenancy: null,
    notes: 'Freshly painted, ready for move-in.',
    utility_connections: [
      {
        type: 'electricity',
        provider: 'BESCOM',
        consumer_number: '1094820',
        meter_number: 'E-4029190',
      },
    ],
    archived_at: null,
    created_at: '2026-01-05T09:20:00Z',
    updated_at: '2026-03-01T09:00:00Z',
  },
  {
    id: 'unit_sunrise_2b',
    owner_id: OWNER_ID,
    property_id: 'prop_sunrise_01',
    property_name: 'Sunrise Apartments',
    name: 'Flat 2B',
    floor: '2nd Floor',
    bhk: '1BHK',
    area_sqft: 680,
    listed_rent_paise: 1400000,
    under_maintenance: true,
    occupancy: 'maintenance',
    current_tenancy: null,
    notes: 'Painting & plumbing in progress.',
    utility_connections: [],
    archived_at: null,
    created_at: '2026-01-05T09:25:00Z',
    updated_at: '2026-03-01T09:00:00Z',
  },
  {
    id: 'unit_kaveri_gf',
    owner_id: OWNER_ID,
    property_id: 'prop_kaveri_02',
    property_name: 'Kaveri Villa',
    name: 'Ground Floor',
    floor: 'Ground',
    bhk: '3BHK',
    area_sqft: 1550,
    listed_rent_paise: 3200000,
    under_maintenance: false,
    occupancy: 'occupied',
    current_tenancy: {
      tenancy_id: 'ten_kav_gf',
      tenant_id: 'tenant_rohan',
      tenant_name: 'Rohan Kulkarni',
      tenant_phone: '+91 99000 11223',
      agreed_rent_paise: 3200000,
      billing_day: 5,
      start_date: '2025-04-05',
    },
    notes: 'Includes covered car parking.',
    utility_connections: [
      {
        type: 'electricity',
        provider: 'BESCOM',
        consumer_number: '2209184',
        meter_number: 'E-5501201',
      },
    ],
    archived_at: null,
    created_at: '2026-01-12T09:10:00Z',
    updated_at: '2026-02-18T09:00:00Z',
  },
  {
    id: 'unit_mg_studio',
    owner_id: OWNER_ID,
    property_id: 'prop_mg_studio_03',
    property_name: 'MG Road Studio',
    name: 'Studio 1',
    floor: '1st Floor',
    bhk: 'Studio',
    area_sqft: 520,
    listed_rent_paise: 2200000,
    under_maintenance: false,
    occupancy: 'vacant',
    current_tenancy: null,
    notes: null,
    utility_connections: [],
    archived_at: null,
    created_at: '2026-02-01T09:10:00Z',
    updated_at: '2026-02-20T09:00:00Z',
  },
];

// Units that have historical tenancies (cannot be permanently deleted -> 409 entity_in_use)
const INITIAL_UNITS_WITH_HISTORY = new Set([
  'unit_sunrise_1a',
  'unit_sunrise_1b',
  'unit_sunrise_2a',
  'unit_kaveri_gf',
]);

export interface MockPortfolioStore {
  properties: Omit<PropertyOut, 'unit_count' | 'occupied_count'>[];
  units: UnitOut[];
  unitsWithHistory: Set<string>;
  seq: number;
}

export const mockPortfolioStore: MockPortfolioStore = {
  properties: INITIAL_PROPERTIES.map((p) => ({
    ...p,
    utility_connections: p.utility_connections.map((c) => ({ ...c })),
  })),
  units: INITIAL_UNITS.map((u) => ({
    ...u,
    current_tenancy: u.current_tenancy ? { ...u.current_tenancy } : null,
    utility_connections: u.utility_connections.map((c) => ({ ...c })),
  })),
  unitsWithHistory: new Set(INITIAL_UNITS_WITH_HISTORY),
  seq: 100,
};

export function resetPropertiesMocks(): void {
  mockPortfolioStore.properties = INITIAL_PROPERTIES.map((p) => ({
    ...p,
    utility_connections: p.utility_connections.map((c) => ({ ...c })),
  }));
  mockPortfolioStore.units = INITIAL_UNITS.map((u) => ({
    ...u,
    current_tenancy: u.current_tenancy ? { ...u.current_tenancy } : null,
    utility_connections: u.utility_connections.map((c) => ({ ...c })),
  }));
  mockPortfolioStore.unitsWithHistory = new Set(INITIAL_UNITS_WITH_HISTORY);
  mockPortfolioStore.seq = 100;
}

export function clearPropertiesMocksForEmptyTest(): void {
  mockPortfolioStore.properties = [];
  mockPortfolioStore.units = [];
  mockPortfolioStore.unitsWithHistory = new Set();
}

export function enrichProperty(
  prop: Omit<PropertyOut, 'unit_count' | 'occupied_count'>
): PropertyOut {
  const activeUnits = mockPortfolioStore.units.filter(
    (u) => u.property_id === prop.id && !u.archived_at
  );
  const occupiedCount = activeUnits.filter((u) => u.occupancy === 'occupied').length;
  return {
    ...prop,
    unit_count: activeUnits.length,
    occupied_count: occupiedCount,
  };
}

export function paginateMockItems<T extends { id: string }>(
  items: T[],
  cursor: string | null,
  limitParam: string | null
): { items: T[]; next_cursor: string | null } {
  const limit = Math.min(100, Math.max(1, Number.parseInt(limitParam ?? '20', 10) || 20));
  let startIndex = 0;
  if (cursor) {
    const idx = items.findIndex((item) => item.id === cursor);
    startIndex = idx >= 0 ? idx + 1 : 0;
  }
  const slice = items.slice(startIndex, startIndex + limit);
  const hasMore = startIndex + limit < items.length;
  const last = slice[slice.length - 1];
  return {
    items: slice,
    next_cursor: hasMore && last ? last.id : null,
  };
}

export const propertiesHandlers = [
  http.get(`${BASE}/properties`, ({ request }) => {
    const url = new URL(request.url);
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const includeArchived = url.searchParams.get('include_archived') === 'true';
    const cursor = url.searchParams.get('cursor');
    const limitParam = url.searchParams.get('limit');

    const filtered = mockPortfolioStore.properties
      .filter((p) => (includeArchived ? true : !p.archived_at))
      .filter((p) => {
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.city.toLowerCase().includes(q) ||
          p.address_line.toLowerCase().includes(q)
        );
      })
      .map(enrichProperty);

    return HttpResponse.json(paginateMockItems(filtered, cursor, limitParam));
  }),

  http.post(`${BASE}/properties`, async ({ request }) => {
    const body = (await request.json()) as PropertyCreatePayload;
    const normalizedName = body.name.trim().toLowerCase();
    const duplicate = mockPortfolioStore.properties.some(
      (p) => !p.archived_at && p.name.trim().toLowerCase() === normalizedName
    );
    if (duplicate) {
      return mockErrorJson(
        409,
        'property_name_taken',
        'An active property with this name already exists.',
        { field: 'name' }
      );
    }

    mockPortfolioStore.seq += 1;
    const now = new Date().toISOString();
    const created: Omit<PropertyOut, 'unit_count' | 'occupied_count'> = {
      id: `prop_mock_${mockPortfolioStore.seq}`,
      owner_id: OWNER_ID,
      name: body.name.trim(),
      type: body.type,
      address_line: body.address_line.trim(),
      city: body.city.trim(),
      state: body.state.trim(),
      pincode: body.pincode.trim(),
      notes: body.notes ?? null,
      utility_connections: body.utility_connections ?? [],
      archived_at: null,
      created_at: now,
      updated_at: now,
    };
    mockPortfolioStore.properties.unshift(created);
    return HttpResponse.json(enrichProperty(created), { status: 201 });
  }),

  http.get(`${BASE}/properties/:id`, ({ params }) => {
    const id = String(params.id);
    const prop = mockPortfolioStore.properties.find((p) => p.id === id);
    if (!prop) {
      return mockErrorJson(404, 'not_found', 'Property not found.');
    }
    return HttpResponse.json(enrichProperty(prop));
  }),

  http.patch(`${BASE}/properties/:id`, async ({ params, request }) => {
    const id = String(params.id);
    const prop = mockPortfolioStore.properties.find((p) => p.id === id);
    if (!prop) {
      return mockErrorJson(404, 'not_found', 'Property not found.');
    }
    const body = (await request.json()) as PropertyUpdatePayload;
    if (body.name !== undefined) {
      const normalized = body.name.trim().toLowerCase();
      const duplicate = mockPortfolioStore.properties.some(
        (p) => p.id !== id && !p.archived_at && p.name.trim().toLowerCase() === normalized
      );
      if (duplicate) {
        return mockErrorJson(
          409,
          'property_name_taken',
          'An active property with this name already exists.',
          { field: 'name' }
        );
      }
      prop.name = body.name.trim();
    }
    if (body.type !== undefined) prop.type = body.type;
    if (body.address_line !== undefined) prop.address_line = body.address_line.trim();
    if (body.city !== undefined) prop.city = body.city.trim();
    if (body.state !== undefined) prop.state = body.state.trim();
    if (body.pincode !== undefined) prop.pincode = body.pincode.trim();
    if (body.notes !== undefined) prop.notes = body.notes;
    if (body.utility_connections !== undefined) {
      prop.utility_connections = body.utility_connections;
    }
    prop.updated_at = new Date().toISOString();

    for (const unit of mockPortfolioStore.units) {
      if (unit.property_id === prop.id) {
        unit.property_name = prop.name;
      }
    }

    return HttpResponse.json(enrichProperty(prop));
  }),

  http.post(`${BASE}/properties/:id/archive`, ({ params }) => {
    const id = String(params.id);
    const prop = mockPortfolioStore.properties.find((p) => p.id === id);
    if (!prop) {
      return mockErrorJson(404, 'not_found', 'Property not found.');
    }
    const hasActiveTenancy = mockPortfolioStore.units.some(
      (u) => u.property_id === id && !u.archived_at && u.occupancy === 'occupied'
    );
    if (hasActiveTenancy) {
      return mockErrorJson(
        409,
        'unit_has_active_tenancy',
        'Cannot archive a property while one or more flats have active tenancies.'
      );
    }
    const now = new Date().toISOString();
    prop.archived_at = now;
    prop.updated_at = now;
    return HttpResponse.json(enrichProperty(prop));
  }),

  http.post(`${BASE}/properties/:id/unarchive`, ({ params }) => {
    const id = String(params.id);
    const prop = mockPortfolioStore.properties.find((p) => p.id === id);
    if (!prop) {
      return mockErrorJson(404, 'not_found', 'Property not found.');
    }
    prop.archived_at = null;
    prop.updated_at = new Date().toISOString();
    return HttpResponse.json(enrichProperty(prop));
  }),

  http.delete(`${BASE}/properties/:id`, ({ params }) => {
    const id = String(params.id);
    const idx = mockPortfolioStore.properties.findIndex((p) => p.id === id);
    if (idx < 0) {
      return mockErrorJson(404, 'not_found', 'Property not found.');
    }
    const hasAnyUnits = mockPortfolioStore.units.some((u) => u.property_id === id);
    if (hasAnyUnits) {
      return mockErrorJson(
        409,
        'entity_in_use',
        'This property has flats or historical records and cannot be deleted. Archive it instead.'
      );
    }
    mockPortfolioStore.properties.splice(idx, 1);
    return new HttpResponse(null, { status: 204 });
  }),
];
