import { z } from 'zod';
import type { components } from '@/api';
import type { UtilityType } from '@/features/properties/schemas';

export type BillScope = components['schemas']['BillScope'];
export type SplitMode = components['schemas']['SplitMode'];
export type BillShareOut = components['schemas']['BillShareRead'];
export type BillOut = components['schemas']['BillRead'];
export type BillPage = components['schemas']['BillPage'];
export type BillCreatePayload = components['schemas']['BillCreate'];
export type BillUpdatePayload = components['schemas']['BillUpdate'];
export type BillCancelPayload = components['schemas']['BillCancelRequest'];
export type BillManualShareInput = components['schemas']['BillManualShareInput'];
export type BillPreviewShareOut = components['schemas']['BillPreviewShareRead'];
export type BillPreviewSplitPayload = components['schemas']['BillPreviewSplitRequest'];
export type BillPreviewSplitOut = components['schemas']['BillPreviewSplitResponse'];

export const BILL_SCOPES = ['unit', 'property'] as const;
export const SPLIT_MODES = ['equal', 'manual', 'owner_pays'] as const;
export const BILL_UTILITY_TYPES = ['electricity', 'water', 'municipal'] as const;

export const BILL_UTILITY_LABELS: Record<UtilityType, string> = {
  electricity: 'Electricity',
  water: 'Water',
  municipal: 'Municipal',
};

export const BILL_UTILITY_SHORT_LABELS: Record<UtilityType, string> = {
  electricity: 'Elec.',
  water: 'Water',
  municipal: 'Munic.',
};

export const BILL_UTILITY_UNIT_HINTS: Record<UtilityType, string> = {
  electricity: 'e.g. 142 (kWh)',
  water: 'e.g. 48 (kL)',
  municipal: 'Optional units',
};

export const SPLIT_MODE_LABELS: Record<SplitMode, string> = {
  equal: 'Equal',
  manual: 'Custom',
  owner_pays: 'Owner pays',
};

export const SPLIT_MODE_DESCRIPTIONS: Record<SplitMode, string> = {
  equal: 'Split equally across occupied flats in this period',
  manual: 'Enter custom rupee share per occupied flat',
  owner_pays: 'Absorbed by owner — no charges created for tenants',
};

/**
 * Returns YYYY-MM-DD in Asia/Kolkata.
 */
export function getTodayIstDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/**
 * Returns { periodStart, periodEnd } covering a calendar month (YYYY-MM).
 */
export function monthKeyToPeriodBounds(ym: string): {
  period_start: string;
  period_end: string;
} {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(ym.trim());
  const now = getTodayIstDate();
  const year = match
    ? Number.parseInt(match[1] ?? '2026', 10)
    : Number.parseInt(now.slice(0, 4), 10);
  const month = match ? Number.parseInt(match[2] ?? '1', 10) : Number.parseInt(now.slice(5, 7), 10);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  const dd = String(lastDay).padStart(2, '0');
  return {
    period_start: `${year}-${mm}-01`,
    period_end: `${year}-${mm}-${dd}`,
  };
}

/**
 * Returns recent monthly period presets for the Period dropdown (last 12 months + next month).
 */
export function getMonthPresetOptions(anchorDate?: string): { value: string; label: string }[] {
  const base =
    anchorDate && /^\d{4}-\d{2}-\d{2}$/.test(anchorDate) ? anchorDate : getTodayIstDate();
  const year = Number.parseInt(base.slice(0, 4), 10);
  const month = Number.parseInt(base.slice(5, 7), 10);

  const options: { value: string; label: string }[] = [];
  for (let offset = 1; offset >= -11; offset -= 1) {
    const dt = new Date(Date.UTC(year, month - 1 + offset, 1));
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + 1;
    const value = `${y}-${String(m).padStart(2, '0')}`;
    const label = new Intl.DateTimeFormat('en-IN', {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(dt);
    options.push({ value, label });
  }
  return options;
}

/**
 * Checks whether period_start..period_end aligns exactly with one calendar month.
 * Returns YYYY-MM if so, else null.
 */
export function detectCalendarMonthKey(periodStart: string, periodEnd: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart) || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)) {
    return null;
  }
  const ym = periodStart.slice(0, 7);
  const bounds = monthKeyToPeriodBounds(ym);
  if (bounds.period_start === periodStart && bounds.period_end === periodEnd) {
    return ym;
  }
  return null;
}

