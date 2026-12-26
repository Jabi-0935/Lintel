import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { http, HttpResponse } from 'msw';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserOut } from '@/api';
import { ToastProvider } from '@/components/Toast';
import {
  DocumentUploader,
  prepareDocumentForUpload,
  type DocumentRead,
} from '@/components/Uploader';
import { resetBillsMocks } from '@/features/bills/mocks';
import { resetLedgerMocks } from '@/features/ledger/mockStore';
import { PaymentDetailSheet } from '@/features/payments/PaymentDetailSheet';
import { RecordPaymentSheet } from '@/features/payments/RecordPaymentSheet';
import { mockErrorJson, resetPropertiesMocks } from '@/features/properties/mocks';
import { resetTenanciesMocks } from '@/features/tenants/mocks';
import { AuthProvider } from '@/lib/auth';
import { createQueryClient } from '@/lib/queryClient';
import { ThemeProvider } from '@/lib/theme';
import { server } from '@/mocks/server';
import { DocumentsCenterPage } from './DocumentsCenterPage';
import { DocumentViewerSheet } from './DocumentViewerSheet';
import { PaymentDetailProofCard, PaymentProofAttachment } from './PaymentProofAttachment';
import {
  BillDetailWithDocumentsPage,
  BillsListWithDocumentsPage,
  PropertyDetailWithDocumentsPage,
  TenancyDetailWithDocumentsPage,
  TenantDetailWithDocumentsPage,
  UnitDetailWithDocumentsPage,
} from './WrappedPages';
import { clearDocumentsMocksForEmptyTest, mockDocumentsStore, resetDocumentsMocks } from './mocks';

const MOCK_OWNER: UserOut = {
  id: '507f1f77bcf86cd799439011',
  email: 'vikram.rao@example.com',
  name: 'Vikram Rao',
  phone: '+91 98450 12345',
  roles: ['owner'],
  is_active: true,
  created_at: '2026-01-01T09:00:00Z',
  updated_at: '2026-03-01T09:00:00Z',
};

function renderDocsApp(initialPath: string, theme: 'light' | 'dark' = 'light') {
  const qc = createQueryClient();
  return {
    qc,
    ...render(
      <ThemeProvider defaultTheme={theme}>
        <QueryClientProvider client={qc}>
          <AuthProvider initialUser={MOCK_OWNER} skipBootstrap>
            <ToastProvider>
              <MemoryRouter initialEntries={[initialPath]}>
                <Routes>
                  <Route path="/documents" element={<DocumentsCenterPage />} />
                  <Route path="/tenants/:id" element={<TenantDetailWithDocumentsPage />} />
                  <Route path="/tenancies/:id" element={<TenancyDetailWithDocumentsPage />} />
                  <Route path="/bills" element={<BillsListWithDocumentsPage />} />
                  <Route path="/bills/:id" element={<BillDetailWithDocumentsPage />} />
                  <Route path="/properties/:id" element={<PropertyDetailWithDocumentsPage />} />
                  <Route path="/units/:id" element={<UnitDetailWithDocumentsPage />} />
                  <Route
                    path="/tenancies/:id/ledger"
                    element={<div data-testid="tenancy-ledger-route">Ledger</div>}
                  />
                </Routes>
              </MemoryRouter>
            </ToastProvider>
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>
    ),
  };
}

function renderStandalone(ui: React.ReactNode, theme: 'light' | 'dark' = 'light') {
  const qc = createQueryClient();
  return {
    qc,
    ...render(
      <ThemeProvider defaultTheme={theme}>
        <QueryClientProvider client={qc}>
          <AuthProvider initialUser={MOCK_OWNER} skipBootstrap>
            <ToastProvider>
              <MemoryRouter>{ui}</MemoryRouter>
            </ToastProvider>
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>
    ),
  };
}

