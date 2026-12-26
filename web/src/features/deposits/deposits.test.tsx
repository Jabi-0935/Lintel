import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { http } from 'msw';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import type { UserOut } from '@/api';
import { ToastProvider } from '@/components/Toast';
import { resetLedgerMocks } from '@/features/ledger/mockStore';
import { mockErrorJson } from '@/features/properties/mocks';
import { mockTenancyStore, resetTenanciesMocks } from '@/features/tenants/mocks';
import { AuthProvider } from '@/lib/auth';
import { createQueryClient } from '@/lib/queryClient';
import { ThemeProvider } from '@/lib/theme';
import { server } from '@/mocks/server';
import { DepositCard } from './DepositCard';
import { DepositSheet } from './DepositSheet';
import { TenancyDetailWithSettlementPage } from './TenancyDetailWithSettlementPage';
import type { TenancyWithSettlement } from './schemas';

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

function renderDepositsApp(
  initialPath = '/tenancies/ten_1a_active',
  options?: {
    theme?: 'light' | 'dark';
    renderDocumentsSlot?: (t: TenancyWithSettlement) => React.ReactNode;
    renderLedgerSlot?: (t: TenancyWithSettlement) => React.ReactNode;
  }
) {
  const qc = createQueryClient();
  return render(
    <ThemeProvider defaultTheme={options?.theme ?? 'light'}>
      <QueryClientProvider client={qc}>
        <AuthProvider initialUser={MOCK_OWNER} skipBootstrap>
          <ToastProvider>
            <MemoryRouter initialEntries={[initialPath]}>
              <Routes>
                <Route
                  path="/tenancies/:id"
                  element={
                    <TenancyDetailWithSettlementPage
                      slots={{
                        renderDocumentsSlot: options?.renderDocumentsSlot,
                        renderLedgerSlot: options?.renderLedgerSlot,
                      }}
                    />
                  }
                />
                <Route
                  path="/tenancies/:id/move-out"
                  element={<div data-testid="move-out-route">Move-out Wizard</div>}
                />
                <Route
                  path="/tenancies/:id/settlement"
                  element={<div data-testid="settlement-summary-route">Settlement Summary</div>}
                />
                <Route
                  path="/tenancies/:id/ledger"
                  element={<div data-testid="ledger-route">Full Ledger</div>}
                />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

describe('Deposits feature', () => {
  beforeEach(() => {
    resetTenanciesMocks();
    resetLedgerMocks();
  });

  it('renders DepositCard in TenancyDetailWithSettlementPage, forwards slots, and marks deposit received', async () => {
    const user = userEvent.setup();
    const { container } = renderDepositsApp('/tenancies/ten_1a_active', {
      theme: 'light',
      renderDocumentsSlot: (t) => <div data-testid="forwarded-docs-slot">Docs {t.id}</div>,
    });

    expect(await screen.findByText('Security Deposit')).toBeInTheDocument();
    expect(screen.getByText('Rent Ledger & Balance')).toBeInTheDocument();
    expect(screen.getByTestId('forwarded-docs-slot')).toHaveTextContent('Docs ten_1a_active');

    // Initial state for ten_1a_active: expected ₹54,000, received ₹0
    const depositCard = screen
      .getByText('Security Deposit')
      .closest('[data-slot="tenancy-deposit"]');
    expect(depositCard).not.toBeNull();
    const cardScope = within(depositCard as HTMLElement);
    expect(cardScope.getAllByText('Expected').length).toBeGreaterThanOrEqual(1);
    expect(cardScope.getByText('₹54,000')).toBeInTheDocument();
    expect(cardScope.getByText('₹0')).toBeInTheDocument();
    expect(cardScope.getByRole('link', { name: /start move-out settlement/i })).toHaveAttribute(
      'href',
      '/tenancies/ten_1a_active/move-out'
    );

    // Open Mark Deposit Received sheet and submit
    await user.click(screen.getByRole('button', { name: /mark deposit received/i }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();

    const dateInput = screen.getByLabelText(/received on/i);
    fireEvent.change(dateInput, { target: { value: '2025-10-03' } });

    const notesInput = screen.getByLabelText(/notes/i);
    await user.clear(notesInput);
    await user.type(notesInput, 'IMPS ref #992104');

    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([]);

    await user.click(screen.getByRole('button', { name: /save deposit/i }));

    await waitFor(() => {
      expect(screen.getByText('Received', { selector: 'span' })).toBeInTheDocument();
    });
    expect(screen.getByText(/imps ref #992104/i)).toBeInTheDocument();
  });

  it('shows deposit_already_settled error cleanly when server rejects update', async () => {
    const user = userEvent.setup();
    server.use(
      http.put('*/api/v1/tenancies/:id/deposit', () =>
        mockErrorJson(409, 'deposit_already_settled', 'Tenancy has already been settled.')
      )
    );

    const tenancy = mockTenancyStore.tenancies.find((t) => t.id === 'ten_1a_active')!;
    const qc = createQueryClient();
    render(
      <ThemeProvider defaultTheme="light">
        <QueryClientProvider client={qc}>
          <AuthProvider initialUser={MOCK_OWNER} skipBootstrap>
            <ToastProvider>
              <MemoryRouter>
                <DepositSheet open onOpenChange={() => undefined} tenancy={tenancy} />
              </MemoryRouter>
            </ToastProvider>
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>
    );

    await user.click(screen.getByRole('button', { name: /save deposit/i }));
    expect(
      await screen.findByText(
        /this tenancy has already been settled\. security deposit is read-only/i
      )
    ).toBeInTheDocument();
  });

  it('renders read-only DepositCard with settlement summary link after settlement in dark mode', async () => {
    const settledTenancy: TenancyWithSettlement = {
      ...mockTenancyStore.tenancies[1]!,
      status: 'ended',
      end_date: '2026-03-18',
      settlement: {
        deductions: [{ reason: 'Painting', amount_paise: 300000 }],
        applied_to_dues_paise: 0,
        refund_paise: 5250000,
        refunded_on: '2026-03-18',
        mode: 'bank_transfer',
        settled_at: '2026-03-18T12:00:00Z',
        notes: null,
      },
    };

    const qc = createQueryClient();
    const { container } = render(
      <ThemeProvider defaultTheme="dark">
        <QueryClientProvider client={qc}>
          <AuthProvider initialUser={MOCK_OWNER} skipBootstrap>
            <ToastProvider>
              <MemoryRouter>
                <DepositCard tenancy={settledTenancy} />
              </MemoryRouter>
            </ToastProvider>
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>
    );

    expect(screen.getByText(/settled · read-only/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /set \/ mark received \(disabled after settlement\)/i })
    ).toBeDisabled();
    expect(
      screen.queryByRole('link', { name: /start move-out settlement/i })
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /view settlement summary/i })).toHaveAttribute(
      'href',
      `/tenancies/${settledTenancy.id}/settlement`
    );

    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([]);
  });
});
