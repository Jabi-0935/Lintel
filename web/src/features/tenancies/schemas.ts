import { z } from 'zod';

export const TENANCY_STATUSES = ['upcoming', 'active', 'ended'] as const;
export type TenancyStatus = (typeof TENANCY_STATUSES)[number];

export const TENANCY_STATUS_LABELS: Record<TenancyStatus, string> = {
  upcoming: 'Upcoming',
  active: 'Active',
  ended: 'Ended',
};

export const FIRST_PERIOD_MODES = ['full', 'prorated'] as const;
export type FirstPeriodMode = (typeof FIRST_PERIOD_MODES)[number];

export const LAST_PERIOD_MODES = ['prorated', 'full', 'none'] as const;
export type LastPeriodMode = (typeof LAST_PERIOD_MODES)[number];

export interface RentRevisionOut {
  effective_from: string;
  amount_paise: number;
  reason?: string | null;
  created_at: string;
}

export interface TenancyDepositOut {
  amount_paise: number;
  received_on?: string | null;
  mode?: 'cash' | 'upi' | 'bank_transfer' | 'cheque' | 'other' | null;
  notes?: string | null;
}

export interface TenancyOut {
  id: string;
  owner_id: string;
  unit_id: string;
  tenant_id: string;
  property_id?: string | null;
  property_name?: string | null;
  unit_name?: string | null;
  tenant_name?: string | null;
  tenant_phone?: string | null;
  status: TenancyStatus;
  start_date: string;
  end_date?: string | null;
  agreement_end_date?: string | null;
  billing_day: number;
  grace_days: number;
  first_period_mode: FirstPeriodMode;
  rent_revisions: RentRevisionOut[];
  current_rent_paise: number;
  next_revision?: RentRevisionOut | null;
  deposit?: TenancyDepositOut | null;
  notes?: string | null;
  is_edited?: boolean;
  last_edited_at?: string | null;
  archived_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface TenancyPreviewRequest {
  start_date: string;
  billing_day: number;
  first_period_mode: FirstPeriodMode;
  rent_paise: number;
}

export interface TenancyPreviewPeriod {
  start: string;
  end: string;
  days: number;
  is_stub?: boolean;
}

export interface TenancyPreviewResponse {
  first_period: TenancyPreviewPeriod;
  first_charge_paise: number;
  full_period_days: number;
  next_periods: TenancyPreviewPeriod[];
}

export interface TenancyCreatePayload {
  unit_id: string;
  tenant_id: string;
  start_date: string;
  agreed_rent_paise: number;
  billing_day: number;
  grace_days: number;
  first_period_mode: FirstPeriodMode;
  agreement_end_date?: string | null;
  deposit?: {
    amount_paise: number;
    notes?: string | null;
  } | null;
  notes?: string | null;
}

export interface TenancyUpdatePayload {
  billing_day?: number;
  grace_days?: number;
  agreement_end_date?: string | null;
  notes?: string | null;
}

export interface RentRevisionCreatePayload {
  effective_from: string;
  amount_paise: number;
  reason?: string | null;
  force?: boolean;
}

export interface EndTenancyPayload {
  end_date: string;
  last_period_mode: LastPeriodMode;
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
