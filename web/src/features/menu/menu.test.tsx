import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { http, HttpResponse } from 'msw';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { UserOut } from '@/api';
import { ToastProvider } from '@/components/Toast';
import { AuthProvider } from '@/lib/auth';
import { createQueryClient } from '@/lib/queryClient';
import { ThemeProvider } from '@/lib/theme';
import { server } from '@/mocks/server';
import { MenuPage } from './MenuPage';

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

function renderMenu(theme: 'light' | 'dark' = 'light') {
  const queryClient = createQueryClient();
  return render(
    <ThemeProvider defaultTheme={theme}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider initialUser={MOCK_OWNER} skipBootstrap>
          <ToastProvider>
            <MemoryRouter>
              <MenuPage />
            </MemoryRouter>
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

describe('MenuPage', () => {
  it('switches theme preference via segmented control', async () => {
    const user = userEvent.setup();
    renderMenu();

    const darkBtn = screen.getByRole('radio', { name: /dark/i });
    await user.click(darkBtn);

    expect(darkBtn).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem('house-theme')).toBe('dark');
  });

  it('edits owner profile through ResponsiveSheet', async () => {
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole('button', { name: /^edit$/i }));
    const nameInput = await screen.findByLabelText(/full name/i);
    await user.clear(nameInput);
    await user.type(nameInput, 'Vikram K. Rao');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      expect(screen.getByText('Vikram K. Rao')).toBeInTheDocument();
    });
  });

  it('exports owner data ZIP via GET /me/export and surfaces errors cleanly', async () => {
    const user = userEvent.setup();
    const createObjectURL = vi.fn(() => 'blob:mock-export-zip');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(window.URL, 'createObjectURL', {
      value: createObjectURL,
      configurable: true,
    });
    Object.defineProperty(window.URL, 'revokeObjectURL', {
      value: revokeObjectURL,
      configurable: true,
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const { container } = renderMenu('dark');

    await user.click(screen.getByRole('button', { name: /export my data/i }));

    expect(await screen.findByText(/data export ready/i)).toBeInTheDocument();
    expect(screen.getByText(/downloaded house-export-2026-03-15\.zip/i)).toBeInTheDocument();
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-export-zip');
    expect(clickSpy).toHaveBeenCalledTimes(1);

    // Error state with retry
    server.use(
      http.get('*/api/v1/me/export', () =>
        HttpResponse.json(
          {
            error: {
              code: 'export_failed',
              message: 'Export service temporarily busy.',
            },
          },
          { status: 503 }
        )
      )
    );

    await user.click(screen.getByRole('button', { name: /export my data/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/export service temporarily busy/i);

    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(
      results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([]);

    clickSpy.mockRestore();
  });
});