describe('Documents Uploader & Viewer UI (M7-FE)', () => {
  beforeEach(() => {
    resetPropertiesMocks();
    resetTenanciesMocks();
    resetLedgerMocks();
    resetBillsMocks();
    resetDocumentsMocks();
    if (!URL.createObjectURL) {
      URL.createObjectURL = vi.fn(() => 'blob:mock-preview-url');
    } else {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-preview-url');
    }
    if (!URL.revokeObjectURL) {
      URL.revokeObjectURL = vi.fn();
    } else {
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    }
  });

  it('validates file type and size client-side and downscales large images via canvas', async () => {
    // 1. Disallowed type
    const badFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    await expect(prepareDocumentForUpload(badFile)).rejects.toMatchObject({
      code: 'file_type_not_allowed',
    });

    // 2. Oversized PDF (> 5 MB)
    const bigPdf = new File([new Uint8Array(5 * 1024 * 1024 + 1024)], 'huge.pdf', {
      type: 'application/pdf',
    });
    await expect(prepareDocumentForUpload(bigPdf)).rejects.toMatchObject({
      code: 'file_too_large',
    });

    // 3. Large camera photo (4000x3000) gets downscaled to <= 2000px & JPEG 0.8
    const originalCreateBitmap = globalThis.createImageBitmap;
    const mockClose = vi.fn();
    globalThis.createImageBitmap = vi.fn().mockResolvedValue({
      width: 4000,
      height: 3000,
      close: mockClose,
    });

    const drawImageMock = vi.fn();
    const fillRectMock = vi.fn();
    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillStyle: '#ffffff',
      fillRect: fillRectMock,
      drawImage: drawImageMock,
    } as unknown as CanvasRenderingContext2D);

    const toBlobSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation((cb, type, quality) => {
        expect(type).toBe('image/jpeg');
        expect(quality).toBe(0.8);
        cb(new Blob([new Uint8Array(320_000)], { type: 'image/jpeg' }));
      });

    try {
      const largePhoto = new File([new Uint8Array(6 * 1024 * 1024)], 'camera_photo.png', {
        type: 'image/png',
      });
      const prepared = await prepareDocumentForUpload(largePhoto);
      expect(prepared.wasCompressed).toBe(true);
      expect(prepared.contentType).toBe('image/jpeg');
      expect(prepared.file.name).toBe('camera_photo.jpg');
      expect(prepared.width).toBe(2000);
      expect(prepared.height).toBe(1500);
      expect(prepared.compressedSizeBytes).toBe(320_000);
      expect(drawImageMock).toHaveBeenCalled();
      expect(mockClose).toHaveBeenCalled();
    } finally {
      globalThis.createImageBitmap = originalCreateBitmap;
      getContextSpy.mockRestore();
      toBlobSpy.mockRestore();
    }
  });

  it('uploads via 2-step presigned PUT, handles network failure with retry, and supports validation errors in UI', async () => {
    const user = userEvent.setup();
    const onUploaded = vi.fn<(doc: DocumentRead) => void>();

    let putAttempts = 0;
    server.use(
      http.put(
        'https://mock-storage.local/upload/*',
        () => {
          putAttempts += 1;
          return new HttpResponse(null, { status: 500 });
        },
        { once: true }
      )
    );

    renderStandalone(
      <DocumentUploader
        refKind="tenant"
        refId="tenant_aarav"
        category="pan"
        onUploaded={onUploaded}
      />
    );

    const cameraInput = screen.getByLabelText(/take photo with camera/i);
    expect(cameraInput).toHaveAttribute('capture', 'environment');

    // First try an invalid file type
    const badFile = new File(['bad'], 'malware.exe', { type: 'application/x-msdownload' });
    fireEvent.change(cameraInput, { target: { files: [badFile] } });
    expect(
      await screen.findByText(/only jpg, png, and pdf files are accepted/i)
    ).toBeInTheDocument();

    // Now pick a valid PDF, fail first PUT attempt, then retry and succeed
    const pdfInput = screen.getByLabelText(/pick pdf document/i);
    const validPdf = new File(['%PDF-1.4 test'], 'pan_aarav.pdf', { type: 'application/pdf' });
    fireEvent.change(pdfInput, { target: { files: [validPdf] } });

    expect(await screen.findByRole('button', { name: /retry upload/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /retry upload/i }));

    await waitFor(() => {
      expect(onUploaded).toHaveBeenCalledTimes(1);
    });
    expect(putAttempts).toBe(1);
    expect(onUploaded.mock.calls[0]?.[0]?.file_name).toBe('pan_aarav.pdf');
    expect(await screen.findByText(/pan_aarav\.pdf/i)).toBeInTheDocument();
  });

  it('renders DocumentsCenterPage with filters, search, dark theme, and passes axe', async () => {
    const user = userEvent.setup();
    const { container } = renderDocsApp('/documents', 'dark');

    expect(await screen.findByText('aadhaar_aarav_mehta.jpg')).toBeInTheDocument();
    expect(screen.getByText('Rental_Agreement_Flat1A_2025.pdf')).toBeInTheDocument();
    expect(screen.getByText('BWSSB_Water_Bill_Mar2026.pdf')).toBeInTheDocument();
    expect(screen.getByText('UPI_Receipt_99421.png')).toBeInTheDocument();

    // Filter by Utility Bill ref_kind
    await user.click(screen.getByRole('button', { name: /^utility bill$/i }));
    await waitFor(() => {
      expect(screen.getByText('BWSSB_Water_Bill_Mar2026.pdf')).toBeInTheDocument();
      expect(screen.queryByText('aadhaar_aarav_mehta.jpg')).not.toBeInTheDocument();
    });

    // Reset filter back to All
    await user.click(screen.getByRole('button', { name: /^all$/i }));
    expect(await screen.findByText('aadhaar_aarav_mehta.jpg')).toBeInTheDocument();

    // Search by filename
    await user.type(screen.getByLabelText(/search documents/i), 'UPI_Receipt');
    await waitFor(() => {
      expect(screen.getByText('UPI_Receipt_99421.png')).toBeInTheDocument();
      expect(screen.queryByText('aadhaar_aarav_mehta.jpg')).not.toBeInTheDocument();
    });

    // Clear search
    await user.clear(screen.getByLabelText(/search documents/i));
    expect(await screen.findByText('aadhaar_aarav_mehta.jpg')).toBeInTheDocument();

    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([]);
  });

  it('renders DocumentsCenterPage empty state and error state with retry', async () => {
    clearDocumentsMocksForEmptyTest();
    const emptyView = renderDocsApp('/documents', 'light');
    expect(await screen.findByText(/no documents uploaded yet/i)).toBeInTheDocument();
    emptyView.unmount();

    server.use(
      http.get('*/api/v1/documents', () =>
        mockErrorJson(500, 'server_error', 'Storage service unavailable.')
      )
    );
    renderDocsApp('/documents', 'light');
    expect(
      await screen.findByText(/could not load documents/i, {}, { timeout: 5000 })
    ).toBeInTheDocument();
  });

  it('auto-refetches signed download URL on 403 expiry, supports zoom/pan & PDF view, and archives with confirmation', async () => {
    const user = userEvent.setup();
    let downloadFetchCount = 0;
    let urlIssuanceCount = 0;

    server.use(
      http.get('*/api/v1/documents/:id/download-url', ({ params }) => {
        urlIssuanceCount += 1;
        return HttpResponse.json({
          download_url: `https://mock-storage.local/download/${String(params.id)}?attempt=${urlIssuanceCount}`,
          expires_in: 300,
          file_name: 'aadhaar_aarav_mehta.jpg',
          content_type: 'image/jpeg',
        });
      }),
      http.get('https://mock-storage.local/download/*', () => {
        downloadFetchCount += 1;
        if (downloadFetchCount === 1) {
          return new HttpResponse('Expired', { status: 403 });
        }
        return new HttpResponse(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      })
    );

    const imageDoc = mockDocumentsStore.documents.find((d) => d.id === 'doc_aarav_aadhaar')!;
    const onArchived = vi.fn();

    renderStandalone(
      <DocumentViewerSheet
        open
        onOpenChange={() => undefined}
        document={imageDoc}
        onArchived={onArchived}
      />
    );

    // First fetch returns 403 -> automatic refetch issues attempt=2 -> image renders
    const previewImg = await screen.findByRole('img', { name: 'aadhaar_aarav_mehta.jpg' });
    expect(previewImg).toBeInTheDocument();
    expect(urlIssuanceCount).toBe(2);
    expect(downloadFetchCount).toBe(2);
    expect(screen.getByText(/signed url refreshed/i)).toBeInTheDocument();

    // Zoom in & reset
    await user.click(screen.getByRole('button', { name: /zoom in/i }));
    expect(screen.getByRole('button', { name: /reset zoom/i })).toHaveTextContent('125%');
    await user.click(screen.getByRole('button', { name: /reset zoom/i }));
    expect(screen.getByRole('button', { name: /reset zoom/i })).toHaveTextContent('100%');

    // Archive with confirmation
    await user.click(screen.getByRole('button', { name: /^archive$/i }));
    await user.click(screen.getByRole('button', { name: /confirm archive/i }));

    await waitFor(() => {
      expect(onArchived).toHaveBeenCalledTimes(1);
    });
    expect(
      mockDocumentsStore.documents.find((d) => d.id === 'doc_aarav_aadhaar')?.archived_at
    ).not.toBeNull();

    // PDF viewer renders iframe + Open in new tab
    server.resetHandlers();
    const pdfDoc = mockDocumentsStore.documents.find((d) => d.id === 'doc_1a_agreement')!;
    renderStandalone(<DocumentViewerSheet open onOpenChange={() => undefined} document={pdfDoc} />);
    expect(await screen.findByTitle('Rental_Agreement_Flat1A_2025.pdf')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /open in new tab/i })).toHaveAttribute(
      'target',
      '_blank'
    );
  });

  it('wires TenantDetailWithDocumentsPage with KycChecklistCard + one-tap Upload, and TenancyDetailWithDocumentsPage', async () => {
    const user = userEvent.setup();

    renderDocsApp('/tenants/tenant_aarav');

    expect(await screen.findByText(/kyc completeness · aarav mehta/i)).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument();
    expect(screen.getByText('2 of 4 recommended documents uploaded')).toBeInTheDocument();

    // Click Upload next to missing PAN Card
    const checklistCard = screen
      .getByText(/kyc completeness · aarav mehta/i)
      .closest('.space-y-3\\.5')!;
    const uploadButtons = within(checklistCard as HTMLElement).getAllByRole('button', {
      name: /^upload$/i,
    });
    await user.click(uploadButtons[0]!);

    const dialog = await screen.findByRole('dialog');
    const pdfInput = within(dialog).getByLabelText(/pick pdf document/i);
    const panPdf = new File(['%PDF-1.4 pan'], 'pan_aarav.pdf', { type: 'application/pdf' });
    fireEvent.change(pdfInput, { target: { files: [panPdf] } });

    await waitFor(() => {
      expect(screen.getByText('75%')).toBeInTheDocument();
    });
    expect(screen.getByText('3 of 4 recommended documents uploaded')).toBeInTheDocument();

    // Tenancy detail page shows Agreement & Documents
    renderDocsApp('/tenancies/ten_1a_active');
    expect(await screen.findByText(/agreement & documents/i)).toBeInTheDocument();
    expect(await screen.findByText('Rental_Agreement_Flat1A_2025.pdf')).toBeInTheDocument();
  });

  it('wires Bills, Properties, and Units with Document attachments and DocumentsSection', async () => {
    const user = userEvent.setup();

    // 1. BillDetailWithDocumentsPage shows BillDetailDocumentCard with View button
    const viewBill = renderDocsApp('/bills/bill_sunrise_water');
    expect(await screen.findByText(/BWSSB_Water_Bill_Mar2026\.pdf/i)).toBeInTheDocument();
    viewBill.unmount();

    // 2. BillsListWithDocumentsPage mounts BillDocumentAttachment inside AddBillSheet
    const viewBillsList = renderDocsApp('/bills');
    await user.click(await screen.findByRole('button', { name: /add bill/i }));
    expect(await screen.findByTestId('bill-document-attachment')).toBeInTheDocument();
    viewBillsList.unmount();

    // 3. PropertyDetailWithDocumentsPage & UnitDetailWithDocumentsPage render DocumentsSection
    const viewProp = renderDocsApp('/properties/prop_sunrise_01');
    expect(await screen.findByText('BBMP_Khata_SunriseApts.pdf')).toBeInTheDocument();
    viewProp.unmount();

    const viewUnit = renderDocsApp('/units/unit_sunrise_1a');
    expect(await screen.findByText('Flat1A_LivingRoom_Checkin.jpg')).toBeInTheDocument();
    viewUnit.unmount();
  });

  it('wires RecordPaymentSheet and PaymentDetailSheet proof slots end-to-end', async () => {
    const user = userEvent.setup();

    let recordedProofId: string | null = null;
    server.use(
      http.post('*/api/v1/payments', async ({ request }) => {
        const body = (await request.json()) as { proof_document_id?: string | null };
        recordedProofId = body.proof_document_id ?? null;
        return HttpResponse.json(
          {
            id: 'pay_mock_with_proof',
            owner_id: MOCK_OWNER.id,
            tenancy_id: 'ten_1a_active',
            tenant_id: 'tenant_aarav',
            amount_paise: 1800000,
            paid_on: '2026-03-05',
            mode: 'upi',
            reference: 'UPI-5511',
            notes: null,
            proof_document_id: recordedProofId,
            status: 'confirmed',
            allocations: [],
            unallocated_paise: 0,
            warnings: [],
            is_edited: false,
            last_edited_at: null,
            cancelled_at: null,
            cancel_reason: null,
            unit_name: 'Flat 1A',
            tenant_name: 'Aarav Mehta',
            property_id: 'prop_sunrise_01',
            property_name: 'Sunrise Apartments',
            created_at: '2026-03-05T10:00:00Z',
            updated_at: '2026-03-05T10:00:00Z',
          },
          { status: 201 }
        );
      })
    );

    const originalCreateBitmap = globalThis.createImageBitmap;
    globalThis.createImageBitmap = vi.fn().mockResolvedValue({
      width: 800,
      height: 600,
      close: vi.fn(),
    });

    try {
      const recordView = renderStandalone(
        <RecordPaymentSheet
          open
          onOpenChange={() => undefined}
          tenancyId="ten_1a_active"
          tenancyLabel="Flat 1A · Aarav Mehta"
          outstandingPaise={1800000}
          openCharges={[]}
          renderProofSlot={(props) => <PaymentProofAttachment {...props} />}
        />
      );

      const payDialog = await screen.findByRole('dialog');
      const proofInput = within(payDialog).getByLabelText(/choose image from gallery/i);
      const proofFile = new File([new Uint8Array([137, 80, 78, 71])], 'gpay_proof.png', {
        type: 'image/png',
      });
      fireEvent.change(proofInput, { target: { files: [proofFile] } });

      expect(
        await within(payDialog).findByRole('button', { name: /remove payment proof/i })
      ).toBeInTheDocument();
      expect(within(payDialog).getByText('gpay_proof.png')).toBeInTheDocument();
      await user.click(within(payDialog).getByRole('button', { name: /confirm payment/i }));

      await waitFor(() => {
        expect(recordedProofId).toBeTruthy();
      });
      recordView.unmount();
    } finally {
      globalThis.createImageBitmap = originalCreateBitmap;
    }

    // PaymentDetailSheet with PaymentDetailProofCard displays attached proof
    const detailView = renderStandalone(
      <PaymentDetailSheet
        open
        onOpenChange={() => undefined}
        paymentId="pay_1a_feb_upi"
        renderProofSlot={(payment) => <PaymentDetailProofCard payment={payment} />}
      />
    );
    expect(await screen.findByText(/UPI_Receipt_99421\.png/i)).toBeInTheDocument();
    detailView.unmount();
  });

  it('prefers download-url content_type and file_name for PDF payment proofs and image bill copies, and uses selected propertyId in AddBillSheet uploads', async () => {
    const user = userEvent.setup();

    // 1. Synthetic placeholder says image/png, real download-url returns application/pdf -> PDF iframe renders
    server.use(
      http.get('*/api/v1/documents/doc_pdf_proof_real/download-url', () =>
        HttpResponse.json({
          download_url: 'https://mock-storage.local/download/doc_pdf_proof_real?ext=pdf',
          expires_in: 300,
          file_name: 'Bank_Receipt_Apr2026.pdf',
          content_type: 'application/pdf',
        })
      ),
      http.get(
        'https://mock-storage.local/download/doc_pdf_proof_real',
        () =>
          new HttpResponse('%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF', {
            status: 200,
            headers: { 'Content-Type': 'application/pdf' },
          })
      )
    );

    const placeholderProofDoc = {
      id: 'doc_pdf_proof_real',
      ref: { kind: 'payment' as const, id: 'pay_1a_feb_upi' },
      category: 'payment_proof' as const,
      file_name: 'Payment proof',
      content_type: 'image/png',
      size_bytes: 0,
      uploaded_by: MOCK_OWNER.id,
      note: null,
      created_at: '2026-04-01T10:00:00Z',
      updated_at: '2026-04-01T10:00:00Z',
      archived_at: null,
    };

    const pdfProofView = renderStandalone(
      <DocumentViewerSheet open onOpenChange={() => undefined} document={placeholderProofDoc} />
    );
    expect(await screen.findByTitle('Bank_Receipt_Apr2026.pdf')).toBeInTheDocument();
    pdfProofView.unmount();

    // 2. Synthetic placeholder says application/pdf, real download-url returns image/jpeg -> <img> zoom/pan renders
    server.use(
      http.get('*/api/v1/documents/doc_img_bill_real/download-url', () =>
        HttpResponse.json({
          download_url: 'https://mock-storage.local/download/doc_img_bill_real?ext=jpg',
          expires_in: 300,
          file_name: 'BESCOM_Bill_Photo.jpg',
          content_type: 'image/jpeg',
        })
      ),
      http.get(
        'https://mock-storage.local/download/doc_img_bill_real',
        () =>
          new HttpResponse(new Uint8Array([137, 80, 78, 71]), {
            status: 200,
            headers: { 'Content-Type': 'image/jpeg' },
          })
      )
    );

    const placeholderBillDoc = {
      id: 'doc_img_bill_real',
      ref: { kind: 'bill' as const, id: 'bill_sunrise_water' },
      category: 'bill' as const,
      file_name: 'Attached bill copy',
      content_type: 'application/pdf',
      size_bytes: 0,
      uploaded_by: MOCK_OWNER.id,
      note: null,
      created_at: '2026-04-01T10:00:00Z',
      updated_at: '2026-04-01T10:00:00Z',
      archived_at: null,
    };

    const imgBillView = renderStandalone(
      <DocumentViewerSheet open onOpenChange={() => undefined} document={placeholderBillDoc} />
    );
    expect(await screen.findByRole('img', { name: 'BESCOM_Bill_Photo.jpg' })).toBeInTheDocument();
    imgBillView.unmount();

    // 3. Multi-property AddBillSheet bill copy upload uses selected property (prop_kaveri_02), not properties[0]
    let capturedUploadRef: { kind: string; id: string } | null = null;
    server.use(
      http.post('*/api/v1/documents/upload-url', async ({ request }) => {
        const body = (await request.clone().json()) as { ref: { kind: string; id: string } };
        capturedUploadRef = body.ref;
        return undefined;
      })
    );

    const billsView = renderDocsApp('/bills');
    await user.click(await screen.findByRole('button', { name: /add bill/i }));
    const billDialog = await screen.findByRole('dialog');

    const propSelect = within(billDialog).getByRole('button', { name: /^property$/i });
    await user.click(propSelect);
    await user.click(await screen.findByRole('option', { name: /kaveri villa/i }));

    const pdfInput = within(billDialog).getByLabelText(/pick pdf document/i);
    const kaveriPdf = new File(['%PDF-1.4 kaveri'], 'kaveri_bill.pdf', {
      type: 'application/pdf',
    });
    fireEvent.change(pdfInput, { target: { files: [kaveriPdf] } });

    await waitFor(() => {
      expect(capturedUploadRef).toEqual({ kind: 'property', id: 'prop_kaveri_02' });
    });
    billsView.unmount();
  });
});
