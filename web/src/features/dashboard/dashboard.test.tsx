import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { http } from 'msw';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserOut } from '@/api';
import { ToastProvider } from '@/components/Toast';
import { resetLedgerMocks } from '@/features/ledger/mockStore';
import { clearPropertiesMocksForEmptyTest, mockErrorJson } from '@/features/properties/mocks';
import { resetTenanciesMocks } from '@/features/tenants/mocks';
import { AuthProvider } from '@/lib/auth';
import { createQueryClient } from '@/lib/queryClient';
import { ThemeProvider } from '@/lib/theme';
import { server } from '@/mocks/server';
import { DashboardPage } from './DashboardPage';
import { resetDashboardMocks, setMockOwnerAbsorbedPaise } from './mocks';
import {
  PROPERTY_FILTER_STORAGE_KEY,
  formatMonthShort,
  getCurrentMonthIst,
  shiftMonth,
} from './schemas';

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

function LocationTracker() {
  const location = useLocation();
  return <div data-testid="location-search">{location.search}</div>;
}

function mockViewport({
  desktop = false,
  reducedMotion = true,
}: {
  desktop?: boolean;
  reducedMotion?: boolean;
} = {}) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches:
        (query.includes('min-width: 1024px') && desktop) ||
        (query.includes('prefers-reduced-motion: reduce') && reducedMotion),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function renderDashboard(initialPath = '/', theme: 'light' | 'dark' = 'light') {
  const qc = createQueryClient();
  return render(
    <ThemeProvider defaultTheme={theme}>
      <QueryClientProvider client={qc}>
        <AuthProvider initialUser={MOCK_OWNER} skipBootstrap>
          <ToastProvider>
            <MemoryRouter initialEntries={[initialPath]}>
              <LocationTracker />
              <Routes>
                <Route path="/" element={<DashboardPage />} />
                <Route path="/properties" element={<div>Properties Page</div>} />
                <Route path="/properties/:id" element={<div>Property Detail</div>} />
                <Route path="/units" element={<div>Units Page</div>} />
                <Route path="/units/:id" element={<div>Unit Detail</div>} />
                <Route path="/tenants" element={<div>Tenants Page</div>} />
                <Route path="/bills" element={<div>Bills Page</div>} />
                <Route path="/money" element={<div>Money Page</div>} />
                <Route path="/tenancies/:id/ledger" element={<div>Tenancy Ledger Page</div>} />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

describe('Owner Dashboard (M8-FE)', () => {
  beforeEach(() => {
    resetTenanciesMocks();
    resetLedgerMocks();
    resetDashboardMocks();
    mockViewport({ desktop: false, reducedMotion: true });
  });

  afterEach(() => {
    mockViewport({ desktop: false, reducedMotion: false });
  });

  it('renders mobile hero, stats, Needs Attention <=2-tap actions, Vacant flats, Recent payments, and live invalidation on payment', async () => {
    const user = userEvent.setup();
    setMockOwnerAbsorbedPaise(125000);
    const { container } = renderDashboard('/', 'light');

    // Hero & Needs Attention overdue item (Aarav Mehta · Flat 1A · ₹9,000 overdue)
    expect(await screen.findByTestId('hero-collection-card')).toBeInTheDocument();
    const attentionCard = await screen.findByTestId('attention-card-ten_1a_active');
    expect(attentionCard).toHaveTextContent('Flat 1A · Aarav Mehta');
    expect(attentionCard).toHaveTextContent('₹9,000');
    expect(within(attentionCard).getByRole('link', { name: /call aarav mehta/i })).toHaveAttribute(
      'href',
      'tel:+919876543210'
    );

    // Quick stats & optional insights visible
    expect(screen.getByText('Overdue')).toBeInTheDocument();
    expect(screen.getByText('Pending')).toBeInTheDocument();
    expect(screen.getByText('Credit')).toBeInTheDocument();
    expect(screen.getByText('Occupancy')).toBeInTheDocument();
    expect(screen.getByText('3 / 6')).toBeInTheDocument();
    expect(screen.getByText(/deposits held/i)).toBeInTheDocument();
    expect(screen.getByText(/owner-absorbed/i)).toBeInTheDocument();

    // Recent payments & Vacant flats chips
    expect(screen.getByTestId('recent-payments-list')).toHaveTextContent('Aarav Mehta');
    const vacantChips = screen.getByTestId('vacant-flats-chips');
    expect(vacantChips).toHaveTextContent('Flat 2A');
    expect(vacantChips).toHaveTextContent('Studio 1');

    // <= 2-tap action: Record payment from Needs Attention -> immediately invalidates dashboard & clears overdue
    await user.click(
      within(attentionCard).getByRole('button', { name: /record payment for flat 1a/i })
    );
    await user.click(await screen.findByRole('button', { name: /confirm payment · ₹9,000/i }));

    await waitFor(() => {
      expect(screen.queryByTestId('attention-card-ten_1a_active')).not.toBeInTheDocument();
    });

    // Axe accessibility check on mobile light theme
    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([]);
  });

  it('supports <= 2-tap Add late fee from Needs Attention and updates overdue totals', async () => {
    const user = userEvent.setup();
    renderDashboard('/');

    const attentionCard = await screen.findByTestId('attention-card-ten_1a_active');
    await user.click(
      within(attentionCard).getByRole('button', { name: /add late fee for flat 1a/i })
    );
    expect(await screen.findByRole('heading', { name: /add manual charge/i })).toBeInTheDocument();

    // Default is Late Fee ₹500 (50,000 paise) -> submit
    await user.click(screen.getByRole('button', { name: /^add charge$/i }));

    await waitFor(() => {
      expect(screen.getByTestId('attention-card-ten_1a_active')).toHaveTextContent('₹9,500');
    });
  });

  it('opens the metric definitions info sheet from the Hero card', async () => {
    const user = userEvent.setup();
    renderDashboard('/');

    await screen.findByTestId('hero-collection-card');
    await user.click(screen.getByRole('button', { name: /explain dashboard metrics/i }));

    const infoContent = await screen.findByTestId('dashboard-info-content');
    expect(infoContent).toHaveTextContent('Collected');
    expect(infoContent).toHaveTextContent('Expected');
    expect(infoContent).toHaveTextContent('Pending');
    expect(infoContent).toHaveTextContent('Overdue');
    expect(infoContent).toHaveTextContent('Credit');
    expect(infoContent).toHaveTextContent('Occupancy');
  });

  it('persists month switcher in URL search params and property filter in URL + localStorage', async () => {
    const user = userEvent.setup();
    const currentMonth = getCurrentMonthIst();
    const prevMonth = shiftMonth(currentMonth, -1);

    renderDashboard('/');
    expect(await screen.findByTestId('active-month-label')).toHaveTextContent(
      formatMonthShort(currentMonth)
    );

    // Step to previous month
    await user.click(screen.getByRole('button', { name: /previous month/i }));
    await waitFor(() => {
      expect(screen.getByTestId('active-month-label')).toHaveTextContent(
        formatMonthShort(prevMonth)
      );
      expect(screen.getByTestId('location-search').textContent).toContain(`month=${prevMonth}`);
    });

    // Switch property filter to Kaveri Villa
    await user.click(screen.getByRole('button', { name: /all properties/i }));
    await user.click(await screen.findByRole('option', { name: 'Kaveri Villa' }));

    await waitFor(() => {
      expect(window.localStorage.getItem(PROPERTY_FILTER_STORAGE_KEY)).toBe('prop_kaveri_02');
      expect(screen.getByTestId('location-search').textContent).toContain(
        'property_id=prop_kaveri_02'
      );
      expect(screen.getByText('1 / 1')).toBeInTheDocument();
    });
  });

  it('renders desktop layout with sortable Who Owes table and passes axe in dark mode', async () => {
    mockViewport({ desktop: true, reducedMotion: true });
    const user = userEvent.setup();
    const { container } = renderDashboard('/', 'dark');

    const table = await screen.findByTestId('who-owes-table');
    expect(table).toHaveTextContent('Flat 1A · Aarav Mehta');
    expect(table).toHaveTextContent('Ground Floor · Rohan Kulkarni');

    // Change sort to Highest due
    await user.click(screen.getByRole('button', { name: /overdue & age/i }));
    await user.click(await screen.findByRole('option', { name: 'Highest due' }));

    await waitFor(() => {
      const currentTable = screen.getByTestId('who-owes-table');
      const rows = within(currentTable).getAllByRole('row');
      // Header + 2 rows; Rohan owes ₹12,000 > Aarav ₹9,000
      expect(rows[1]).toHaveTextContent('Rohan Kulkarni');
    });

    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([]);
  });

  it('renders Quick Actions FAB menu with Record payment, Add bill, and Add tenant', async () => {
    const user = userEvent.setup();
    renderDashboard('/');
    await screen.findByTestId('hero-collection-card');

    await user.click(screen.getByRole('button', { name: /quick actions/i }));
    const menu = await screen.findByRole('menu', { name: /quick actions/i });
    expect(within(menu).getByRole('menuitem', { name: /record payment/i })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: /add bill/i })).toHaveAttribute(
      'href',
      '/bills'
    );
    expect(within(menu).getByRole('menuitem', { name: /add tenant/i })).toHaveAttribute(
      'href',
      '/tenants'
    );
  });

  it('renders new-account empty state with Add your first property CTA when total units === 0', async () => {
    clearPropertiesMocksForEmptyTest();
    renderDashboard('/');

    expect(await screen.findByText(/welcome to house, vikram/i)).toBeInTheDocument();
    const cta = screen.getByRole('link', { name: /add your first property/i });
    expect(cta).toHaveAttribute('href', '/properties');
  });

  it('renders celebratory All rent collected state when overdue === 0 and pending === 0', async () => {
    const user = userEvent.setup();
    renderDashboard('/');

    // Clear Aarav's overdue ₹9,000 and Rohan's upcoming ₹12,000 by paying them via UI / mock
    const attentionCard = await screen.findByTestId('attention-card-ten_1a_active');
    await user.click(
      within(attentionCard).getByRole('button', { name: /record payment for flat 1a/i })
    );
    await user.click(await screen.findByRole('button', { name: /confirm payment · ₹9,000/i }));

    await waitFor(() => {
      expect(screen.queryByTestId('attention-card-ten_1a_active')).not.toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // Also pay Rohan's ₹12,000 upcoming due
    const payButtons = await screen.findAllByRole('button', { name: /^pay$/i });
    await user.click(payButtons[0]!);
    await user.click(await screen.findByRole('button', { name: /confirm payment · ₹12,000/i }));

    await waitFor(() => {
      expect(screen.getByTestId('all-collected-banner')).toBeInTheDocument();
    });
    expect(screen.getByText(/all rent collected!/i)).toBeInTheDocument();
  });

  it('renders error state with retry button when summary request fails', async () => {
    server.use(
      http.get('*/api/v1/dashboard/summary', () =>
        mockErrorJson(500, 'internal_error', 'Dashboard aggregation failed.')
      )
    );

    renderDashboard('/');
    expect(
      await screen.findByText(/unable to load dashboard/i, {}, { timeout: 5000 })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });
});
