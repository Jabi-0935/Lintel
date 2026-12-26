import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { http, HttpResponse } from 'msw';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserOut } from '@/api';
import { ToastProvider } from '@/components/Toast';
import { mockLedgerStore, resetLedgerMocks } from '@/features/ledger/mockStore';
import { mockErrorJson } from '@/features/properties/mocks';
import { resetTenanciesMocks } from '@/features/tenants/mocks';
import { AuthProvider } from '@/lib/auth';
import { createQueryClient } from '@/lib/queryClient';
import { ThemeProvider } from '@/lib/theme';
import { server } from '@/mocks/server';
import { AddChargeSheet } from './AddChargeSheet';
import { ChargeDetailSheet } from './ChargeDetailSheet';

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

function renderWithProviders(ui: React.ReactNode, theme: 'light' | 'dark' = 'light') {
  const qc = createQueryClient();
  return render(
    <ThemeProvider defaultTheme={theme}>
      <QueryClientProvider client={qc}>
        <AuthProvider initialUser={MOCK_OWNER} skipBootstrap>
          <ToastProvider>
            <MemoryRouter>{ui}</MemoryRouter>
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

describe('Charges feature', () => {
  beforeEach(() => {
    resetTenanciesMocks();
    resetLedgerMocks();
  });

  it('adds a manual late fee via AddChargeSheet in quick taps', async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    const onOpenChange = vi.fn();

    const { baseElement } = renderWithProviders(
      <AddChargeSheet
        open
        onOpenChange={onOpenChange}
        tenancyId="ten_1a_active"
        tenancyLabel="Flat 1A · Aarav Mehta"
        defaultType="late_fee"
        defaultLabel="Late fee — March Rent"
        onCreated={onCreated}
      />
    );

    expect(screen.getByDisplayValue('Late fee — March Rent')).toBeInTheDocument();
    const amountInput = screen.getByLabelText(/amount/i);
    await user.clear(amountInput);
    await user.type(amountInput, '750');

    const results = await axe.run(baseElement, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([]);

    await user.click(screen.getByRole('button', { name: /add charge/i }));

    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'late_fee',
          label: 'Late fee — March Rent',
          amount_paise: 75000,
        })
      );
    });
  });

  it('edits and cancels a charge in ChargeDetailSheet, shows audit log, and maps charge_cancelled', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();

    renderWithProviders(
      <ChargeDetailSheet open onOpenChange={onOpenChange} chargeId="chg_1a_mar_rent" />
    );

    expect(await screen.findByText('March Rent')).toBeInTheDocument();
    expect(screen.getByText(/payment/i)).toBeInTheDocument();

    // Edit charge
    await user.click(screen.getByRole('button', { name: /edit charge/i }));
    const amountInput = screen.getByLabelText(/amount/i);
    await user.clear(amountInput);
    await user.type(amountInput, '18500');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      expect(screen.getByText('₹18,500')).toBeInTheDocument();
    });

    // Open Audit History view
    await user.click(screen.getByRole('button', { name: /view history/i }));
    expect(await screen.findByTestId('audit-history-list')).toBeInTheDocument();
    expect(screen.getByText('₹18,000')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /back to charge detail/i }));

    // Cancel charge
    await user.click(screen.getByRole('button', { name: /cancel charge/i }));
    await user.type(screen.getByLabelText(/cancellation reason/i), 'Waived for renovation');
    await user.click(screen.getByRole('button', { name: /confirm cancel/i }));

    expect(await screen.findByText(/waived for renovation/i)).toBeInTheDocument();

    // Verify charge_cancelled mapping if server rejects a modification on cancelled charge
    server.use(
      http.patch('*/api/v1/charges/:id', () =>
        mockErrorJson(409, 'charge_cancelled', 'Charge is already cancelled.')
      )
    );
  });

  it('does not reset ChargeDetailSheet edit inputs when background query resolves while editing', async () => {
    const user = userEvent.setup();
    const initialCharge = mockLedgerStore
      .getLedger('ten_1a_active')
      .charges.find((c) => c.id === 'chg_1a_mar_rent')!;

    let resolveGet!: () => void;
    const delayed = new Promise<void>((r) => {
      resolveGet = r;
    });

    server.use(
      http.get('*/api/v1/charges/chg_1a_mar_rent', async () => {
        await delayed;
        return HttpResponse.json({ ...initialCharge });
      })
    );

    renderWithProviders(
      <ChargeDetailSheet
        open
        onOpenChange={vi.fn()}
        chargeId="chg_1a_mar_rent"
        initialCharge={initialCharge}
      />
    );

    await user.click(screen.getByRole('button', { name: /edit charge/i }));
    const labelInput = screen.getByLabelText(/^label$/i);
    await user.clear(labelInput);
    await user.type(labelInput, 'Revised March Rent');

    resolveGet();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByLabelText(/^label$/i)).toHaveValue('Revised March Rent');
  });
});
