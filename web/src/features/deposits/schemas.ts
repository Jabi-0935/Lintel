import { z } from 'zod';
import type { components } from '@/api';
import type { TenancyOut } from '@/features/tenancies/schemas';

export type DepositRead = components['schemas']['DepositRead'];
export type DepositStateRead = components['schemas']['DepositStateRead'];
export type DepositUpsertPayload = components['schemas']['DepositUpsert'];
export type SettlementRead = components['schemas']['SettlementRead'];
export type SettlementDeductionRead = components['schemas']['SettlementDeductionRead'];
export type PaymentMode = components['schemas']['PaymentMode'];

export type DepositStatusKind = 'none' | 'expected' | 'received' | 'settled';

export interface TenancyWithSettlement extends TenancyOut {
  settlement?: SettlementRead | null;
  unit_summary?: {
    id: string;
    property_id: string;
    property_name: string;
    name: string;
  } | null;
  tenant_summary?: {
    id: string;
    full_name: string;
    phone: string;
  } | null;
}

export const DEPOSIT_PAYMENT_MODES: readonly PaymentMode[] = [
  'bank_transfer',
  'upi',
  'cash',
  'cheque',
  'other',
] as const;

export const DEPOSIT_MODE_LABELS: Record<PaymentMode, string> = {
  bank_transfer: 'Bank Transfer',
  upi: 'UPI',
  cash: 'Cash',
  cheque: 'Cheque',
  other: 'Other',
};

export function getDepositStatus(tenancy: TenancyWithSettlement): DepositStatusKind {
  if (tenancy.settlement) return 'settled';
  if (!tenancy.deposit || tenancy.deposit.amount_paise <= 0) {
    if (tenancy.deposit?.received_on) return 'received';
    return 'none';
  }
  if (tenancy.deposit.received_on) return 'received';
  return 'expected';
}

export const depositFormSchema = z
  .object({
    amount_paise: z
      .number({ invalid_type_error: 'Enter deposit amount' })
      .int('Amount must be in whole paise')
      .nonnegative('Deposit amount cannot be negative'),
    mark_received: z.boolean(),
    received_on: z.string().trim().optional().default(''),
    mode: z.enum(['cash', 'upi', 'bank_transfer', 'cheque', 'other']).nullable().optional(),
    notes: z
      .string()
      .trim()
      .max(2000, 'Notes must be 2000 characters or fewer')
      .optional()
      .default(''),
  })
  .superRefine((val, ctx) => {
    if (val.mark_received) {
      if (val.amount_paise <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['amount_paise'],
          message: 'Received deposit amount must be greater than ₹0',
        });
      }
      if (!val.received_on || !/^\d{4}-\d{2}-\d{2}$/.test(val.received_on)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['received_on'],
          message: 'Choose the date the deposit was received',
        });
      }
    }
  });

export type DepositFormValues = z.infer<typeof depositFormSchema>;
