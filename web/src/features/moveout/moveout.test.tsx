import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { http, HttpResponse } from 'msw';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserOut } from '@/api';
import { ToastProvider } from '@/components/Toast';
import { resetLedgerMocks } from '@/features/ledger/mockStore';
import { mockTenancyStore, resetTenanciesMocks } from '@/features/tenants/mocks';
import { getTodayIstIso } from '@/features/tenancies/schemas';
import { AuthProvider } from '@/lib/auth';
import { createQueryClient } from '@/lib/queryClient';
import { ThemeProvider } from '@/lib/theme';
import { server } from '@/mocks/server';
import { MoveOutWizardPage } from './MoveOutWizardPage';
import { SettlementSummaryPage } from './SettlementSummaryPage';
import { resetMoveoutMocks } from './mocks';
import { addDaysIso } from './schemas';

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

function renderMoveoutApp(initialPath: string, theme: 'light' | 'dark' = 'light') {
  const qc = createQueryClient();
  return render(
    <ThemeProvider defaultTheme={theme}>
      <QueryClientProvider client={qc}>
        <AuthProvider initialUser={MOCK_OWNER} skipBootstrap>
          <ToastProvider>
            <MemoryRouter initialEntries={[initialPath]}>
              <Routes>
                <Route path="/tenancies/:id/move-out" element={<MoveOutWizardPage />} />
                <Route path="/tenancies/:id/settlement" element={<SettlementSummaryPage />} />
                <Route
                  path="/tenancies/:id"
                  element={<div data-testid="tenancy-detail-route">Tenancy Detail</div>}
                />
                <Route
                  path="/tenancies/:id/ledger"
                  element={<div data-testid="tenancy-ledger-route">Tenancy Ledger</div>}
                />
                <Route
                  path="/units/:id"
                  element={<div data-testid="unit-detail-route">Unit Detail</div>}
                />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

describe('Move-out & Settlement feature', () => {
  beforeEach(() => {
    resetTenanciesMocks();
    resetLedgerMocks();
    resetMoveoutMocks();
  });

  it('completes 4-step MoveOutWizardPage with preview API, Idempotency-Key, and prints SettlementSummaryPage', async () => {
    const user = userEvent.setup();
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => undefined);

    // Mark ten_1a_active deposit as received (₹54,000) so deductions & dues adjustment apply
    const ten1a = mockTenancyStore.tenancies.find((t) => t.id === 'ten_1a_active')!;
    ten1a.deposit = {
      amount_paise: 5400000,
      received_on: '2025-10-03',
      mode: 'bank_transfer',
      notes: null,
    };

    let capturedIdempotencyKey: string | null = null;
    server.use(
      http.post('*/api/v1/tenancies/:id/settlement', ({ request }) => {
        capturedIdempotencyKey = request.headers.get('Idempotency-Key');
        return undefined;
      })
    );

    const { container, unmount } = renderMoveoutApp('/tenancies/ten_1a_active/move-out');

    // Step 1: date + live last-period mode previews from POST /settlement/preview
    expect(
      await screen.findByRole('heading', { name: /step 1 of 4 · move-out date/i })
    ).toBeInTheDocument();

    // Validate date constraint (> today + 30 days rejected)
    const dateInput = screen.getByLabelText(/actual move-out date/i);
    fireEvent.change(dateInput, { target: { value: addDaysIso(getTodayIstIso(), 45) } });
    expect(
      await screen.findByText(/move-out date cannot be more than 30 days in the future/i)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /next: review dues/i })).toBeDisabled();

    // Reset to valid today date & test Full month vs Prorated
    fireEvent.change(dateInput, { target: { value: getTodayIstIso() } });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /next: review dues/i })).not.toBeDisabled();
    });
    await user.click(screen.getByRole('radio', { name: /full month/i }));
    await user.click(screen.getByRole('button', { name: /next: review dues/i }));

    // Step 2: Dues summary
    expect(
      await screen.findByRole('heading', { name: /step 2 of 4 · dues & credit summary/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/outstanding dues after adjustment/i)).toBeInTheDocument();
    expect(screen.getByText('₹9,000')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /next: deductions/i }));

    // Step 3: Deductions editor + toggle
    expect(
      await screen.findByRole('heading', { name: /step 3 of 4 · deductions/i })
    ).toBeInTheDocument();
    const adjustSwitch = screen.getByRole('switch', {
      name: /adjust outstanding dues from deposit/i,
    });
    expect(adjustSwitch).toHaveAttribute('aria-checked', 'true');

    await user.click(screen.getByRole('button', { name: /add deduction/i }));
    await user.type(screen.getByLabelText(/deduction 1 reason/i), 'Painting');
    await user.type(screen.getByLabelText(/^amount$/i), '3000');

    // Wait for debounced preview: 54,000 - 9,000 - 3,000 = ₹42,000
    await waitFor(() => {
      expect(screen.getByText('₹42,000')).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /next: review & refund/i }));

    // Step 4: Review & irreversible warning
    expect(await screen.findByText(/net deposit refund to tenant/i)).toBeInTheDocument();
    expect(screen.getByText(/final settlement:/i)).toBeInTheDocument();

    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([]);

    await user.click(screen.getByRole('button', { name: /complete move-out · ₹42,000/i }));

    // Navigates to Settlement Summary
    expect(await screen.findByTestId('settlement-summary-card')).toBeInTheDocument();
    expect(capturedIdempotencyKey).toBeTruthy();
    expect(screen.getByText('Ended · Read-only')).toBeInTheDocument();
    expect(screen.getByText('Painting')).toBeInTheDocument();
    expect(screen.getByText('₹42,000')).toBeInTheDocument();

    // Trigger Print
    await user.click(screen.getByRole('button', { name: /^print$/i }));
    expect(printSpy).toHaveBeenCalledTimes(1);
    printSpy.mockRestore();
    unmount();

    // Revisiting move-out route on settled tenancy renders read-only notice
    renderMoveoutApp('/tenancies/ten_1a_active/move-out', 'dark');
    expect(await screen.findByText(/tenancy already settled/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /view settlement summary/i })).toHaveAttribute(
      'href',
      '/tenancies/ten_1a_active/settlement'
    );
  });

  it('highlights deposit < dues, settlement_invalid when deductions > deposit, and credit note', async () => {
    const user = userEvent.setup();

    // 1. Test Priya (ten_1b_active) who has ₹5,000 advance credit
    const first = renderMoveoutApp('/tenancies/ten_1b_active/move-out', 'dark');
    expect(
      await screen.findByRole('heading', { name: /step 1 of 4 · move-out date/i })
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /next: review dues/i }));
    expect(await screen.findByTestId('credit-balance-note')).toHaveTextContent(
      /advance credit balance: ₹5,000/i
    );
    first.unmount();

    // 2. Test deposit < dues + deductions and deductions > deposit_received
    server.use(
      http.post('*/api/v1/tenancies/ten_kav_gf/settlement/preview', async ({ request }) => {
        const body = (await request.json()) as {
          end_date: string;
          last_period_mode: 'prorated' | 'full' | 'none';
          deductions: { reason: string; amount_paise: number }[];
          apply_dues_from_deposit: boolean;
        };
        const dedTotal = body.deductions.reduce((s, d) => s + d.amount_paise, 0);
        const depositReceived = 500000; // ₹5,000
        const outstanding = 1200000; // ₹12,000
        const exceeds = dedTotal > depositReceived;
        const avail = Math.max(0, depositReceived - dedTotal);
        const applied = body.apply_dues_from_deposit ? Math.min(avail, outstanding) : 0;
        const remaining = Math.max(0, outstanding - applied);
        const warnings: string[] = [];
        if (exceeds) warnings.push('deductions_exceed_deposit');
        if (remaining > 0) warnings.push('remaining_dues_outstanding');
        return HttpResponse.json({
          tenancy_id: 'ten_kav_gf',
          end_date: body.end_date,
          last_period_mode: body.last_period_mode,
          last_period_adjustment: {
            charge_id: 'chg_kav_mar_rent',
            original_amount_paise: 3200000,
            adjusted_amount_paise: 3200000,
            delta_paise: 0,
            will_cancel: false,
          },
          outstanding_before_adjustment_paise: outstanding,
          outstanding_paise: outstanding,
          credit_paise: 0,
          credit_note: null,
          deposit_expected_paise: depositReceived,
          deposit_received_paise: depositReceived,
          deductions: body.deductions,
          deductions_total_paise: dedTotal,
          apply_dues_from_deposit: body.apply_dues_from_deposit,
          applied_to_dues_paise: applied,
          suggested_refund_paise: 0,
          remaining_dues_paise: remaining,
          warnings,
        });
      })
    );

    const { container } = renderMoveoutApp('/tenancies/ten_kav_gf/move-out', 'dark');
    expect(
      await screen.findByRole('heading', { name: /step 1 of 4 · move-out date/i })
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /next: review dues/i }));
    await user.click(await screen.findByRole('button', { name: /next: deductions/i }));

    // Deposit ₹5,000 < Dues ₹12,000 -> warning highlighted & ₹7,000 remaining dues
    expect(
      await screen.findByText(/deposit is less than total dues & deductions/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/₹7,000/)).toBeInTheDocument();

    // Add deduction ₹6,000 > deposit ₹5,000 -> settlement_invalid flagged & Next disabled
    await user.click(screen.getByRole('button', { name: /add deduction/i }));
    await user.type(screen.getByLabelText(/deduction 1 reason/i), 'Major damage');
    await user.type(screen.getByLabelText(/^amount$/i), '6000');

    expect(await screen.findByText(/settlement_invalid/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /next: review & refund/i })).toBeDisabled();

    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([]);
  });
});
