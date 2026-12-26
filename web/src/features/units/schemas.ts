import { z } from 'zod';
import {
  UTILITY_TYPES,
  utilityConnectionRowSchema,
  type UtilityConnection,
} from '@/features/properties/schemas';

export const OCCUPANCY_STATUSES = ['vacant', 'occupied', 'maintenance'] as const;
export type OccupancyStatus = (typeof OCCUPANCY_STATUSES)[number];

export interface CurrentTenancySummary {
  tenancy_id: string;
  tenant_id?: string;
  tenant_name: string;
  tenant_phone?: string | null;
  agreed_rent_paise: number;
  billing_day?: number;
  start_date?: string;
}

export interface UnitOut {
  id: string;
  owner_id: string;
  property_id: string;
  property_name?: string | null;
  name: string;
  floor?: string | null;
  bhk?: string | null;
  area_sqft?: number | null;
  listed_rent_paise: number;
  under_maintenance: boolean;
  occupancy: OccupancyStatus;
  current_tenancy?: CurrentTenancySummary | null;
  notes?: string | null;
  utility_connections: UtilityConnection[];
  archived_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface UnitCreatePayload {
  name: string;
  floor?: string | null;
  bhk?: string | null;
  area_sqft?: number | null;
  listed_rent_paise: number;
  under_maintenance?: boolean;
  notes?: string | null;
  utility_connections?: UtilityConnection[];
}

export type UnitUpdatePayload = Partial<UnitCreatePayload>;

export interface BulkUnitsCreatePayload {
  names: string[];
  floor?: string | null;
  bhk?: string | null;
  area_sqft?: number | null;
  listed_rent_paise: number;
  under_maintenance?: boolean;
  notes?: string | null;
}

export interface BulkUnitsResponse {
  items: UnitOut[];
}

export const unitFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Enter a flat name or number (e.g. 2A)')
    .max(50, 'Flat name must be 50 characters or fewer'),
  floor: z.string().trim().max(30, 'Floor must be 30 characters or fewer').optional().default(''),
  bhk: z
    .string()
    .trim()
    .max(30, 'Configuration must be 30 characters or fewer')
    .optional()
    .default(''),
  area_sqft: z
    .string()
    .trim()
    .refine(
      (val) => val === '' || (/^\d+$/.test(val) && Number.parseInt(val, 10) > 0),
      'Enter a positive whole number in sq.ft'
    )
    .optional()
    .default(''),
  listed_rent_paise: z
    .number({ invalid_type_error: 'Enter monthly listed rent' })
    .int('Rent must be in whole paise')
    .positive('Listed rent must be greater than ₹0'),
  under_maintenance: z.boolean().default(false),
  notes: z.string().trim().max(500, 'Notes must be 500 characters or fewer').optional().default(''),
  utility_connections: z
    .array(utilityConnectionRowSchema)
    .max(UTILITY_TYPES.length)
    .refine(
      (rows) => {
        const types = rows.map((r) => r.type);
        return new Set(types).size === types.length;
      },
      { message: 'At most one connection per utility type is allowed' }
    ),
});

export type UnitFormValues = z.infer<typeof unitFormSchema>;

export function parseBulkUnitNames(raw: string): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const part of raw.split(/[\n,;]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(trimmed);
  }
  return names;
}

export const bulkUnitsFormSchema = z.object({
  namesRaw: z
    .string()
    .trim()
    .min(1, 'Enter at least one flat name (e.g. 3A, 3B, 3C)')
    .refine((raw) => parseBulkUnitNames(raw).length > 0, 'Enter at least one valid flat name')
    .refine((raw) => parseBulkUnitNames(raw).length <= 50, 'Add up to 50 flats at once'),
  floor: z.string().trim().max(30, 'Floor must be 30 characters or fewer').optional().default(''),
  bhk: z
    .string()
    .trim()
    .max(30, 'Configuration must be 30 characters or fewer')
    .optional()
    .default(''),
  area_sqft: z
    .string()
    .trim()
    .refine(
      (val) => val === '' || (/^\d+$/.test(val) && Number.parseInt(val, 10) > 0),
      'Enter a positive whole number in sq.ft'
    )
    .optional()
    .default(''),
  listed_rent_paise: z
    .number({ invalid_type_error: 'Enter monthly listed rent' })
    .int('Rent must be in whole paise')
    .positive('Listed rent must be greater than ₹0'),
  under_maintenance: z.boolean().default(false),
});

export type BulkUnitsFormValues = z.infer<typeof bulkUnitsFormSchema>;
