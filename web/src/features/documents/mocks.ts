import { http, HttpResponse } from 'msw';
import { mockLedgerStore } from '@/features/ledger/mockStore';
import { mockErrorJson, mockPortfolioStore, paginateMockItems } from '@/features/properties/mocks';
import { mockTenancyStore } from '@/features/tenants/mocks';
import {
  RECOMMENDED_KYC_CATEGORIES,
  type ChecklistItem,
  type ConfirmDocumentRequest,
  type DocCategory,
  type DocRefKind,
  type DocumentOut,
  type DownloadUrlResponse,
  type TenantDocumentChecklistResponse,
  type UploadUrlRequest,
  type UploadUrlResponse,
} from './schemas';

const BASE = '*/api/v1';
const OWNER_ID = '507f1f77bcf86cd799439011';
const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'application/pdf']);

// Minimal 1x1 valid PNG bytes for mock image preview responses
const TINY_PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

const TINY_PDF_TEXT =
  '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\nxref\n0 3\n0000000000 65535 f \ntrailer << /Size 3 /Root 1 0 R >>\nstartxref\n109\n%%EOF';

const INITIAL_DOCUMENTS: DocumentOut[] = [
  {
    id: 'doc_aarav_aadhaar',
    ref: { kind: 'tenant', id: 'tenant_aarav' },
    category: 'aadhaar',
    file_name: 'aadhaar_aarav_mehta.jpg',
    content_type: 'image/jpeg',
    size_bytes: 1_240_000,
    uploaded_by: OWNER_ID,
    note: 'Front & back merged',
    created_at: '2025-10-03T10:15:00Z',
    updated_at: '2025-10-03T10:15:00Z',
    archived_at: null,
  },
  {
    id: 'doc_aarav_agreement',
    ref: { kind: 'tenant', id: 'tenant_aarav' },
    category: 'agreement',
    file_name: 'signed_kyc_lease_aarav.pdf',
    content_type: 'application/pdf',
    size_bytes: 2_410_000,
    uploaded_by: OWNER_ID,
    note: '11-month notarized copy',
    created_at: '2025-10-03T10:20:00Z',
    updated_at: '2025-10-03T10:20:00Z',
    archived_at: null,
  },
  {
    id: 'doc_1a_agreement',
    ref: { kind: 'tenancy', id: 'ten_1a_active' },
    category: 'agreement',
    file_name: 'Rental_Agreement_Flat1A_2025.pdf',
    content_type: 'application/pdf',
    size_bytes: 2_450_000,
    uploaded_by: OWNER_ID,
    note: 'Registered for 11 months · Sunrise Flat 1A',
    created_at: '2025-10-03T11:00:00Z',
    updated_at: '2025-10-03T11:00:00Z',
    archived_at: null,
  },
  {
    id: 'doc_sunrise_water_bill',
    ref: { kind: 'bill', id: 'bill_sunrise_water' },
    category: 'bill',
    file_name: 'BWSSB_Water_Bill_Mar2026.pdf',
    content_type: 'application/pdf',
    size_bytes: 640_000,
    uploaded_by: OWNER_ID,
    note: 'Sump water meter statement',
    created_at: '2026-03-02T09:30:00Z',
    updated_at: '2026-03-02T09:30:00Z',
    archived_at: null,
  },
  {
    id: 'doc_pay_1a_feb',
    ref: { kind: 'payment', id: 'pay_1a_feb_upi' },
    category: 'payment_proof',
    file_name: 'UPI_Receipt_99421.png',
    content_type: 'image/png',
    size_bytes: 420_000,
    uploaded_by: OWNER_ID,
    note: 'GPay confirmation screenshot',
    created_at: '2026-02-05T14:10:00Z',
    updated_at: '2026-02-05T14:10:00Z',
    archived_at: null,
  },
  {
    id: 'doc_unit_1a_photo',
    ref: { kind: 'unit', id: 'unit_sunrise_1a' },
    category: 'photo',
    file_name: 'Flat1A_LivingRoom_Checkin.jpg',
    content_type: 'image/jpeg',
    size_bytes: 1_680_000,
    uploaded_by: OWNER_ID,
    note: 'Move-in condition photo',
    created_at: '2025-10-02T16:00:00Z',
    updated_at: '2025-10-02T16:00:00Z',
    archived_at: null,
  },
  {
    id: 'doc_prop_sunrise_tax',
    ref: { kind: 'property', id: 'prop_sunrise_01' },
    category: 'other',
    file_name: 'BBMP_Khata_SunriseApts.pdf',
    content_type: 'application/pdf',
    size_bytes: 890_000,
    uploaded_by: OWNER_ID,
    note: 'Property ownership & tax extract',
    created_at: '2026-01-06T08:45:00Z',
    updated_at: '2026-01-06T08:45:00Z',
    archived_at: null,
  },
];

