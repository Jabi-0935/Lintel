import { z } from 'zod';

export const ID_PROOF_TYPES = [
  'aadhaar',
  'pan',
  'passport',
  'driving_license',
  'voter_id',
  'other',
] as const;

export type TenantIdProofOption = (typeof ID_PROOF_TYPES)[number];

export type IdProofType =
  | TenantIdProofOption
  | 'agreement'
  | 'police_verification'
  | 'bill'
  | 'payment_proof'
  | 'receipt'
  | 'photo';

export const ID_PROOF_TYPE_LABELS: Record<IdProofType, string> = {
  aadhaar: 'Aadhaar',
  pan: 'PAN',
  passport: 'Passport',
  driving_license: 'Driving License',
  voter_id: 'Voter ID',
  agreement: 'Agreement',
  police_verification: 'Police Verification',
  bill: 'Bill',
  payment_proof: 'Payment Proof',
  receipt: 'Receipt',
  photo: 'Photo',
  other: 'Other ID',
};

export interface EmergencyContact {
  name: string;
  phone: string;
  relation: string;
}

export interface TenantOut {
  id: string;
  owner_id: string;
  full_name: string;
  phone: string;
  alt_phone?: string | null;
  email?: string | null;
  permanent_address?: string | null;
  occupation?: string | null;
  emergency_contact?: EmergencyContact | null;
  id_proof_type?: IdProofType | null;
  id_number?: string | null;
  notes?: string | null;
  user_id?: string | null;
  archived_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface TenantCreatePayload {
  full_name: string;
  phone: string;
  alt_phone?: string | null;
  email?: string | null;
  permanent_address?: string | null;
  occupation?: string | null;
  emergency_contact?: EmergencyContact | null;
  id_proof_type?: IdProofType | null;
  id_number?: string | null;
  notes?: string | null;
}

export type TenantUpdatePayload = Partial<TenantCreatePayload>;

export const tenantFormSchema = z
  .object({
    full_name: z
      .string()
      .trim()
      .min(1, 'Enter the tenant full name')
      .max(120, 'Name must be 120 characters or fewer'),
    phone: z
      .string()
      .trim()
      .min(7, 'Enter a valid phone number')
      .max(32, 'Phone number must be 32 characters or fewer'),
    alt_phone: z
      .string()
      .trim()
      .max(32, 'Alternate phone must be 32 characters or fewer')
      .optional()
      .default(''),
    email: z
      .string()
      .trim()
      .refine(
        (v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
        'Enter a valid email address'
      )
      .optional()
      .default(''),
    occupation: z
      .string()
      .trim()
      .max(120, 'Occupation must be 120 characters or fewer')
      .optional()
      .default(''),
    permanent_address: z
      .string()
      .trim()
      .max(500, 'Address must be 500 characters or fewer')
      .optional()
      .default(''),
    id_proof_type: z.enum(['', ...ID_PROOF_TYPES]).default(''),
    id_number: z
      .string()
      .trim()
      .max(64, 'ID number must be 64 characters or fewer')
      .optional()
      .default(''),
    emergency_name: z
      .string()
      .trim()
      .max(120, 'Contact name must be 120 characters or fewer')
      .optional()
      .default(''),
    emergency_phone: z
      .string()
      .trim()
      .max(32, 'Contact phone must be 32 characters or fewer')
      .optional()
      .default(''),
    emergency_relation: z
      .string()
      .trim()
      .max(64, 'Relation must be 64 characters or fewer')
      .optional()
      .default(''),
    notes: z
      .string()
      .trim()
      .max(2000, 'Notes must be 2000 characters or fewer')
      .optional()
      .default(''),
  })
  .superRefine((values, ctx) => {
    const hasAnyEmergency =
      Boolean(values.emergency_name.trim()) ||
      Boolean(values.emergency_phone.trim()) ||
      Boolean(values.emergency_relation.trim());

    if (hasAnyEmergency) {
      if (!values.emergency_name.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['emergency_name'],
          message: 'Enter emergency contact name',
        });
      }
      if (!values.emergency_phone.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['emergency_phone'],
          message: 'Enter emergency contact phone',
        });
      }
      if (!values.emergency_relation.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['emergency_relation'],
          message: 'Enter relation (e.g. Mother, Spouse)',
        });
      }
    }
  });

export type TenantFormValues = z.infer<typeof tenantFormSchema>;

export function serializeTenantPayload(values: TenantFormValues): TenantCreatePayload {
  const hasEmergency =
    Boolean(values.emergency_name.trim()) &&
    Boolean(values.emergency_phone.trim()) &&
    Boolean(values.emergency_relation.trim());

  return {
    full_name: values.full_name.trim(),
    phone: values.phone.trim(),
    alt_phone: values.alt_phone.trim() || null,
    email: values.email.trim().toLowerCase() || null,
    occupation: values.occupation.trim() || null,
    permanent_address: values.permanent_address.trim() || null,
    id_proof_type: values.id_proof_type ? values.id_proof_type : null,
    id_number: values.id_number.trim() || null,
    emergency_contact: hasEmergency
      ? {
          name: values.emergency_name.trim(),
          phone: values.emergency_phone.trim(),
          relation: values.emergency_relation.trim(),
        }
      : null,
    notes: values.notes.trim() || null,
  };
}

export function formatTelHref(phone: string): string {
  const cleaned = phone.replace(/[^\d+]/g, '');
  return `tel:${cleaned || phone}`;
}

export function formatWhatsAppHref(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  const normalized = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${normalized}`;
}

export function maskIdDisplay(idNumber: string | null | undefined): string {
  if (!idNumber) return '—';
  const trimmed = idNumber.trim();
  if (trimmed.length <= 4) return `••••${trimmed}`;
  return `•••• •••• ${trimmed.slice(-4)}`;
}
