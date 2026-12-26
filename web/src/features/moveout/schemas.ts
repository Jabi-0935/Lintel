import { z } from 'zod';
import type { components } from '@/api';
import {
  getTodayIstIso,
  LAST_PERIOD_MODES,
  type LastPeriodMode,
} from '@/features/tenancies/schemas';

export type PaymentMode = components['schemas']['PaymentMode'];
export type SettlementDeductionInput = components['schemas']['SettlementDeductionInput'];
export type SettlementDeductionRead = components['schemas']['SettlementDeductionRead'];
export type LastPeriodAdjustmentRead = components['schemas']['LastPeriodAdjustmentRead'];
export type SettlementPreviewRequest = components['schemas']['SettlementPreviewRequest'];
export type SettlementPreviewRead = components['schemas']['SettlementPreviewRead'];
export type SettlementCommitRequest = components['schemas']['SettlementCommitRequest'];
export type SettlementSummaryRead = components['schemas']['SettlementSummaryRead'];

export { LAST_PERIOD_MODES, type LastPeriodMode };

export const MAX_FUTURE_MOVE_OUT_DAYS = 30;

export const REFUND_MODES: readonly PaymentMode[] = [
  'bank_transfer',
  'upi',
  'cash',
  'cheque',
  'other',
] as const;

export const REFUND_MODE_LABELS: Record<PaymentMode, string> = {
  bank_transfer: 'Bank Transfer',
  upi: 'UPI',
  cash: 'Cash',
  cheque: 'Cheque',
  other: 'Other',
};

export const LAST_PERIOD_MODE_LABELS: Record<LastPeriodMode, string> = {
  prorated: 'Prorated',
  full: 'Full month',
  none: 'None (cancel last charge)',
};

export function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y = 2026, m = 1, d = 1] = isoDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function getMaxMoveOutDateIso(): string {
  return addDaysIso(getTodayIstIso(), MAX_FUTURE_MOVE_OUT_DAYS);
}

export function generateSettlementIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `settle_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export interface DeductionDraftRow {
  id: string;
  reason: string;
  amount_paise: number | null;
}

export const deductionInputSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1, 'Enter a reason for this deduction')
    .max(200, 'Reason must be 200 characters or fewer'),
  amount_paise: z
    .number({ invalid_type_error: 'Enter deduction amount' })
    .int('Amount must be in whole paise')
    .nonnegative('Deduction cannot be negative'),
});
