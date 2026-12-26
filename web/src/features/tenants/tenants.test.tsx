import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { http, HttpResponse } from 'msw';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import type { UserOut } from '@/api';
import { ToastProvider } from '@/components/Toast';
import { AuthProvider } from '@/lib/auth';
import { createQueryClient } from '@/lib/queryClient';
import { ThemeProvider } from '@/lib/theme';
import { server } from '@/mocks/server';
import { TenantDetailPage, type TenantDetailSlots } from './TenantDetailPage';
import { TenantsListPage } from './TenantsListPage';
import { clearTenantsMocksForEmptyTest, mockTenancyStore, resetTenanciesMocks } from './mocks';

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

function renderTenantsApp(
  initialPath = '/tenants',
  options?: { theme?: 'light' | 'dark'; slots?: TenantDetailSlots }
) {
  const qc = createQueryClient();
  return render(
    <ThemeProvider defaultTheme={options?.theme ?? 'light'}>
      <QueryClientProvider client={qc}>
        <AuthProvider initialUser={MOCK_OWNER} skipBootstrap>
          <ToastProvider>
            <MemoryRouter initialEntries={[initialPath]}>
              <Routes>
                <Route path="/tenants" element={<TenantsListPage />} />
                <Route path="/tenants/:id" element={<TenantDetailPage slots={options?.slots} />} />
                <Route
                  path="/tenancies/new"
                  element={<div data-testid="new-tenancy-route">New Tenancy Route</div>}
                />
                <Route
                  path="/tenancies/:id"
                  element={<div data-testid="tenancy-detail-route">Tenancy Detail Route</div>}
                />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

describe('Tenants feature', () => {
  beforeEach(() => {
    resetTenanciesMocks();
  });

  it('lists tenants with masked ID, Call/WhatsApp quick actions, search, and pagination', async () => {
    const user = userEvent.setup();
    renderTenantsApp('/tenants');

    expect(await screen.findByText('Aarav Mehta')).toBeInTheDocument();
    // Active flat summary rendered from nested unit_summary (no non-schema top-level fields)
    expect(await screen.findByText(/Flat 1A · Sunrise Apartments/i)).toBeInTheDocument();
    // Masked ID in list, never full raw ID
    expect(screen.getByText(/•••• 4821/)).toBeInTheDocument();
    expect(screen.queryByText(/7812 9904 4821/)).not.toBeInTheDocument();

    const callLink = screen.getByRole('link', { name: /call aarav mehta/i });
    expect(callLink).toHaveAttribute('href', 'tel:+919876543210');

    const waLink = screen.getByRole('link', { name: /whatsapp aarav mehta/i });
    expect(waLink).toHaveAttribute('href', 'https://wa.me/919876543210');

    const search = screen.getByRole('searchbox', { name: /search tenants/i });
    await user.type(search, 'Priya');

    await waitFor(() => {
      expect(screen.getByText('Priya Nair')).toBeInTheDocument();
      expect(screen.queryByText('Aarav Mehta')).not.toBeInTheDocument();
    });
  });

  it('supports cursor pagination when more than one page exists', async () => {
    const user = userEvent.setup();
    for (let i = 1; i <= 18; i += 1) {
      mockTenancyStore.tenants.push({
        id: `tenant_extra_${i}`,
        owner_id: MOCK_OWNER.id,
        full_name: `Zara Tenant ${String(i).padStart(2, '0')}`,
        phone: `+91 90000 000${String(i).padStart(2, '0')}`,
        alt_phone: null,
        email: null,
        permanent_address: null,
        occupation: null,
        emergency_contact: null,
        id_proof_type: null,
        id_number: null,
        notes: null,
        user_id: null,
        archived_at: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      });
    }

    renderTenantsApp('/tenants');
    expect(await screen.findByText('Aarav Mehta')).toBeInTheDocument();
    // Active flat summary rendered from nested unit_summary (no non-schema top-level fields)
    expect(await screen.findByText(/Flat 1A · Sunrise Apartments/i)).toBeInTheDocument();
    const loadMoreBtn = await screen.findByRole('button', { name: /load more tenants/i });
    await user.click(loadMoreBtn);
    expect(await screen.findByText('Zara Tenant 18')).toBeInTheDocument();
  });

  it('adds a tenant via TenantFormSheet and renders detail with revealable ID and reserved documents slot', async () => {
    const user = userEvent.setup();
    const { container } = renderTenantsApp('/tenants');

    await screen.findByText('Aarav Mehta');
    await user.click(screen.getAllByRole('button', { name: /^add tenant$/i })[0]!);

    await user.type(screen.getByLabelText(/full name/i), 'Neha Kapoor');
    await user.type(screen.getByLabelText(/^phone$/i), '+91 98200 11223');
    await user.type(screen.getByLabelText(/id number/i), '1122 3344 5566');
    await user.click(screen.getByRole('button', { name: /save tenant/i }));

    expect(await screen.findByRole('heading', { name: /neha kapoor/i })).toBeInTheDocument();
    expect(screen.getByText(/•••• •••• 5566/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /reveal id number/i }));
    expect(screen.getByText('1122 3344 5566')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /hide id number/i }));
    expect(screen.queryByText('1122 3344 5566')).not.toBeInTheDocument();

    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([]);
  });

  it('renders reserved M7-FE documents slot and enforces entity_in_use vs unused delete', async () => {
    const user = userEvent.setup();

    // Tenant with tenancy history (Aarav) cannot be permanently deleted, only archived
    const { unmount } = renderTenantsApp('/tenants/tenant_aarav', {
      slots: {
        renderDocumentsSlot: (tenant) => (
          <div data-testid="p7-docs-slot">KYC Docs for {tenant.full_name}</div>
        ),
      },
    });

    expect(await screen.findByTestId('p7-docs-slot')).toHaveTextContent('KYC Docs for Aarav Mehta');
    await user.click(screen.getByRole('button', { name: /archive tenant/i }));
    await user.click(screen.getByRole('button', { name: /delete permanently/i }));
    expect(await screen.findByText(/cannot be permanently deleted/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /archive tenant instead/i }));
    expect(await screen.findByText(/this tenant profile is/i)).toBeInTheDocument();
    unmount();

    // Unused tenant (Meera Joshi) can be deleted permanently
    renderTenantsApp('/tenants/tenant_meera');
    expect(await screen.findByRole('heading', { name: /meera joshi/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /archive tenant/i }));
    await user.click(screen.getByRole('button', { name: /delete permanently/i }));
    expect(await screen.findByText('Priya Nair')).toBeInTheDocument();
    expect(screen.getByText(/tenant deleted/i)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /call meera joshi/i })).not.toBeInTheDocument();
  });

  it('handles empty state, error state, and dark theme cleanly', async () => {
    clearTenantsMocksForEmptyTest();
    const { container, unmount } = renderTenantsApp('/tenants', { theme: 'dark' });
    expect(await screen.findByText(/add your first tenant/i)).toBeInTheDocument();
    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([]);
    unmount();

    server.use(
      http.get('*/api/v1/tenants', () =>
        HttpResponse.json(
          {
            error: {
              code: 'server_error',
              message: 'Service temporarily unavailable.',
              request_id: 'req_err_1',
            },
          },
          { status: 500 }
        )
      )
    );
    renderTenantsApp('/tenants');
    expect(
      await screen.findByText(/could not load tenants/i, {}, { timeout: 6000 })
    ).toBeInTheDocument();
  });
});
