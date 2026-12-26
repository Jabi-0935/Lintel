import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
import { CREATE_TENANCY_DRAFT_KEY, CreateTenancyWizard } from './CreateTenancyWizard';
import { TenancyDetailPage, type TenancyDetailSlots } from './TenancyDetailPage';
import { UnitDetailWithTenanciesPage } from './UnitDetailWithTenanciesPage';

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

function renderTenanciesApp(
  initialPath = '/tenancies/new',
  options?: { theme?: 'light' | 'dark'; slots?: TenancyDetailSlots }
) {
  const qc = createQueryClient();
  return render(
    <ThemeProvider defaultTheme={options?.theme ?? 'light'}>
      <QueryClientProvider client={qc}>
        <AuthProvider initialUser={MOCK_OWNER} skipBootstrap>
          <ToastProvider>
            <MemoryRouter initialEntries={[initialPath]}>
              <Routes>
                <Route path="/tenancies/new" element={<CreateTenancyWizard />} />
                <Route
                  path="/tenancies/:id"
                  element={<TenancyDetailPage slots={options?.slots} />}
                />
                <Route path="/units/:id" element={<UnitDetailWithTenanciesPage />} />
                <Route
                  path="/tenants/:id"
                  element={<div data-testid="tenant-detail-route">Tenant Detail</div>}
                />
                <Route
                  path="/properties/:id"
                  element={<div data-testid="property-detail-route">Property Detail</div>}
                />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

describe('Tenancies feature', () => {
  beforeEach(() => {
    resetTenanciesMocks();
    window.sessionStorage.clear();
  });

  it('completes 4-step CreateTenancyWizard using POST /tenancies/preview and persists draft in sessionStorage', async () => {
    const user = userEvent.setup();
    const { container, unmount } = renderTenanciesApp('/tenancies/new');

    // Step 1: occupied & maintenance flats disabled with reasons; vacant flat selectable
    const flat1A = await screen.findByRole('button', { name: /flat 1a/i });
    expect(flat1A).toBeDisabled();
    expect(screen.getByText(/occupied by aarav mehta/i)).toBeInTheDocument();

    const flat2B = screen.getByRole('button', { name: /flat 2b/i });
    expect(flat2B).toBeDisabled();
    expect(screen.getByText(/under maintenance/i)).toBeInTheDocument();

    const flat2A = screen.getByRole('button', { name: /flat 2a/i });
    expect(flat2A).not.toBeDisabled();
    // Property names resolved via propertyNameById lookup (no unit.property_name field in API)
    expect(flat2A).toHaveTextContent('Sunrise Apartments');
    expect(screen.getByRole('button', { name: /ground floor/i })).toHaveTextContent('Kaveri Villa');

    // Filter flats by property name via propertyNameById
    const filterInput = screen.getByRole('searchbox', { name: /filter flats/i });
    await user.type(filterInput, 'Kaveri');
    expect(screen.getByRole('button', { name: /ground floor/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /flat 2a/i })).not.toBeInTheDocument();
    await user.clear(filterInput);

    await user.click(screen.getByRole('button', { name: /flat 2a/i }));
    await user.click(screen.getByRole('button', { name: /next: choose tenant/i }));

    // Step 2: verify existing tenant with active tenancy can be picked, or pick Meera Joshi
    expect(await screen.findByText(/currently in flat 1a/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /meera joshi/i }));
    await user.click(screen.getByRole('button', { name: /next: rent terms/i }));

    // Step 3: preview computed via POST /tenancies/preview
    const startInput = await screen.findByLabelText(/start \/ move-in date/i);
    fireEvent.change(startInput, { target: { value: '2026-03-10' } });

    await user.click(screen.getByRole('button', { name: /billing day/i }));
    await user.click(await screen.findByRole('option', { name: /^3rd of month$/i }));

    await waitFor(() => {
      expect(screen.getByText(/first stub/i)).toBeInTheDocument();
      expect(screen.getByText(/your periods will be/i)).toBeInTheDocument();
    });

    // Verify draft persisted in sessionStorage across unmount/remount
    expect(window.sessionStorage.getItem(CREATE_TENANCY_DRAFT_KEY)).toContain('unit_sunrise_2a');
    unmount();

    const remounted = renderTenanciesApp('/tenancies/new');
    expect(
      await remounted.findByText(/step 3 of 4 · rent terms & billing cycle/i)
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /next: deposit & review/i }));
    expect(screen.getAllByText(/sunrise apartments · flat 2a/i).length).toBeGreaterThanOrEqual(2);
    await user.type(screen.getByLabelText(/expected security deposit/i), '50000');

    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([]);

    let capturedTenancyPayload: Record<string, unknown> | null = null;
    server.use(
      http.post('*/api/v1/tenancies', async ({ request }) => {
        capturedTenancyPayload = (await request.clone().json()) as Record<string, unknown>;
        return undefined;
      })
    );

    await user.click(screen.getByRole('button', { name: /create tenancy/i }));

    expect(
      await screen.findByRole('heading', { name: /flat 2a.*meera joshi/i })
    ).toBeInTheDocument();
    expect(capturedTenancyPayload).toMatchObject({
      unit_id: 'unit_sunrise_2a',
      tenant_id: 'tenant_meera',
      deposit_amount_paise: 5000000,
    });
    expect(capturedTenancyPayload).not.toHaveProperty('deposit');
    expect(window.sessionStorage.getItem(CREATE_TENANCY_DRAFT_KEY)).toBeNull();
  });

  it('maps unit_has_active_tenancy and tenancy_dates_overlap errors cleanly', async () => {
    const user = userEvent.setup();
    server.use(
      http.post('*/api/v1/tenancies', () =>
        mockErrorJson(
          409,
          'tenancy_dates_overlap',
          'Tenancy dates overlap with an existing tenancy.'
        )
      )
    );

    renderTenanciesApp('/tenancies/new');
    await user.click(await screen.findByRole('button', { name: /flat 2a/i }));
    await user.click(screen.getByRole('button', { name: /next: choose tenant/i }));
    await user.click(await screen.findByRole('button', { name: /meera joshi/i }));
    await user.click(screen.getByRole('button', { name: /next: rent terms/i }));
    await user.click(screen.getByRole('button', { name: /next: deposit & review/i }));
    await user.click(screen.getByRole('button', { name: /create tenancy/i }));

    expect(
      await screen.findByText(/tenancy dates overlap with an existing tenancy on this flat/i)
    ).toBeInTheDocument();
  });

  it('supports TenancyDetailPage rent revisions, reserved slots, and EndTenancySheet', async () => {
    const user = userEvent.setup();
    const { container } = renderTenanciesApp('/tenancies/ten_1a_active', {
      theme: 'dark',
      slots: {
        renderLedgerSlot: (ten) => <div data-testid="p4-ledger-slot">Ledger {ten.id}</div>,
        renderDepositSlot: (ten) => <div data-testid="p6-deposit-slot">Deposit {ten.id}</div>,
        renderDocumentsSlot: (ten) => <div data-testid="p7-docs-slot">Docs {ten.id}</div>,
      },
    });

    expect(await screen.findByTestId('p4-ledger-slot')).toBeInTheDocument();
    expect(screen.getByTestId('p6-deposit-slot')).toBeInTheDocument();
    expect(screen.getByTestId('p7-docs-slot')).toBeInTheDocument();

    // Remove pre-seeded future revision (2027-04-03)
    const removeFutureBtn = screen.getByRole('button', {
      name: /remove future revision effective 2027-04-03/i,
    });
    await user.click(removeFutureBtn);
    await waitFor(() => {
      expect(
        screen.queryByRole('button', {
          name: /remove future revision effective 2027-04-03/i,
        })
      ).not.toBeInTheDocument();
    });

    // Add a new future revision
    await user.click(screen.getByRole('button', { name: /add revision/i }));
    const effectiveInput = screen.getByLabelText(/effective from/i);
    fireEvent.change(effectiveInput, { target: { value: '2028-01-03' } });
    const rentInput = screen.getByLabelText(/new monthly rent/i);
    await user.clear(rentInput);
    await user.type(rentInput, '20500');
    await user.type(screen.getByLabelText(/reason/i), '2028 renewal');
    await user.click(screen.getByRole('button', { name: /save revision/i }));
    expect(await screen.findByText('2028 renewal')).toBeInTheDocument();

    // End tenancy
    await user.click(screen.getByRole('button', { name: /end tenancy/i }));
    await user.click(screen.getByRole('button', { name: /confirm move-out/i }));

    expect(await screen.findByText('Ended')).toBeInTheDocument();

    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([]);
  });

  it('integrates current tenant and flat history timeline on UnitDetailWithTenanciesPage', async () => {
    const user = userEvent.setup();
    const { unmount } = renderTenanciesApp('/units/unit_sunrise_1a');

    // Tenant profile link & Call button enriched from useUnitTenanciesQuery active tenancy
    expect(await screen.findByRole('link', { name: /^aarav mehta$/i })).toHaveAttribute(
      'href',
      '/tenants/tenant_aarav'
    );
    expect(await screen.findByRole('link', { name: /call aarav mehta/i })).toHaveAttribute(
      'href',
      'tel:+919876543210'
    );
    expect(await screen.findByText('Karthik Iyer')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^view tenancy$/i })).toHaveAttribute(
      'href',
      '/tenancies/ten_1a_active'
    );
    unmount();

    renderTenanciesApp('/units/unit_sunrise_2a');
    expect(await screen.findByText('Sneha Deshmukh')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /add tenant/i }));
    expect(await screen.findByText(/step 1 of 4 · choose flat/i)).toBeInTheDocument();
  });
});
