import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { http, HttpResponse } from 'msw';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserOut } from '@/api';
import { ToastProvider } from '@/components/Toast';
import { resetLedgerMocks } from '@/features/ledger/mockStore';
import { mockErrorJson } from '@/features/properties/mocks';
import { resetTenanciesMocks } from '@/features/tenants/mocks';
import { AuthProvider } from '@/lib/auth';
import { createQueryClient } from '@/lib/queryClient';
import { ThemeProvider } from '@/lib/theme';
import { server } from '@/mocks/server';
import { AddBillSheet } from './AddBillSheet';
import { BillDetailPage } from './BillDetailPage';
import { BillsListPage } from './BillsListPage';
import { MoneyTabWithBills } from './MoneyTabWithBills';
import { clearBillsMocksForEmptyTest, resetBillsMocks } from './mocks';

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

function renderBillsApp(initialPath: string, theme: 'light' | 'dark' = 'light') {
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
                  <Route path="/bills" element={<BillsListPage />} />
                  <Route path="/bills/:id" element={<BillDetailPage />} />
                  <Route path="/money" element={<MoneyTabWithBills />} />
                  <Route
                    path="/tenancies/:id/ledger"
                    element={<div data-testid="tenancy-ledger-route">Tenancy Ledger</div>}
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

function renderSheet(ui: React.ReactNode, theme: 'light' | 'dark' = 'light') {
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

describe('Utility Bills feature (M5-FE)', () => {
  beforeEach(() => {
    resetTenanciesMocks();
    resetLedgerMocks();
    resetBillsMocks();
  });

  it('renders BillsListPage grouped by month, filters by type/property, supports pagination, and passes axe', async () => {
    const user = userEvent.setup();
    const { container } = renderBillsApp('/bills');

    expect(await screen.findByText(/water · sunrise apartments/i)).toBeInTheDocument();
    expect(screen.getByText('MARCH 2026')).toBeInTheDocument();
    expect(screen.getByText('FEBRUARY 2026')).toBeInTheDocument();
    expect(screen.getByText(/electricity · flat 1a/i)).toBeInTheDocument();
    expect(screen.getByText(/municipal · kaveri villa/i)).toBeInTheDocument();

    // Filter by Water type
    await user.click(screen.getByRole('button', { name: /^water$/i }));
    await waitFor(() => {
      expect(screen.getByText(/water · sunrise apartments/i)).toBeInTheDocument();
      expect(screen.queryByText(/electricity · flat 1a/i)).not.toBeInTheDocument();
    });

    // Clear filter back to All Types and filter by Property
    await user.click(screen.getByRole('button', { name: /^all types$/i }));
    await user.click(screen.getByRole('button', { name: /filter by property/i }));
    await user.click(await screen.findByRole('option', { name: /kaveri villa/i }));
    await waitFor(() => {
      expect(screen.getByText(/municipal · kaveri villa/i)).toBeInTheDocument();
      expect(screen.queryByText(/water · sunrise apartments/i)).not.toBeInTheDocument();
    });

    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([]);
  });

  it('supports cursor pagination, empty state, error retry, and dark theme on BillsListPage', async () => {
    const user = userEvent.setup();

    // Cursor pagination check
    server.use(
      http.get('*/api/v1/bills', ({ request }) => {
        const url = new URL(request.url);
        const cursor = url.searchParams.get('cursor');
        if (!cursor) {
          return HttpResponse.json({
            items: [
              {
                id: 'bill_page_1',
                owner_id: MOCK_OWNER.id,
                scope: 'unit',
                property_id: 'prop_sunrise_01',
                property_name: 'Sunrise Apartments',
                unit_id: 'unit_sunrise_1a',
                unit_name: 'Flat 1A',
                type: 'electricity',
                period_start: '2026-03-01',
                period_end: '2026-03-31',
                amount_paise: 120000,
                units_consumed: 110,
                bill_number: 'P1-101',
                bill_due_date: '2026-03-20',
                bill_document_id: null,
                split_mode: null,
                charge_tenant: true,
                shares: [],
                owner_absorbed_paise: 0,
                warnings: [],
                notes: null,
                is_edited: false,
                last_edited_at: null,
                cancelled_at: null,
                cancel_reason: null,
                created_at: '2026-03-10T09:00:00Z',
                updated_at: '2026-03-10T09:00:00Z',
              },
            ],
            next_cursor: 'bill_page_1',
          });
        }
        return HttpResponse.json({
          items: [
            {
              id: 'bill_page_2',
              owner_id: MOCK_OWNER.id,
              scope: 'property',
              property_id: 'prop_kaveri_02',
              property_name: 'Kaveri Villa',
              unit_id: null,
              unit_name: null,
              type: 'municipal',
              period_start: '2026-02-01',
              period_end: '2026-02-28',
              amount_paise: 220000,
              units_consumed: null,
              bill_number: 'P2-202',
              bill_due_date: null,
              bill_document_id: null,
              split_mode: 'owner_pays',
              charge_tenant: true,
              shares: [],
              owner_absorbed_paise: 220000,
              warnings: [],
              notes: null,
              is_edited: false,
              last_edited_at: null,
              cancelled_at: null,
              cancel_reason: null,
              created_at: '2026-02-10T09:00:00Z',
              updated_at: '2026-02-10T09:00:00Z',
            },
          ],
          next_cursor: null,
        });
      })
    );

    const { unmount } = renderBillsApp('/bills', 'dark');
    expect(await screen.findByText(/electricity · flat 1a/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /load more bills/i }));
    expect(await screen.findByText(/municipal · kaveri villa/i)).toBeInTheDocument();
    unmount();

    // Empty state
    server.resetHandlers();
    clearBillsMocksForEmptyTest();
    const emptyRender = renderBillsApp('/bills');
    expect(await screen.findByText(/no utility bills yet/i)).toBeInTheDocument();
    emptyRender.unmount();

    // Error state with retry
    server.use(
      http.get('*/api/v1/bills', () =>
        mockErrorJson(500, 'internal_error', 'Bills service temporarily unavailable.')
      )
    );
    renderBillsApp('/bills');
    expect(
      await screen.findByText(/could not load utility bills/i, {}, { timeout: 5000 })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });

  it('completes AddBillSheet unit-scope flow with renderBillDocumentSlot and invalidates queries', async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    let capturedBody: Record<string, unknown> | null = null;

    server.use(
      http.post('*/api/v1/bills', async ({ request }) => {
        capturedBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          {
            id: 'bill_created_unit_1',
            owner_id: MOCK_OWNER.id,
            scope: 'unit',
            property_id: 'prop_sunrise_01',
            property_name: 'Sunrise Apartments',
            unit_id: 'unit_sunrise_1a',
            unit_name: 'Flat 1A',
            type: 'electricity',
            period_start: '2026-03-01',
            period_end: '2026-03-31',
            amount_paise: 155000,
            units_consumed: 152,
            bill_number: 'EL-999',
            bill_due_date: '2026-03-28',
            bill_document_id: 'doc_mock_bill_7',
            split_mode: null,
            charge_tenant: false,
            shares: [],
            owner_absorbed_paise: 155000,
            warnings: ['Owner pays mode selected; entire bill absorbed by owner.'],
            notes: null,
            is_edited: false,
            last_edited_at: null,
            cancelled_at: null,
            cancel_reason: null,
            created_at: '2026-03-15T10:00:00Z',
            updated_at: '2026-03-15T10:00:00Z',
          },
          { status: 201 }
        );
      })
    );

    const { qc } = renderSheet(
      <AddBillSheet
        open
        onOpenChange={vi.fn()}
        defaultScope="unit"
        defaultPropertyId="prop_sunrise_01"
        defaultUnitId="unit_sunrise_1a"
        onSuccess={onSuccess}
        renderBillDocumentSlot={(ctx) => (
          <div data-testid="custom-bill-doc-slot">
            <span>Doc: {ctx.documentId ?? 'none'}</span>
            <button type="button" onClick={() => ctx.onChangeDocumentId('doc_mock_bill_7')}>
              Attach Mock Doc
            </button>
          </div>
        )}
      />
    );

    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    const amountInput = await screen.findByLabelText(/^amount$/i);
    await user.clear(amountInput);
    await user.type(amountInput, '1550');
    await user.type(screen.getByLabelText(/units consumed/i), '152');
    await user.type(screen.getByLabelText(/bill number/i), 'EL-999');

    // Toggle off "Charge active tenant" -> owner absorbs
    await user.click(screen.getByLabelText(/charge active tenant/i));

    // Attach document via reserved slot
    await user.click(screen.getByRole('button', { name: /attach mock doc/i }));
    expect(screen.getByText('Doc: doc_mock_bill_7')).toBeInTheDocument();

    // Advance to Review step (2-step flow for unit scope) — must NOT auto-submit on transition
    await user.click(screen.getByRole('button', { name: /next: review/i }));
    expect(await screen.findByText(/owner pays \(absorbed\)/i)).toBeInTheDocument();
    expect(capturedBody).toBeNull();
    expect(onSuccess).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /save utility bill/i }));

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });

    expect(capturedBody).toMatchObject({
      scope: 'unit',
      property_id: 'prop_sunrise_01',
      unit_id: 'unit_sunrise_1a',
      type: 'electricity',
      amount_paise: 155000,
      units_consumed: 152,
      bill_number: 'EL-999',
      bill_document_id: 'doc_mock_bill_7',
      charge_tenant: false,
    });

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['bills'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['charges'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['ledger'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['dashboard'] });
  });

  it('calls debounced POST /bills/preview-split in property scope across equal, manual (with validation), and owner_pays', async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();

    const { baseElement } = renderSheet(
      <AddBillSheet
        open
        onOpenChange={vi.fn()}
        defaultScope="property"
        defaultPropertyId="prop_sunrise_01"
        onSuccess={onSuccess}
      />
    );

    const amountInput = await screen.findByLabelText(/^amount$/i);
    await user.clear(amountInput);
    await user.type(amountInput, '3600');
    await user.click(screen.getByRole('radio', { name: /water/i }));

    // Step 1 -> Step 2 (Split)
    await user.click(screen.getByRole('button', { name: /next: choose split/i }));

    // Equal mode preview from POST /bills/preview-split
    expect(await screen.findByText(/2 vacant unit\(s\) excluded from split/i)).toBeInTheDocument();
    expect(screen.getByText(/flat 1a · aarav mehta/i)).toBeInTheDocument();
    expect(screen.getByText(/flat 1b · priya nair/i)).toBeInTheDocument();
    expect(screen.getByText(/flat 2a · vacant \(excluded\)/i)).toBeInTheDocument();
    expect(screen.getAllByText('₹1,800').length).toBeGreaterThanOrEqual(2);

    // Switch to Custom (manual) mode -> verify remaining indicator & over-limit validation
    await user.click(screen.getByRole('radio', { name: /^custom$/i }));
    const flat1aInput = await screen.findByLabelText(/share for flat 1a/i);
    const flat1bInput = screen.getByLabelText(/share for flat 1b/i);

    await user.clear(flat1aInput);
    await user.type(flat1aInput, '2000');
    await user.clear(flat1bInput);
    await user.type(flat1bInput, '2000');

    expect(await screen.findByRole('alert')).toHaveTextContent(/exceeds bill total by ₹400/i);
    expect(screen.getByRole('button', { name: /next: review/i })).toBeDisabled();

    // Fix manual shares to 2000 + 1000 = 3000 -> 600 owner absorbed
    await user.clear(flat1bInput);
    await user.type(flat1bInput, '1000');

    await waitFor(() => {
      expect(screen.getByText(/remaining \(owner absorbed\)/i)).toBeInTheDocument();
      expect(screen.getByText('₹600')).toBeInTheDocument();
    });

    // Switch to Owner pays mode
    await user.click(screen.getByRole('radio', { name: /owner pays/i }));
    expect(await screen.findByText(/owner absorbs full bill/i)).toBeInTheDocument();

    // Switch back to Equal mode for final submit
    await user.click(screen.getByRole('radio', { name: /^equal$/i }));
    await waitFor(() => {
      expect(screen.getByText(/flat 1a · aarav mehta/i)).toBeInTheDocument();
    });

    const axeRes = await axe.run(baseElement, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      axeRes.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([]);

    await user.click(screen.getByRole('button', { name: /next: review/i }));
    expect(await screen.findByText(/creates 2 utility charges/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /save & create 2 charges/i }));
    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledWith(
        expect.objectContaining({
          scope: 'property',
          split_mode: 'equal',
          amount_paise: 360000,
        })
      );
    });
  });

  it('renders BillDetailPage with shares, Edited audit history, edit warning, and cancel confirmation', async () => {
    const user = userEvent.setup();
    renderBillsApp('/bills/bill_sunrise_water');

    expect(await screen.findByText(/water bill · mar 2026/i)).toBeInTheDocument();
    expect(screen.getByText(/shares per flat \(owner absorbed: ₹0\)/i)).toBeInTheDocument();
    expect(screen.getByText(/flat 1a · aarav mehta/i)).toBeInTheDocument();
    expect(screen.getByText(/flat 1b · priya nair/i)).toBeInTheDocument();

    // Open Audit History via Edited badge
    await user.click(screen.getByRole('button', { name: /view bill edit history/i }));
    const auditList = await screen.findByTestId('bill-audit-history-list');
    expect(within(auditList).getAllByText('₹3,200').length).toBeGreaterThanOrEqual(1);
    await user.click(screen.getByRole('button', { name: /close sheet/i }));

    // Edit bill flow -> verify "affects 2 tenants" warning & submit
    await user.click(screen.getByRole('button', { name: /edit bill/i }));
    const editAmount = await screen.findByLabelText(/^amount$/i);
    await user.clear(editAmount);
    await user.type(editAmount, '4000');

    await user.click(screen.getByRole('button', { name: /next: choose split/i }));
    await waitFor(() => {
      expect(screen.getAllByText('₹2,000').length).toBeGreaterThanOrEqual(2);
    });
    await user.click(screen.getByRole('button', { name: /next: review/i }));
    expect((await screen.findAllByText(/affects 2 tenants/i)).length).toBeGreaterThanOrEqual(1);

    await user.click(screen.getByRole('button', { name: /save changes \(affects 2 tenants\)/i }));
    await waitFor(() => {
      expect(screen.getByText('₹4,000')).toBeInTheDocument();
    });

    // Cancel bill flow -> verify "affects 2 tenants" confirmation sheet
    await user.click(screen.getByRole('button', { name: /cancel bill \(2 flats\)/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByText(/affects 2 tenants/i).length).toBeGreaterThanOrEqual(1);

    await user.type(
      within(dialog).getByLabelText(/cancellation reason/i),
      'Issued revised invoice'
    );
    await user.click(within(dialog).getByRole('button', { name: /confirm cancel/i }));

    await waitFor(() => {
      expect(screen.getByText(/issued revised invoice/i)).toBeInTheDocument();
      expect(screen.getAllByText('Cancelled').length).toBeGreaterThanOrEqual(1);
    });
  });

  it('MoneyTabWithBills renders Utility bills link and quick Add bill action', async () => {
    renderBillsApp('/money');
    expect(await screen.findByRole('link', { name: /utility bills/i })).toHaveAttribute(
      'href',
      '/bills'
    );
    expect(screen.getByRole('button', { name: /add bill/i })).toBeInTheDocument();
  });
});
