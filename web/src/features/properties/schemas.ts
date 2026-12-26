import { z } from 'zod';

export const PROPERTY_TYPES = [
  'apartment_building',
  'independent_house',
  'villa',
  'commercial',
  'other',
] as const;

export type PropertyType = (typeof PROPERTY_TYPES)[number];

export const PROPERTY_TYPE_LABELS: Record<PropertyType, string> = {
  apartment_building: 'Apartment Building',
  independent_house: 'Independent House',
  villa: 'Villa',
  commercial: 'Commercial',
  other: 'Other',
};

export const UTILITY_TYPES = ['electricity', 'water', 'municipal'] as const;
export type UtilityType = (typeof UTILITY_TYPES)[number];

export const UTILITY_TYPE_LABELS: Record<UtilityType, string> = {
  electricity: 'Electricity',
  water: 'Water',
  municipal: 'Municipal',
};

export interface UtilityConnection {
  type: UtilityType;
  consumer_number?: string | null;
  meter_number?: string | null;
  provider?: string | null;
  notes?: string | null;
}

export interface PropertyOut {
  id: string;
  owner_id: string;
  name: string;
  type: PropertyType;
  address_line: string;
  city: string;
  state: string;
  pincode: string;
  notes?: string | null;
  utility_connections: UtilityConnection[];
  unit_count: number;
  occupied_count: number;
  archived_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CursorPage<T> {
  items: T[];
  next_cursor: string | null;
}

export interface PropertyCreatePayload {
  name: string;
  type: PropertyType;
  address_line: string;
  city: string;
  state: string;
  pincode: string;
  notes?: string | null;
  utility_connections?: UtilityConnection[];
}

export type PropertyUpdatePayload = Partial<PropertyCreatePayload>;

export const utilityConnectionRowSchema = z.object({
  type: z.enum(UTILITY_TYPES),
  provider: z
    .string()
    .trim()
    .max(80, 'Provider must be 80 characters or fewer')
    .optional()
    .default(''),
  consumer_number: z
    .string()
    .trim()
    .max(60, 'Consumer number must be 60 characters or fewer')
    .optional()
    .default(''),
  meter_number: z
    .string()
    .trim()
    .max(60, 'Meter number must be 60 characters or fewer')
    .optional()
    .default(''),
  notes: z.string().trim().max(200, 'Notes must be 200 characters or fewer').optional().default(''),
});

export type UtilityConnectionFormRow = z.infer<typeof utilityConnectionRowSchema>;

export const propertyFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Enter a property name (at least 2 characters)')
    .max(100, 'Property name must be 100 characters or fewer'),
  type: z.enum(PROPERTY_TYPES),
  address_line: z
    .string()
    .trim()
    .min(3, 'Enter street address')
    .max(200, 'Address must be 200 characters or fewer'),
  city: z.string().trim().min(2, 'Enter city').max(80, 'City must be 80 characters or fewer'),
  state: z.string().trim().min(2, 'Enter state').max(80, 'State must be 80 characters or fewer'),
  pincode: z
    .string()
    .trim()
    .regex(/^[1-9][0-9]{5}$/, 'Enter a valid 6-digit pincode'),
  notes: z.string().trim().max(500, 'Notes must be 500 characters or fewer').optional().default(''),
  utility_connections: z
    .array(utilityConnectionRowSchema)
    .max(3)
    .refine(
      (rows) => {
        const types = rows.map((r) => r.type);
        return new Set(types).size === types.length;
      },
      { message: 'At most one connection per utility type is allowed' }
    ),
});

export type PropertyFormValues = z.infer<typeof propertyFormSchema>;

export function buildDefaultUtilityRows(
  existing: UtilityConnection[] = []
): UtilityConnectionFormRow[] {
  return UTILITY_TYPES.map((type) => {
    const match = existing.find((item) => item.type === type);
    return {
      type,
      provider: match?.provider ?? '',
      consumer_number: match?.consumer_number ?? '',
      meter_number: match?.meter_number ?? '',
      notes: match?.notes ?? '',
    };
  });
}

export function serializeUtilityConnections(rows: UtilityConnectionFormRow[]): UtilityConnection[] {
  const result: UtilityConnection[] = [];
  for (const row of rows) {
    const provider = row.provider.trim();
    const consumer = row.consumer_number.trim();
    const meter = row.meter_number.trim();
    const notes = row.notes.trim();
    if (!provider && !consumer && !meter && !notes) {
      continue;
    }
    result.push({
      type: row.type,
      provider: provider || null,
      consumer_number: consumer || null,
      meter_number: meter || null,
      notes: notes || null,
    });
  }
  return result;
}