export function formatBillPeriodLabel(periodStart: string, periodEnd: string): string {
  const monthKey = detectCalendarMonthKey(periodStart, periodEnd);
  if (monthKey) {
    const dt = new Date(`${monthKey}-01T00:00:00Z`);
    return new Intl.DateTimeFormat('en-IN', {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(dt);
  }
  return `${periodStart} – ${periodEnd}`;
}

export function formatUnitsConsumed(
  units: number | null | undefined,
  type: UtilityType
): string | null {
  if (units === null || units === undefined || Number.isNaN(units)) return null;
  const formatted = Number.isInteger(units) ? String(units) : String(Number(units.toFixed(2)));
  if (type === 'electricity') return `${formatted} kWh`;
  if (type === 'water') return `${formatted} kL`;
  return `${formatted} units`;
}

export const billManualShareSchema = z.object({
  unit_id: z.string().min(1),
  amount_paise: z.number().int().min(0, 'Share cannot be negative'),
});

export const billFormSchema = z
  .object({
    scope: z.enum(BILL_SCOPES),
    property_id: z.string().trim().min(1, 'Select a property'),
    unit_id: z.string().trim().optional().default(''),
    type: z.enum(BILL_UTILITY_TYPES),
    period_start: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a valid start date'),
    period_end: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a valid end date'),
    amount_paise: z
      .number({ invalid_type_error: 'Enter bill amount' })
      .int('Amount must be in whole paise')
      .positive('Amount must be greater than ₹0'),
    units_consumed: z
      .string()
      .trim()
      .optional()
      .default('')
      .refine((v) => v === '' || (!Number.isNaN(Number(v)) && Number(v) >= 0), {
        message: 'Enter a valid non-negative number',
      }),
    bill_number: z
      .string()
      .trim()
      .max(100, 'Bill number must be 100 characters or fewer')
      .optional()
      .default(''),
    bill_due_date: z
      .string()
      .trim()
      .optional()
      .default('')
      .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), {
        message: 'Choose a valid due date',
      }),
    bill_document_id: z.string().nullable().optional().default(null),
    charge_tenant: z.boolean().default(true),
    split_mode: z.enum(SPLIT_MODES).default('equal'),
    manual_shares: z.array(billManualShareSchema).default([]),
    notes: z
      .string()
      .trim()
      .max(2000, 'Notes must be 2000 characters or fewer')
      .optional()
      .default(''),
  })
  .superRefine((data, ctx) => {
    if (data.scope === 'unit' && !data.unit_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['unit_id'],
        message: 'Select a flat for this bill',
      });
    }
    if (data.period_end < data.period_start) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['period_end'],
        message: 'End date must be on or after start date',
      });
    }
    if (data.scope === 'property' && data.split_mode === 'manual') {
      const manualSum = data.manual_shares.reduce((sum, s) => sum + s.amount_paise, 0);
      if (manualSum > data.amount_paise) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['manual_shares'],
          message: 'Custom flat shares exceed total bill amount',
        });
      }
    }
  });

export type BillFormValues = z.infer<typeof billFormSchema>;

export const billCancelSchema = z.object({
  reason: z
    .string()
    .trim()
    .max(500, 'Reason must be 500 characters or fewer')
    .optional()
    .default(''),
});

export type BillCancelValues = z.infer<typeof billCancelSchema>;

export function getBillSummaryStatus(bill: BillOut): {
  status: 'paid' | 'partial' | 'due' | 'overdue' | 'vacant' | 'occupied';
  label: string;
} {
  if (bill.cancelled_at) {
    return { status: 'vacant', label: 'Cancelled' };
  }

  const shares = bill.shares ?? [];
  if (shares.length === 0) {
    return { status: 'vacant', label: 'Owner paid' };
  }

  const paidCount = shares.filter((s) => s.charge_status === 'paid').length;
  const anyOverdue = shares.some(
    (s) => s.charge_is_overdue && s.charge_status !== 'paid' && s.charge_status !== 'cancelled'
  );

  if (paidCount === shares.length) {
    return {
      status: 'paid',
      label: shares.length === 1 ? 'Paid' : `${paidCount}/${shares.length} paid`,
    };
  }

  if (anyOverdue) {
    return {
      status: 'overdue',
      label: shares.length === 1 ? 'Overdue' : `${paidCount}/${shares.length} paid`,
    };
  }

  if (paidCount > 0 || shares.some((s) => s.charge_status === 'partial')) {
    return {
      status: 'partial',
      label: shares.length === 1 ? 'Partial' : `${paidCount}/${shares.length} paid`,
    };
  }

  return {
    status: 'due',
    label: shares.length === 1 ? 'Due' : `${shares.length} charges`,
  };
}
