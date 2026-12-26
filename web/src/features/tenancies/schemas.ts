import { z } from 'zod';
import type { components } from '@/api';

export const TENANCY_STATUSES = ['upcoming', 'active', 'ended'] as const;
export type TenancyStatus = components['schemas']['TenancyStatus'];

export const TENANCY_STATUS_LABELS: Record<TenancyStatus, string> = {
  upcoming: 'Upcoming',
  active: 'Active',
  ended: 'Ended',
};

export const FIRST_PERIOD_MODES = ['full', 'prorated'] as const;
export type FirstPeriodMode = components['schemas']['FirstPeriodMode'];

export const LAST_PERIOD_MODES = ['prorated', 'full', 'none'] as const;
export type LastPeriodMode = components['schemas']['LastPeriodMode'];

export type RentRevisionOut = components['schemas']['RentRevisionRead'];
export type TenancyDepositOut = components['schemas']['DepositRead'];
export type TenancyUnitSummary = components['schemas']['TenancyUnitSummary'];
export type TenancyTenantSummary = components['schemas']['TenancyTenantSummary'];

export type TenancyOut = components['schemas']['TenancyRead'] & {
  property_id?: string | null;
  property_name?: string | null;
  unit_name?: string | null;
  tenant_name?: string | null;
  tenant_phone?: string | null;
};

export type TenancyPreviewRequest = components['schemas']['TenancyPreviewRequest'];
export type TenancyPreviewPeriod = components['schemas']['PeriodRead'];
export type TenancyPreviewResponse = components['schemas']['TenancyPreviewResponse'];
export type TenancyCreatePayload = components['schemas']['TenancyCreate'];
export type TenancyUpdatePayload = components['schemas']['TenancyUpdate'];
export type RentRevisionCreatePayload = components['schemas']['RentRevisionCreate'];
export type EndTenancyPayload = components['schemas']['TenancyEndRequest'];

export function getTenancyUnitName(tenancy: TenancyOut): string {
  return tenancy.unit_summary?.name ?? tenancy.unit_name ?? 'Flat';
}

export function getTenancyPropertyName(tenancy: TenancyOut): string | null {
  return tenancy.unit_summary?.property_name ?? tenancy.property_name ?? null;
}

export function getTenancyPropertyId(tenancy: TenancyOut): string | null {
  return tenancy.unit_summary?.property_id ?? tenancy.property_id ?? null;
}

export function getTenancyTenantName(tenancy: TenancyOut): string {
  return tenancy.tenant_summary?.full_name ?? tenancy.tenant_name ?? 'Tenant';
}

export function getTenancyTenantPhone(tenancy: TenancyOut): string | null {
  return tenancy.tenant_summary?.phone ?? tenancy.tenant_phone ?? null;
}

export const rentRevisionFormSchema = z.object({
  effective_from: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a valid effective date'),
  amount_paise: z
    .number({ invalid_type_error: 'Enter new monthly rent' })
    .int('Rent must be in whole paise')
    .positive('Monthly rent must be greater than ₹0'),
  reason: z
    .string()
    .trim()
    .max(240, 'Reason must be 240 characters or fewer')
    .optional()
    .default(''),
  force: z.boolean().default(false),
});

export type RentRevisionFormValues = z.infer<typeof rentRevisionFormSchema>;

export const endTenancyFormSchema = z.object({
  end_date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a valid move-out date'),
  last_period_mode: z.enum(LAST_PERIOD_MODES),
});

export type EndTenancyFormValues = z.infer<typeof endTenancyFormSchema>;

export function formatOrdinalDay(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

export function getTodayIstIso(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}
