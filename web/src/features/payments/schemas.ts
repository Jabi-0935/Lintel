import { z } from 'zod';
import type { components } from '@/api';

export type PaymentMode = components['schemas']['PaymentMode'];
export type PaymentAllocationInput = components['schemas']['PaymentAllocationInput'];
export type PaymentAllocationOut = components['schemas']['PaymentAllocationRead'];
export type PaymentOut = components['schemas']['PaymentRead'];
export type PaymentPage = components['schemas']['PaymentPage'];
export type PaymentCreatePayload = components['schemas']['PaymentCreate'];
export type PaymentUpdatePayload = components['schemas']['PaymentUpdate'];

export const PAYMENT_MODES: readonly PaymentMode[] = [
  'upi',
  'cash',
  'bank_transfer',
  'cheque',
  'other',
] as const;

export const PAYMENT_MODE_LABELS: Record<PaymentMode, string> = {
  upi: 'UPI',
  cash: 'Cash',
  bank_transfer: 'Bank',
  cheque: 'Cheque',
  other: 'Other',
};

export const PAYMENT_MODE_FULL_LABELS: Record<PaymentMode, string> = {
  upi: 'UPI',
  cash: 'Cash',
  bank_transfer: 'Bank Transfer',
  cheque: 'Cheque',
  other: 'Other',
};

export const recordPaymentFormSchema = z.object({
  tenancy_id: z.string().trim().min(1, 'Select a tenancy'),
  amount_paise: z
    .number({ invalid_type_error: 'Enter payment amount' })
    .int('Amount must be in whole paise')
    .positive('Amount must be greater than ₹0'),
  paid_on: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a valid payment date'),
  mode: z.enum(['cash', 'upi', 'bank_transfer', 'cheque', 'other']),
  reference: z
    .string()
    .trim()
    .max(120, 'Reference must be 120 characters or fewer')
    .optional()
    .default(''),
  notes: z
    .string()
    .trim()
    .max(2000, 'Notes must be 2000 characters or fewer')
    .optional()
    .default(''),
});

export type RecordPaymentFormValues = z.infer<typeof recordPaymentFormSchema>;

export const editPaymentFormSchema = z.object({
  amount_paise: z
    .number({ invalid_type_error: 'Enter payment amount' })
    .int('Amount must be in whole paise')
    .positive('Amount must be greater than ₹0'),
  paid_on: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a valid payment date'),
  mode: z.enum(['cash', 'upi', 'bank_transfer', 'cheque', 'other']),
  reference: z
    .string()
    .trim()
    .max(120, 'Reference must be 120 characters or fewer')
    .optional()
    .default(''),
  notes: z
    .string()
    .trim()
    .max(2000, 'Notes must be 2000 characters or fewer')
    .optional()
    .default(''),
});

export type EditPaymentFormValues = z.infer<typeof editPaymentFormSchema>;

export const cancelPaymentSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1, 'Reason is required to cancel')
    .max(500, 'Reason must be 500 characters or fewer'),
});

export type CancelPaymentValues = z.infer<typeof cancelPaymentSchema>;

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pay_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}
