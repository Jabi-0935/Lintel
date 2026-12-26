import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { http, HttpResponse } from 'msw';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserOut } from '@/api';
import { ToastProvider } from '@/components/Toast';
import { AuthProvider } from '@/lib/auth';
import { createQueryClient } from '@/lib/queryClient';
import { ThemeProvider } from '@/lib/theme';
import { server } from '@/mocks/server';
import { PropertiesListPage } from './PropertiesListPage';
import { PropertyDetailPage } from './PropertyDetailPage';
import {
  clearPropertiesMocksForEmptyTest,
  mockPortfolioStore,
  resetPropertiesMocks,
} from './mocks';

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

function renderPropertiesApp(initialPath = '/properties', theme: 'light' | 'dark' = 'light') {
  const qc = createQueryClient();
  return render(
    <ThemeProvider defaultTheme={theme}>
      <QueryClientProvider client={qc}>
        <AuthProvider initialUser={MOCK_OWNER} skipBootstrap>
          <ToastProvider>
            <MemoryRouter initialEntries={[initialPath]}>
              <Routes>
                <Route path="/properties" element={<PropertiesListPage />} />
                <Route path="/properties/:id" element={<PropertyDetailPage />} />
                <Route path="/units/:id" element={<div>Unit Detail Stub</div>} />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

describe('Properties feature', () => {
  beforeEach(() => {
    resetPropertiesMocks();
  });

  it('renders properties list, supports search, and loads next cursor page', async () => {
    const user = userEvent.setup();
    for (let i = 4; i <= 24; i += 1) {
      mockPortfolioStore.properties.push({
        id: `prop_extra_${i}`,
        owner_id: MOCK_OWNER.id,
        name: `Building ${i}`,
        type: 'apartment_building',
        address_line: `${i} Main Road`,
        city: 'Bengaluru',
        state: 'Karnataka',
        pincode: '560001',
        notes: null,
        utility_connections: [],
        archived_at: null,
        created_at: '2026-02-01T09:00:00Z',
        updated_at: '2026-02-01T09:00:00Z',
      });
    }

    renderPropertiesApp('/properties');

    expect(await screen.findByText('Sunrise Apartments')).toBeInTheDocument();
    expect(screen.getByText('Kaveri Villa')).toBeInTheDocument();

    const loadMoreBtn = screen.getByRole('button', { name: /load more properties/i });
    await user.click(loadMoreBtn);
    expect(await screen.findByText('Building 24')).toBeInTheDocument();

    const searchInput = screen.getByRole('searchbox', { name: /search properties/i });
    await user.type(searchInput, 'Kaveri');

    await waitFor(() => {
      expect(screen.getByText('Kaveri Villa')).toBeInTheDocument();
      expect(screen.queryByText('Sunrise Apartments')).not.toBeInTheDocument();
    });
  });

  it('renders empty state and error state with retry', async () => {
    const user = userEvent.setup();
    clearPropertiesMocksForEmptyTest();
    const { unmount } = renderPropertiesApp('/properties');

    expect(await screen.findByText(/add your first property/i)).toBeInTheDocument();
    unmount();

    server.use(
      http.get('*/api/v1/properties', () =>
        HttpResponse.json(
          {
            error: {
              code: 'server_error',
              message: 'Temporary database timeout',
              request_id: 'req_err_1',
            },
          },
          { status: 500 }
        )
      )
    );

    renderPropertiesApp('/properties');
    expect(
      await screen.findByText(/temporary database timeout/i, {}, { timeout: 6000 })
    ).toBeInTheDocument();

    server.resetHandlers();
    resetPropertiesMocks();
    await user.click(screen.getByRole('button', { name: /retry/i }));
    expect(await screen.findByText('Sunrise Apartments')).toBeInTheDocument();
  });

  it('creates a property and maps property_name_taken 409 error', async () => {
    const user = userEvent.setup();
    renderPropertiesApp('/properties');

    await screen.findByText('Sunrise Apartments');
    await user.click(screen.getAllByRole('button', { name: /add property/i })[0]!);

    await user.type(screen.getByLabelText(/property name/i), 'Sunrise Apartments');
    await user.type(screen.getByLabelText(/pincode/i), '560038');
    await user.type(screen.getByLabelText(/^address$/i), '10 Park Lane');
    await user.type(screen.getByLabelText(/city/i), 'Bengaluru');
    await user.type(screen.getByLabelText(/state/i), 'Karnataka');

    await user.click(screen.getByRole('button', { name: /save property/i }));
    expect(
      await screen.findByText(/already have an active property with this name/i)
    ).toBeInTheDocument();

    const nameInput = screen.getByLabelText(/property name/i);
    await user.clear(nameInput);
    await user.type(nameInput, 'Lotus Residency');
    await user.click(screen.getByRole('button', { name: /save property/i }));

    expect(await screen.findByRole('heading', { name: 'Lotus Residency' })).toBeInTheDocument();
  });

  it('copies property utility meter number and offers Archive instead on entity_in_use delete', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const { unmount } = renderPropertiesApp('/properties/prop_mg_studio_03');
    expect(await screen.findByRole('heading', { name: 'MG Road Studio' })).toBeInTheDocument();
    expect(screen.getByText('Studio 1')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /archive property/i }));
    await user.click(screen.getByRole('button', { name: /delete permanently/i }));

    expect(
      (await screen.findAllByText(/cannot permanently delete mg road studio/i)).length
    ).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: /archive property instead/i }));

    expect(await screen.findByText(/this property is/i)).toBeInTheDocument();
    unmount();

    // Also test copy button on Sunrise Apartments
    renderPropertiesApp('/properties/prop_sunrise_01');
    expect(await screen.findByRole('heading', { name: 'Sunrise Apartments' })).toBeInTheDocument();
    const copyBtns = screen.getAllByRole('button', { name: /copy electricity/i });
    await user.click(copyBtns[0]!);
    expect(writeText).toHaveBeenCalledWith('CM-99104');
    expect(await screen.findByText(/copied meter number/i)).toBeInTheDocument();
  });

  it('toggles Show archived on PropertiesListPage and passes axe in dark theme', async () => {
    const user = userEvent.setup();
    const { container } = renderPropertiesApp('/properties', 'dark');

    await screen.findByText('Sunrise Apartments');

    // Archive MG Road Studio first via store to verify Show archived toggle
    const mg = mockPortfolioStore.properties.find((p) => p.id === 'prop_mg_studio_03');
    if (mg) mg.archived_at = '2026-03-05T00:00:00Z';

    const showArchivedBtn = screen.getByRole('button', { name: /archived/i });
    await user.click(showArchivedBtn);

    await waitFor(() => {
      const card = screen.getByText('MG Road Studio').closest('[role="button"]');
      expect(card).not.toBeNull();
      expect(within(card as HTMLElement).getByText('Archived')).toBeInTheDocument();
    });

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
});
