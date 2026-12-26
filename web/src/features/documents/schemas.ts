import type { components } from '@/api';
import type { BadgeTone } from '@/components/ui/Badge';

export type DocumentOut = components['schemas']['DocumentRead'];
export type DocumentPage = components['schemas']['CursorPage_DocumentRead_'];
export type DocRefSchema = components['schemas']['DocRefSchema'];
export type DocRefKind = DocRefSchema['kind'];
export type DocCategory = DocumentOut['category'];
export type UploadUrlRequest = components['schemas']['UploadUrlRequest'];
export type UploadUrlResponse = components['schemas']['UploadUrlResponse'];
export type ConfirmDocumentRequest = components['schemas']['ConfirmDocumentRequest'];
export type DownloadUrlResponse = components['schemas']['DownloadUrlResponse'];
export type ChecklistItem = components['schemas']['ChecklistItem'];
export type TenantDocumentChecklistResponse =
  components['schemas']['TenantDocumentChecklistResponse'];

export const DOC_CATEGORIES: readonly DocCategory[] = [
  'aadhaar',
  'pan',
  'passport',
  'driving_license',
  'voter_id',
  'agreement',
  'police_verification',
  'bill',
  'payment_proof',
  'receipt',
  'photo',
  'other',
] as const;

export const DOC_REF_KINDS: readonly DocRefKind[] = [
  'tenant',
  'tenancy',
  'unit',
  'property',
  'bill',
  'payment',
] as const;

export const RECOMMENDED_KYC_CATEGORIES: readonly DocCategory[] = [
  'aadhaar',
  'pan',
  'agreement',
  'police_verification',
] as const;

export const DOC_CATEGORY_LABELS: Record<DocCategory, string> = {
  aadhaar: 'Aadhaar Card',
  pan: 'PAN Card',
  passport: 'Passport',
  driving_license: 'Driving License',
  voter_id: 'Voter ID',
  agreement: 'Rental Agreement',
  police_verification: 'Police Verification',
  bill: 'Utility Bill Copy',
  payment_proof: 'Payment Proof',
  receipt: 'Receipt',
  photo: 'Flat / Property Photo',
  other: 'Other Document',
};

export const DOC_REF_KIND_LABELS: Record<DocRefKind, string> = {
  tenant: 'Tenant',
  tenancy: 'Tenancy',
  unit: 'Flat',
  property: 'Property',
  bill: 'Utility Bill',
  payment: 'Payment',
};

export const KYC_CATEGORY_HINTS: Partial<Record<DocCategory, string>> = {
  aadhaar: 'Primary government identity proof',
  pan: 'Recommended identity & tax proof',
  agreement: 'Signed 11-month / lease agreement',
  police_verification: 'Recommended local compliance',
};

export const DEFAULT_CATEGORY_BY_REF_KIND: Record<DocRefKind, DocCategory> = {
  tenant: 'aadhaar',
  tenancy: 'agreement',
  unit: 'photo',
  property: 'other',
  bill: 'bill',
  payment: 'payment_proof',
};

export function getFileTypeLabel(contentType: string): string {
  const normalized = contentType.trim().toLowerCase();
  if (normalized === 'application/pdf') return 'PDF';
  if (normalized === 'image/png') return 'PNG';
  if (normalized === 'image/jpeg' || normalized === 'image/jpg') return 'JPG';
  return 'FILE';
}

export function isImageContentType(contentType: string): boolean {
  return contentType.trim().toLowerCase().startsWith('image/');
}

export function isPdfContentType(contentType: string): boolean {
  return contentType.trim().toLowerCase() === 'application/pdf';
}

export function getCategoryBadgeTone(category: DocCategory): BadgeTone {
  switch (category) {
    case 'aadhaar':
    case 'pan':
    case 'passport':
    case 'driving_license':
    case 'voter_id':
    case 'police_verification':
      return 'success';
    case 'agreement':
      return 'primary';
    case 'bill':
      return 'warning';
    default:
      return 'neutral';
  }
}
