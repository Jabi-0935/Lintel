import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { UserOut } from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { ListRow } from '@/components/ListRow';
import { MoneyText } from '@/components/MoneyText';
import { StatCard } from '@/components/StatCard';
import { StatusChip } from '@/components/StatusChip';
import { ToastProvider } from '@/components/Toast';
import { Button } from '@/components/ui/Button';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { HomeStubPage } from '@/features/home-stub/HomeStubPage';
import { AuthProvider } from '@/lib/auth';
import { createQueryClient } from '@/lib/queryClient';
import { ThemeProvider } from '@/lib/theme';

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

describe('UI primitives & HomeStub accessibility', () => {
  it('renders primitives with zero critical/serious axe violations', async () => {
    const { container } = render(
      <ThemeProvider defaultTheme="light">
        <main>
          <StatCard label="Collected" moneyPaise={14850000} sublabel="10 flats" />
          <ListRow
            title="Flat 2A"
            subtitle="Ananya Sharma"
            trailing={
              <>
                <MoneyText paise={1500000} />
                <StatusChip status="paid" />
              </>
            }
          />
          <MoneyInput label="Rent amount" valuePaise={1500000} onChangePaise={() => undefined} />
          <EmptyState
            title="No bills yet"
            description="Add an electricity or water bill."
            action={<Button>Add bill</Button>}
          />
          <ErrorState
            title="Could not load"
            message="Timeout"
            requestId="req_1"
            onRetry={() => undefined}
          />
        </main>
      </ThemeProvider>
    );

    const results = await axe.run(container, {
      rules: {
        'color-contrast': { enabled: false },
      },
    });
    const serious = results.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious'
    );
    expect(serious).toEqual([]);
  });

  it('renders HomeStubPage empty onboarding state', async () => {
    const qc = createQueryClient();
    render(
      <ThemeProvider defaultTheme="light">
        <QueryClientProvider client={qc}>
          <AuthProvider initialUser={MOCK_OWNER} skipBootstrap>
            <ToastProvider>
              <MemoryRouter>
                <HomeStubPage />
              </MemoryRouter>
            </ToastProvider>
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/add your first property/i)).toBeInTheDocument();
    });
  });
});