interface PendingUpload {
  storageKey: string;
  contentType: string;
  sizeBytes: number;
  uploaded: boolean;
}

export interface MockDocumentsStore {
  documents: DocumentOut[];
  pendingUploads: Map<string, PendingUpload>;
  seq: number;
  downloadSeq: number;
}

function cloneDocuments(): DocumentOut[] {
  return INITIAL_DOCUMENTS.map((d) => ({
    ...d,
    ref: { ...d.ref },
  }));
}

export const mockDocumentsStore: MockDocumentsStore = {
  documents: cloneDocuments(),
  pendingUploads: new Map(),
  seq: 100,
  downloadSeq: 1,
};

export function resetDocumentsMocks(): void {
  mockDocumentsStore.documents = cloneDocuments();
  mockDocumentsStore.pendingUploads.clear();
  mockDocumentsStore.seq = 100;
  mockDocumentsStore.downloadSeq = 1;
}

export function clearDocumentsMocksForEmptyTest(): void {
  mockDocumentsStore.documents = [];
  mockDocumentsStore.pendingUploads.clear();
}

function extForContentType(contentType: string): string {
  if (contentType === 'image/png') return 'png';
  if (contentType === 'application/pdf') return 'pdf';
  return 'jpg';
}

function verifyMockRefExists(kind: DocRefKind, id: string): boolean {
  if (!id) return false;
  switch (kind) {
    case 'tenant':
      return mockTenancyStore.tenants.some((t) => t.id === id);
    case 'tenancy':
      return mockTenancyStore.tenancies.some((t) => t.id === id);
    case 'property':
      return mockPortfolioStore.properties.some((p) => p.id === id);
    case 'unit':
      return mockPortfolioStore.units.some((u) => u.id === id);
    case 'payment':
      return mockLedgerStore.payments.some((p) => p.id === id);
    case 'bill':
      // Bills are stored in bills/mocks; allow known seeded or mock bill IDs cleanly
      return id.startsWith('bill_');
    default:
      return false;
  }
}

