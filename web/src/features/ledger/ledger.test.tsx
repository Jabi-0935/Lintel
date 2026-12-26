import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { http } from 'msw';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import type { UserOut } from '@/api';
import { ToastProvider } from '@/components/Toast';
import { mockErrorJson } from '@/features/properties/mocks';
import { resetTenanciesMocks } from '@/features/tenants/mocks';
import { AuthProvider } from '@/lib/auth';
import { createQueryClient } from '@/lib/queryClient';
import { ThemeProvider } from '@/lib/theme';
import { server } from '@/mocks/server';
import { MoneyTabPage } from './MoneyTabPage';
import { TenancyDetailWithLedgerPage } from './TenancyDetailWithLedgerPage';
import { TenancyLedgerPage } from './TenancyLedgerPage';
import { resetLedgerMocks } from './mockStore';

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

function renderLedgerApp(initialPath: string, theme: 'light' | 'dark' = 'light') {
  const qc = createQueryClient();
  return render(
    <ThemeProvider defaultTheme={theme}>
      <QueryClientProvider client={qc}>
        <AuthProvider initialUser={MOCK_OWNER} skipBootstrap>
          <ToastProvider>
            <MemoryRouter initialEntries={[initialPath]}>
              <Routes>
                <Route path="/money" element={<MoneyTabPage />} />
                <Route path="/tenancies/:id/ledger" element={<TenancyLedgerPage />} />
                <Route
                  path="/tenancies/:id"
                  element={
                    <TenancyDetailWithLedgerPage
                      slots={{
                        renderDepositSlot: (t) => (
                          <div data-testid="forwarded-deposit-slot">Deposit {t.id}</div>
                        ),
                        renderDocumentsSlot: (t) => (
                          <div data-testid="forwarded-documents-slot">Docs {t.id}</div>
                        ),
                      }}
                    />
                  }
                />
                <Route path="/bills" element={<div data-testid="bills-route">Bills Route</div>} />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

describe('Ledger & Money feature', () => {
  beforeEach(() => {
    resetTenanciesMocks();
    resetLedgerMocks();
  });

  it('MoneyTabPage shows Overdue, Due Soon, Paid tabs, Bills link, and <=3 tap Record Payment & Add Late Fee', async () => {
    const user = userEvent.setup();
    const { container } = renderLedgerApp('/money');

    expect(await screen.findByText(/flat 1a · aarav mehta/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /utility bills/i })).toHaveAttribute('href', '/bills');

    // Quick tap "Add late fee" from overdue row (<= 3 taps)
    await user.click(screen.getByRole('button', { name: /add late fee/i }));
    expect(await screen.findByDisplayValue(/late fee — march rent/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^add charge$/i }));

    await waitFor(() => {
      expect(screen.getByText(/late fee — march rent/i)).toBeInTheDocument();
    });

    // Switch tabs to Due Soon and Paid
    await user.click(screen.getByRole('tab', { name: /due soon/i }));
    expect(await screen.findByText(/ground floor · rohan kulkarni/i)).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /paid/i }));
    expect(await screen.findByText(/february rent/i)).toBeInTheDocument();

    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([]);
  });

  it('TenancyLedgerPage displays partial pay, edited payment audit, and clears dues on full payment', async () => {
    const user = userEvent.setup();
    renderLedgerApp('/tenancies/ten_1a_active/ledger');

    // Outstanding balance ₹9,000 (partial ₹9,000 already paid on ₹18,000 March Rent)
    expect(await screen.findByText('March Rent')).toBeInTheDocument();
    expect(screen.getByText(/₹9,000 overdue/i)).toBeInTheDocument();

    // Open audit history from the Edited badge on February payment
    await user.click(screen.getByRole('button', { name: /view payment edit history/i }));
    expect(await screen.findByTestId('audit-history-list')).toBeInTheDocument();
    expect(screen.getByText('₹19,450')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /close sheet/i }));

    // Record remaining ₹9,000 in Cash
    await user.click(screen.getByRole('button', { name: /record payment · ₹9,000/i }));
    await user.click(screen.getByRole('radio', { name: /^cash$/i }));
    await user.click(screen.getByRole('button', { name: /confirm payment · ₹9,000/i }));

    await waitFor(() => {
      expect(screen.getByText(/all dues clear/i)).toBeInTheDocument();
    });
  });

  it('handles overpayment credit consumed by Generate Rent and cancelled charge history', async () => {
    const user = userEvent.setup();
    const { unmount } = renderLedgerApp('/tenancies/ten_1b_active/ledger', 'dark');

    // Priya has ₹5,000 advance credit
    expect(await screen.findByText(/auto-applies to next charge/i)).toBeInTheDocument();
    expect(screen.getByText('₹5,000')).toBeInTheDocument();

    // Generate Rent creates current month ₹18,500 and automatically consumes ₹5,000 credit -> ₹13,500 outstanding
    await user.click(screen.getByRole('button', { name: /generate rent|sync rent/i }));
    await waitFor(
      () => {
        expect(screen.getByText(/remaining ₹13,500/i)).toBeInTheDocument();
      },
      { timeout: 2000 }
    );
    unmount();

    // Rohan has cancelled charge in ledger
    renderLedgerApp('/tenancies/ten_kav_gf/ledger');
    expect(await screen.findByText('Water Tanker Charge')).toBeInTheDocument();
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
  });

  it('TenancyDetailWithLedgerPage injects live TenancyLedgerSlot and forwards deposit/documents slots', async () => {
    renderLedgerApp('/tenancies/ten_1a_active');

    expect(await screen.findByText('Rent Ledger & Balance')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /full ledger/i })).toHaveAttribute(
      'href',
      '/tenancies/ten_1a_active/ledger'
    );
    expect(screen.getByTestId('forwarded-deposit-slot')).toBeInTheDocument();
    expect(screen.getByTestId('forwarded-documents-slot')).toBeInTheDocument();
  });

  it('renders error state with retry when ledger fails to load', async () => {
    server.use(
      http.get('*/api/v1/tenancies/:id/ledger', () =>
        mockErrorJson(500, 'internal_error', 'Database temporarily unavailable.')
      )
    );

    renderLedgerApp('/tenancies/ten_1a_active/ledger');
    expect(
      await screen.findByText(/could not load ledger/i, {}, { timeout: 5000 })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });
});
