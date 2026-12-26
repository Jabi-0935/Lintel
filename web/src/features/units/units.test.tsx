import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserOut } from '@/api';
import { ToastProvider } from '@/components/Toast';
import { PropertyDetailPage } from '@/features/properties/PropertyDetailPage';
import { resetPropertiesMocks } from '@/features/properties/mocks';
import { AuthProvider } from '@/lib/auth';
import { createQueryClient } from '@/lib/queryClient';
import { ThemeProvider } from '@/lib/theme';
import { UnitDetailPage, type UnitDetailSlots } from './UnitDetailPage';
import { UnitsListPage } from './UnitsListPage';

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

function renderUnitsApp(initialPath = '/units', slots?: UnitDetailSlots) {
  const qc = createQueryClient();
  return render(
    <ThemeProvider defaultTheme="light">
      <QueryClientProvider client={qc}>
        <AuthProvider initialUser={MOCK_OWNER} skipBootstrap>
          <ToastProvider>
            <MemoryRouter initialEntries={[initialPath]}>
              <Routes>
                <Route path="/units" element={<UnitsListPage />} />
                <Route path="/units/:id" element={<UnitDetailPage slots={slots} />} />
                <Route path="/properties/:id" element={<PropertyDetailPage />} />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

describe('Units (Flats) feature', () => {
  beforeEach(() => {
    resetPropertiesMocks();
  });

  it('filters all flats by occupancy and search query', async () => {
    const user = userEvent.setup();
    renderUnitsApp('/units');

    expect(await screen.findByText('Flat 1A')).toBeInTheDocument();
    expect(screen.getByText('Flat 2B')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^vacant$/i }));
    await waitFor(() => {
      expect(screen.getByText('Flat 2A')).toBeInTheDocument();
      expect(screen.queryByText('Flat 1A')).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /^all$/i }));
    const search = screen.getByRole('searchbox', { name: /search flats/i });
    await user.type(search, 'Aarav');

    await waitFor(() => {
      expect(screen.getByText('Flat 1A')).toBeInTheDocument();
      expect(screen.queryByText('Flat 2A')).not.toBeInTheDocument();
    });
  });

  it('creates a flat through the 3-step sheet with MoneyInput paise safety and handles unit_name_taken', async () => {
    const user = userEvent.setup();
    renderUnitsApp('/properties/prop_sunrise_01');

    await screen.findByText('Flat 1A');
    await user.click(screen.getAllByRole('button', { name: /add flat/i })[0]!);

    await user.type(screen.getByLabelText(/flat name/i), 'Flat 1A');
    await user.type(screen.getByLabelText(/^floor$/i), '3rd Floor');
    await user.type(screen.getByLabelText(/configuration/i), '2BHK');
    await user.click(screen.getByRole('button', { name: /next: rent/i }));

    await user.type(screen.getByLabelText(/listed monthly rent/i), '19500.50');
    await user.click(screen.getByRole('button', { name: /next: utilities/i }));

    const meterInputs = screen.getAllByLabelText(/meter no\./i);
    await user.type(meterInputs[0]!, 'E-3A-9901');
    await user.click(screen.getByRole('button', { name: /^add flat$/i }));

    expect(
      await screen.findByText(/already has an active flat with this name/i)
    ).toBeInTheDocument();

    const nameInput = screen.getByLabelText(/flat name/i);
    await user.clear(nameInput);
    await user.type(nameInput, 'Flat 3A');
    await user.click(screen.getByRole('button', { name: /next: rent/i }));
    await user.click(screen.getByRole('button', { name: /next: utilities/i }));
    await user.click(screen.getByRole('button', { name: /^add flat$/i }));

    expect((await screen.findAllByText('Flat 3A')).length).toBeGreaterThan(0);
    expect(screen.getByText('₹19,500.50')).toBeInTheDocument();
  });

  it('bulk adds multiple flats at once', async () => {
    const user = userEvent.setup();
    renderUnitsApp('/properties/prop_sunrise_01');

    await screen.findByText('Flat 1A');
    await user.click(screen.getByRole('button', { name: /bulk add/i }));

    await user.type(screen.getByLabelText(/flat names/i), '4A, 4B\n4C');
    expect(screen.getByText('3 flats')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/listed monthly rent/i), '21000');
    await user.click(screen.getByRole('button', { name: /add 3 flats/i }));

    expect(await screen.findByText('4A')).toBeInTheDocument();
    expect(screen.getByText('4B')).toBeInTheDocument();
    expect(screen.getByText('4C')).toBeInTheDocument();
  });

  it('renders UnitDetailPage with reserved Phase 3 slots, copy meter, and archive/delete rules', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    // Custom slot injection verification for M3-FE
    const { container, unmount } = renderUnitsApp('/units/unit_sunrise_1a', {
      renderCurrentTenant: (unit) => (
        <div data-testid="p3-tenant-slot">Active Tenant: {unit.current_tenancy?.tenant_name}</div>
      ),
      renderHistory: () => <div data-testid="p3-history-slot">Custom History Slot</div>,
    });

    expect(await screen.findByTestId('p3-tenant-slot')).toHaveTextContent(
      'Active Tenant: Aarav Mehta'
    );
    expect(screen.getByTestId('p3-history-slot')).toBeInTheDocument();

    // Copy meter number
    const copyBtns = screen.getAllByRole('button', { name: /copy electricity/i });
    await user.click(copyBtns[0]!);
    expect(writeText).toHaveBeenCalledWith('E-4029182');

    // Occupied unit blocks archive/delete in confirmation sheet
    await user.click(screen.getByRole('button', { name: /archive/i }));
    expect(await screen.findByText(/active tenancy in progress/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /cancel/i }));

    const results = await axe.run(container, {
      rules: {
        'color-contrast': { enabled: false },
      },
    });
    const serious = results.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious'
    );
    expect(serious).toEqual([]);
    unmount();

    // Unused unit (Flat 2B has no history) can be permanently deleted
    renderUnitsApp('/units/unit_sunrise_2b');
    expect(await screen.findByRole('heading', { name: /flat 2b/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /archive/i }));
    await user.click(screen.getByRole('button', { name: /delete permanently/i }));
    expect(await screen.findByText('Flat 1A')).toBeInTheDocument();
  });
});
