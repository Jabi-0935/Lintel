import { z } from 'zod';
import type { components } from '@/api';

export type ChargeType = components['schemas']['ChargeType'];
export type ChargeSource = components['schemas']['ChargeSource'];
export type ChargeStatus = components['schemas']['ChargeStatus'];
export type ChargeAllocationOut = components['schemas']['ChargeAllocationRead'];
export type ChargeOut = components['schemas']['ChargeRead'];
export type ChargePage = components['schemas']['ChargePage'];
export type ChargeCreatePayload = components['schemas']['ChargeCreate'];
export type ChargeUpdatePayload = components['schemas']['ChargeUpdate'];
export type CancelPayload = components['schemas']['CancelRequest'];

export const MANUAL_CHARGE_TYPES = ['late_fee', 'other'] as const;
export type ManualChargeType = (typeof MANUAL_CHARGE_TYPES)[number];

export const CHARGE_TYPE_LABELS: Record<ChargeType, string> = {
  rent: 'Rent',
  electricity: 'Electricity',
  water: 'Water',
  municipal: 'Municipal',
  late_fee: 'Late Fee',
  other: 'Other Charge',
};

export const CHARGE_SOURCE_LABELS: Record<ChargeSource, string> = {
  system: 'System Rent',
  manual: 'Manual',
  bill: 'Utility Bill',
};

export const addChargeFormSchema = z.object({
  tenancy_id: z.string().trim().min(1, 'Select a tenancy'),
  type: z.enum(MANUAL_CHARGE_TYPES),
  label: z
    .string()
    .trim()
    .min(1, 'Enter a charge label')
    .max(200, 'Label must be 200 characters or fewer'),
  amount_paise: z
    .number({ invalid_type_error: 'Enter charge amount' })
    .int('Amount must be in whole paise')
    .positive('Amount must be greater than ₹0'),
  due_date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a valid due date'),
  notes: z
    .string()
    .trim()
    .max(2000, 'Notes must be 2000 characters or fewer')
    .optional()
    .default(''),
});

export type AddChargeFormValues = z.infer<typeof addChargeFormSchema>;

export const editChargeFormSchema = z.object({
  label: z
    .string()
    .trim()
    .min(1, 'Enter a charge label')
    .max(200, 'Label must be 200 characters or fewer'),
  amount_paise: z
    .number({ invalid_type_error: 'Enter charge amount' })
    .int('Amount must be in whole paise')
    .positive('Amount must be greater than ₹0'),
  due_date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a valid due date'),
  notes: z
    .string()
    .trim()
    .max(2000, 'Notes must be 2000 characters or fewer')
    .optional()
    .default(''),
});

export type EditChargeFormValues = z.infer<typeof editChargeFormSchema>;

export const cancelReasonSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1, 'Reason is required to cancel')
    .max(500, 'Reason must be 500 characters or fewer'),
});

export type CancelReasonValues = z.infer<typeof cancelReasonSchema>;

export function getChargeChipState(charge: ChargeOut): {
  status: 'paid' | 'partial' | 'due' | 'overdue' | 'vacant';
  label?: string;
} {
  if (charge.status === 'cancelled') {
    return { status: 'vacant', label: 'Cancelled' };
  }
  if (charge.status === 'paid') {
    return { status: 'paid', label: 'Paid' };
  }
  if (charge.is_overdue) {
    return {
      status: 'overdue',
      label: charge.status === 'partial' ? 'Partial · Overdue' : 'Overdue',
    };
  }
  if (charge.status === 'partial') {
    return { status: 'partial', label: 'Partial' };
  }
  return { status: 'due', label: 'Due' };
}