export const documentsHandlers = [
  http.post(`${BASE}/documents/upload-url`, async ({ request }) => {
    const body = (await request.json()) as UploadUrlRequest;
    const normalizedType = body.content_type.split(';', 1)[0]?.trim().toLowerCase() ?? '';

    if (!ALLOWED_TYPES.has(normalizedType)) {
      return mockErrorJson(
        422,
        'file_type_not_allowed',
        'Only JPEG, PNG, and PDF files are allowed',
        { content_type: normalizedType }
      );
    }

    if (body.size_bytes <= 0) {
      return mockErrorJson(422, 'validation_error', 'File size must be greater than 0 bytes', {
        field: 'size_bytes',
      });
    }

    if (body.size_bytes > MAX_BYTES) {
      return mockErrorJson(
        422,
        'file_too_large',
        `File exceeds maximum allowed size of ${MAX_BYTES} bytes`,
        { max_bytes: MAX_BYTES, size_bytes: body.size_bytes }
      );
    }

    if (!verifyMockRefExists(body.ref.kind, body.ref.id)) {
      return mockErrorJson(404, 'not_found', `Referenced ${body.ref.kind} not found`);
    }

    mockDocumentsStore.seq += 1;
    const ext = extForContentType(normalizedType);
    const storageKey = `owners/${OWNER_ID}/${body.ref.kind}/${body.ref.id}/doc${mockDocumentsStore.seq}.${ext}`;
    const uploadUrl = `https://mock-storage.local/upload/${encodeURIComponent(storageKey)}`;

    mockDocumentsStore.pendingUploads.set(storageKey, {
      storageKey,
      contentType: normalizedType,
      sizeBytes: body.size_bytes,
      uploaded: false,
    });

    const resp: UploadUrlResponse = {
      upload_url: uploadUrl,
      storage_key: storageKey,
      headers: {
        'Content-Type': normalizedType,
      },
      expires_in: 300,
    };

    return HttpResponse.json(resp);
  }),

  http.put('https://mock-storage.local/upload/*', ({ request }) => {
    const url = new URL(request.url);
    const encodedKey = url.pathname.replace(/^\/upload\//, '');
    const storageKey = decodeURIComponent(encodedKey);
    const pending = mockDocumentsStore.pendingUploads.get(storageKey);
    if (pending) {
      pending.uploaded = true;
    }
    return new HttpResponse(null, { status: 200 });
  }),

  http.post(`${BASE}/documents`, async ({ request }) => {
    const body = (await request.json()) as ConfirmDocumentRequest;
    const pending = mockDocumentsStore.pendingUploads.get(body.storage_key);
    if (!pending || !pending.uploaded) {
      return mockErrorJson(404, 'upload_not_found', 'Uploaded object not found in storage');
    }

    mockDocumentsStore.seq += 1;
    const now = new Date().toISOString();
    const created: DocumentOut = {
      id: `doc_mock_${mockDocumentsStore.seq}`,
      ref: { kind: body.ref.kind, id: body.ref.id },
      category: body.category,
      file_name: body.file_name,
      content_type: body.content_type,
      size_bytes: body.size_bytes,
      uploaded_by: OWNER_ID,
      note: body.note ?? null,
      created_at: now,
      updated_at: now,
      archived_at: null,
    };

    mockDocumentsStore.pendingUploads.delete(body.storage_key);
    mockDocumentsStore.documents.unshift(created);
    return HttpResponse.json(created, { status: 201 });
  }),

  http.get(`${BASE}/documents`, ({ request }) => {
    const url = new URL(request.url);
    const refKind = url.searchParams.get('ref_kind') as DocRefKind | null;
    const refId = url.searchParams.get('ref_id');
    const category = url.searchParams.get('category') as DocCategory | null;
    const includeArchived = url.searchParams.get('include_archived') === 'true';
    const cursor = url.searchParams.get('cursor');
    const limitParam = url.searchParams.get('limit');

    const filtered = mockDocumentsStore.documents
      .filter((doc) => {
        if (!includeArchived && doc.archived_at) return false;
        if (refKind && doc.ref.kind !== refKind) return false;
        if (refId && doc.ref.id !== refId) return false;
        if (category && doc.category !== category) return false;
        return true;
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));

    return HttpResponse.json(paginateMockItems(filtered, cursor, limitParam));
  }),

  http.get(`${BASE}/documents/:id/download-url`, ({ params }) => {
    const id = String(params.id);
    const doc = mockDocumentsStore.documents.find((d) => d.id === id);
    if (!doc) {
      return mockErrorJson(404, 'not_found', 'Document not found');
    }

    mockDocumentsStore.downloadSeq += 1;
    const ext = extForContentType(doc.content_type);
    const resp: DownloadUrlResponse = {
      download_url: `https://mock-storage.local/download/${encodeURIComponent(doc.id)}?v=${mockDocumentsStore.downloadSeq}&ext=${ext}`,
      expires_in: 300,
      file_name: doc.file_name,
      content_type: doc.content_type,
    };
    return HttpResponse.json(resp);
  }),

  http.get('https://mock-storage.local/download/:id', ({ params }) => {
    const id = decodeURIComponent(String(params.id));
    const doc = mockDocumentsStore.documents.find((d) => d.id === id);
    if (!doc) {
      return new HttpResponse('Not Found', { status: 404 });
    }
    if (doc.content_type === 'application/pdf') {
      return new HttpResponse(TINY_PDF_TEXT, {
        status: 200,
        headers: { 'Content-Type': 'application/pdf' },
      });
    }
    return new HttpResponse(TINY_PNG_BYTES, {
      status: 200,
      headers: { 'Content-Type': doc.content_type || 'image/png' },
    });
  }),

  http.post(`${BASE}/documents/:id/archive`, ({ params }) => {
    const id = String(params.id);
    const doc = mockDocumentsStore.documents.find((d) => d.id === id);
    if (!doc) {
      return mockErrorJson(404, 'not_found', 'Document not found');
    }
    const now = new Date().toISOString();
    if (!doc.archived_at) {
      doc.archived_at = now;
      doc.updated_at = now;
    }
    return HttpResponse.json(doc);
  }),

  http.get(`${BASE}/tenants/:id/document-checklist`, ({ params }) => {
    const tenantId = String(params.id);
    const tenant = mockTenancyStore.tenants.find((t) => t.id === tenantId);
    if (!tenant) {
      return mockErrorJson(404, 'not_found', 'Referenced tenant not found');
    }

    const docs = mockDocumentsStore.documents
      .filter((d) => !d.archived_at && d.ref.kind === 'tenant' && d.ref.id === tenantId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    const recommended: ChecklistItem[] = [];
    const missingCategories: DocCategory[] = [];

    for (const category of RECOMMENDED_KYC_CATEGORIES) {
      const catDocs = docs.filter((d) => d.category === category);
      const present = catDocs.length > 0;
      if (!present) {
        missingCategories.push(category);
      }
      recommended.push({
        category,
        present,
        documents: catDocs,
      });
    }

    const resp: TenantDocumentChecklistResponse = {
      tenant_id: tenantId,
      recommended,
      missing_categories: missingCategories,
      complete: missingCategories.length === 0,
    };

    return HttpResponse.json(resp);
  }),
];
