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
import { PaymentDetailSheet } from './PaymentDetailSheet';
import { RecordPaymentSheet } from './RecordPaymentSheet';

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

describe('Payments feature', () => {
  beforeEach(() => {
    resetTenanciesMocks();
    resetLedgerMocks();
  });

  it('records full due payment in <= 3 taps with Idempotency-Key and reserved proof slot', async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    let capturedIdempotencyKey: string | null = null;

    server.use(
      http.post('*/api/v1/payments', ({ request }) => {
        capturedIdempotencyKey = request.headers.get('Idempotency-Key');
        return undefined;
      })
    );

    const openCharges = mockLedgerStore
      .getLedger('ten_1a_active')
      .charges.filter((c) => c.outstanding_paise > 0);

    const { baseElement } = renderWithProviders(
      <RecordPaymentSheet
        open
        onOpenChange={vi.fn()}
        tenancyId="ten_1a_active"
        tenancyLabel="Flat 1A · Aarav Mehta"
        outstandingPaise={900000}
        openCharges={openCharges}
        onSuccess={onSuccess}
        renderProofSlot={() => <div data-testid="m7-proof-upload-slot">M7 Proof Uploader</div>}
      />
    );

    expect(screen.getByTestId('m7-proof-upload-slot')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /full due ₹9,000/i })).toBeInTheDocument();

    // Tap 1: Cash mode
    await user.click(screen.getByRole('radio', { name: /^cash$/i }));
    // Tap 2: Confirm Payment
    await user.click(screen.getByRole('button', { name: /confirm payment · ₹9,000/i }));

    expect(await screen.findByTestId('payment-success-state')).toBeInTheDocument();
    expect(screen.getByText('March Rent')).toBeInTheDocument();
    expect(capturedIdempotencyKey).toBeTruthy();
    expect(onSuccess).toHaveBeenCalledWith(
      expect.objectContaining({
        amount_paise: 900000,
        mode: 'cash',
      })
    );

    const results = await axe.run(baseElement, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([]);
  });

  it('supports manual allocation expander and maps allocation_invalid and payment_exceeds_allocation', async () => {
    const user = userEvent.setup();
    const openCharges = mockLedgerStore
      .getLedger('ten_1a_active')
      .charges.filter((c) => c.outstanding_paise > 0);

    renderWithProviders(
      <RecordPaymentSheet
        open
        onOpenChange={vi.fn()}
        tenancyId="ten_1a_active"
        tenancyLabel="Flat 1A · Aarav Mehta"
        outstandingPaise={900000}
        openCharges={openCharges}
      />
    );

    await user.click(screen.getByRole('button', { name: /customize/i }));
    const allocInput = await screen.findByLabelText(/allocation for march rent/i);
    await user.clear(allocInput);
    await user.type(allocInput, '9500');

    await user.click(screen.getByRole('button', { name: /confirm payment/i }));

    expect(
      await screen.findByText(/total allocated amount exceeds the payment amount/i)
    ).toBeInTheDocument();

    server.use(
      http.post('*/api/v1/payments', () =>
        mockErrorJson(422, 'allocation_invalid', 'Selected charge cannot receive this allocation.')
      )
    );
    await user.click(screen.getByRole('button', { name: /confirm payment/i }));
    expect(
      await screen.findByText(/selected charge cannot receive this allocation/i)
    ).toBeInTheDocument();
  });

  it('displays overpayment credit, reserved proof slot, edit, cancel, and audit in PaymentDetailSheet', async () => {
    const user = userEvent.setup();

    renderWithProviders(
      <PaymentDetailSheet
        open
        onOpenChange={vi.fn()}
        paymentId="pay_1b_overpay"
        renderProofSlot={(p) => <div data-testid="m7-payment-proof">Proof for {p.id}</div>}
      />,
      'dark'
    );

    expect(await screen.findByText('Remaining Credit Balance')).toBeInTheDocument();
    expect(screen.getByText('₹5,000')).toBeInTheDocument();
    expect(screen.getByTestId('m7-payment-proof')).toBeInTheDocument();

    // Edit payment amount
    await user.click(screen.getByRole('button', { name: /edit payment/i }));
    const amtInput = screen.getByLabelText(/amount received/i);
    await user.clear(amtInput);
    await user.type(amtInput, '25000');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      expect(screen.getByText('₹25,000')).toBeInTheDocument();
      expect(screen.getByText('₹6,500')).toBeInTheDocument();
    });

    // Open audit history
    await user.click(screen.getByRole('button', { name: /view history/i }));
    expect(await screen.findByTestId('audit-history-list')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /back to payment detail/i }));

    // Cancel payment
    await user.click(screen.getByRole('button', { name: /cancel payment/i }));
    await user.type(screen.getByLabelText(/cancellation reason/i), 'Bank transfer reversed');
    await user.click(screen.getByRole('button', { name: /confirm cancel/i }));

    expect(await screen.findByText(/bank transfer reversed/i)).toBeInTheDocument();
  });

  it('does not reset PaymentDetailSheet edit inputs when background query resolves while editing', async () => {
    const user = userEvent.setup();
    const initialPayment = mockLedgerStore
      .getLedger('ten_1b_active')
      .payments.find((p) => p.id === 'pay_1b_overpay')!;

    let resolveGet!: () => void;
    const delayed = new Promise<void>((r) => {
      resolveGet = r;
    });

    server.use(
      http.get('*/api/v1/payments/pay_1b_overpay', async () => {
        await delayed;
        return HttpResponse.json({ ...initialPayment });
      })
    );

    renderWithProviders(
      <PaymentDetailSheet
        open
        onOpenChange={vi.fn()}
        paymentId="pay_1b_overpay"
        initialPayment={initialPayment}
      />
    );

    await user.click(screen.getByRole('button', { name: /edit payment/i }));
    const amtInput = screen.getByLabelText(/amount received/i);
    await user.clear(amtInput);
    await user.type(amtInput, '24500');

    resolveGet();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByLabelText(/amount received/i)).toHaveValue('24500');
  });
});
