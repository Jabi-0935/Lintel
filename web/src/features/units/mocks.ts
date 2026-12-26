import { http, HttpResponse } from 'msw';
import {
  mockErrorJson,
  mockPortfolioStore,
  paginateMockItems,
  resetPropertiesMocks,
} from '@/features/properties/mocks';
import type {
  BulkUnitsCreatePayload,
  UnitCreatePayload,
  UnitOut,
  UnitUpdatePayload,
} from './schemas';

const BASE = '*/api/v1';
const OWNER_ID = '507f1f77bcf86cd799439011';

export function resetUnitsMocks(): void {
  resetPropertiesMocks();
}

function isPropertyArchived(propertyId: string): boolean {
  const prop = mockPortfolioStore.properties.find((p) => p.id === propertyId);
  return Boolean(prop?.archived_at);
}

function filterAndSortUnits(params: {
  propertyId?: string | null;
  occupancy?: string | null;
  q?: string | null;
  includeArchived: boolean;
}): UnitOut[] {
  const q = (params.q ?? '').trim().toLowerCase();
  return mockPortfolioStore.units
    .filter((u) => {
      if (!params.includeArchived && (u.archived_at || isPropertyArchived(u.property_id))) {
        return false;
      }
      if (params.propertyId && u.property_id !== params.propertyId) return false;
      if (params.occupancy && params.occupancy !== 'all' && u.occupancy !== params.occupancy) {
        return false;
      }
      if (q) {
        const tenantName = u.current_tenancy?.tenant_name?.toLowerCase() ?? '';
        const propName =
          mockPortfolioStore.properties.find((p) => p.id === u.property_id)?.name.toLowerCase() ??
          '';
        return (
          u.name.toLowerCase().includes(q) ||
          (u.bhk?.toLowerCase().includes(q) ?? false) ||
          tenantName.includes(q) ||
          propName.includes(q)
        );
      }
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
}

export const unitsHandlers = [
  http.get(`${BASE}/units`, ({ request }) => {
    const url = new URL(request.url);
    const filtered = filterAndSortUnits({
      propertyId: url.searchParams.get('property_id'),
      occupancy: url.searchParams.get('occupancy'),
      q: url.searchParams.get('q'),
      includeArchived: url.searchParams.get('include_archived') === 'true',
    });
    return HttpResponse.json(
      paginateMockItems(filtered, url.searchParams.get('cursor'), url.searchParams.get('limit'))
    );
  }),

  http.get(`${BASE}/properties/:propertyId/units`, ({ params, request }) => {
    const propertyId = String(params.propertyId);
    const prop = mockPortfolioStore.properties.find((p) => p.id === propertyId);
    if (!prop) {
      return mockErrorJson(404, 'not_found', 'Property not found.');
    }
    const url = new URL(request.url);
    const filtered = filterAndSortUnits({
      propertyId,
      occupancy: url.searchParams.get('occupancy'),
      q: url.searchParams.get('q'),
      includeArchived: url.searchParams.get('include_archived') === 'true',
    });
    return HttpResponse.json(
      paginateMockItems(filtered, url.searchParams.get('cursor'), url.searchParams.get('limit'))
    );
  }),

  http.post(`${BASE}/properties/:propertyId/units`, async ({ params, request }) => {
    const propertyId = String(params.propertyId);
    const prop = mockPortfolioStore.properties.find((p) => p.id === propertyId);
    if (!prop) {
      return mockErrorJson(404, 'not_found', 'Property not found.');
    }
    const body = (await request.json()) as UnitCreatePayload;
    const normalizedName = body.name.trim().toLowerCase();
    const duplicate = mockPortfolioStore.units.some(
      (u) =>
        u.property_id === propertyId &&
        !u.archived_at &&
        u.name.trim().toLowerCase() === normalizedName
    );
    if (duplicate) {
      return mockErrorJson(
        409,
        'unit_name_taken',
        'A flat with this name already exists in this property.',
        { field: 'name' }
      );
    }

    mockPortfolioStore.seq += 1;
    const now = new Date().toISOString();
    const underMaintenance = Boolean(body.under_maintenance);
    const created: UnitOut = {
      id: `unit_mock_${mockPortfolioStore.seq}`,
      owner_id: OWNER_ID,
      property_id: propertyId,
      property_archived: Boolean(prop.archived_at),
      name: body.name.trim(),
      floor: body.floor ?? null,
      bhk: body.bhk ?? null,
      area_sqft: body.area_sqft ?? null,
      listed_rent_paise: body.listed_rent_paise,
      under_maintenance: underMaintenance,
      occupancy: underMaintenance ? 'maintenance' : 'vacant',
      current_tenancy: null,
      notes: body.notes ?? null,
      utility_connections: body.utility_connections ?? [],
      archived_at: null,
      created_at: now,
      updated_at: now,
    };
    mockPortfolioStore.units.push(created);
    return HttpResponse.json(created, { status: 201 });
  }),

  http.post(`${BASE}/properties/:propertyId/units/bulk`, async ({ params, request }) => {
    const propertyId = String(params.propertyId);
    const prop = mockPortfolioStore.properties.find((p) => p.id === propertyId);
    if (!prop) {
      return mockErrorJson(404, 'not_found', 'Property not found.');
    }
    const body = (await request.json()) as BulkUnitsCreatePayload;
    const existingNames = new Set(
      mockPortfolioStore.units
        .filter((u) => u.property_id === propertyId && !u.archived_at)
        .map((u) => u.name.trim().toLowerCase())
    );

    const conflict = body.names.find((name) => existingNames.has(name.trim().toLowerCase()));
    if (conflict) {
      return mockErrorJson(
        409,
        'unit_name_taken',
        `Flat "${conflict}" already exists in ${prop.name}.`,
        { field: 'names' }
      );
    }

    const now = new Date().toISOString();
    const underMaintenance = Boolean(body.under_maintenance);
    const createdItems: UnitOut[] = body.names.map((rawName) => {
      mockPortfolioStore.seq += 1;
      const created: UnitOut = {
        id: `unit_mock_${mockPortfolioStore.seq}`,
        owner_id: OWNER_ID,
        property_id: propertyId,
        property_archived: Boolean(prop.archived_at),
        name: rawName.trim(),
        floor: body.floor ?? null,
        bhk: body.bhk ?? null,
        area_sqft: body.area_sqft ?? null,
        listed_rent_paise: body.listed_rent_paise,
        under_maintenance: underMaintenance,
        occupancy: underMaintenance ? 'maintenance' : 'vacant',
        current_tenancy: null,
        notes: body.notes ?? null,
        utility_connections: [],
        archived_at: null,
        created_at: now,
        updated_at: now,
      };
      mockPortfolioStore.units.push(created);
      return created;
    });

    return HttpResponse.json({ items: createdItems }, { status: 201 });
  }),

  http.get(`${BASE}/units/:id`, ({ params }) => {
    const id = String(params.id);
    const unit = mockPortfolioStore.units.find((u) => u.id === id);
    if (!unit) {
      return mockErrorJson(404, 'not_found', 'Flat not found.');
    }
    return HttpResponse.json(unit);
  }),

  http.patch(`${BASE}/units/:id`, async ({ params, request }) => {
    const id = String(params.id);
    const unit = mockPortfolioStore.units.find((u) => u.id === id);
    if (!unit) {
      return mockErrorJson(404, 'not_found', 'Flat not found.');
    }
    const body = (await request.json()) as UnitUpdatePayload;
    if (body.name !== undefined) {
      const normalized = body.name.trim().toLowerCase();
      const duplicate = mockPortfolioStore.units.some(
        (u) =>
          u.id !== id &&
          u.property_id === unit.property_id &&
          !u.archived_at &&
          u.name.trim().toLowerCase() === normalized
      );
      if (duplicate) {
        return mockErrorJson(
          409,
          'unit_name_taken',
          'A flat with this name already exists in this property.',
          { field: 'name' }
        );
      }
      unit.name = body.name.trim();
    }
    if (body.floor !== undefined) unit.floor = body.floor;
    if (body.bhk !== undefined) unit.bhk = body.bhk;
    if (body.area_sqft !== undefined) unit.area_sqft = body.area_sqft;
    if (body.listed_rent_paise !== undefined) unit.listed_rent_paise = body.listed_rent_paise;
    if (body.under_maintenance !== undefined) {
      unit.under_maintenance = body.under_maintenance;
      if (!unit.current_tenancy) {
        unit.occupancy = body.under_maintenance ? 'maintenance' : 'vacant';
      }
    }
    if (body.notes !== undefined) unit.notes = body.notes;
    if (body.utility_connections !== undefined) {
      unit.utility_connections = body.utility_connections;
    }
    unit.updated_at = new Date().toISOString();
    return HttpResponse.json(unit);
  }),

  http.post(`${BASE}/units/:id/archive`, ({ params }) => {
    const id = String(params.id);
    const unit = mockPortfolioStore.units.find((u) => u.id === id);
    if (!unit) {
      return mockErrorJson(404, 'not_found', 'Flat not found.');
    }
    if (unit.occupancy === 'occupied' || unit.current_tenancy) {
      return mockErrorJson(
        409,
        'unit_has_active_tenancy',
        'Cannot archive a flat with an active tenancy. End the tenancy first.'
      );
    }
    const now = new Date().toISOString();
    unit.archived_at = now;
    unit.updated_at = now;
    return HttpResponse.json(unit);
  }),

  http.post(`${BASE}/units/:id/unarchive`, ({ params }) => {
    const id = String(params.id);
    const unit = mockPortfolioStore.units.find((u) => u.id === id);
    if (!unit) {
      return mockErrorJson(404, 'not_found', 'Flat not found.');
    }
    unit.archived_at = null;
    unit.updated_at = new Date().toISOString();
    return HttpResponse.json(unit);
  }),

  http.delete(`${BASE}/units/:id`, ({ params }) => {
    const id = String(params.id);
    const idx = mockPortfolioStore.units.findIndex((u) => u.id === id);
    if (idx < 0) {
      return mockErrorJson(404, 'not_found', 'Flat not found.');
    }
    const unit = mockPortfolioStore.units[idx]!;
    if (unit.occupancy === 'occupied' || mockPortfolioStore.unitsWithHistory.has(id)) {
      return mockErrorJson(
        409,
        'entity_in_use',
        'This flat has past tenancies or ledger history and cannot be deleted. Archive it instead.'
      );
    }
    mockPortfolioStore.units.splice(idx, 1);
    return new HttpResponse(null, { status: 204 });
  }),
];
