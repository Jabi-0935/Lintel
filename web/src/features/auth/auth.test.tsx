import { StrictMode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { ToastProvider } from '@/components/Toast';
import { AuthProvider, useAuth } from '@/lib/auth';
import { createQueryClient } from '@/lib/queryClient';
import { ThemeProvider } from '@/lib/theme';
import { server } from '@/mocks/server';
import { ForgotPasswordPage } from './ForgotPasswordPage';
import { LoginPage } from './LoginPage';
import { RegisterPage } from './RegisterPage';
import { ResetPasswordPage } from './ResetPasswordPage';

function renderAuthRoute(initialPath: string) {
  const queryClient = createQueryClient();
  return render(
    <ThemeProvider defaultTheme="light">
      <QueryClientProvider client={queryClient}>
        <AuthProvider skipBootstrap>
          <ToastProvider>
            <MemoryRouter initialEntries={[initialPath]}>
              <Routes>
                <Route path="/login" element={<LoginPage />} />
                <Route path="/register" element={<RegisterPage />} />
                <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                <Route path="/reset-password" element={<ResetPasswordPage />} />
                <Route path="/" element={<div>Dashboard Home</div>} />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

describe('Auth screens', () => {
  it('logs in with valid credentials and shows error for invalid credentials', async () => {
    const user = userEvent.setup();
    renderAuthRoute('/login');

    await user.type(screen.getByLabelText(/email/i), 'vikram.rao@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'wrongpass');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid email or password/i);

    await user.clear(screen.getByLabelText(/^password/i));
    await user.type(screen.getByLabelText(/^password/i), 'Password123!');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() => {
      expect(screen.getByText('Dashboard Home')).toBeInTheDocument();
    });
  });

  it('registers a new owner account and displays password strength', async () => {
    const user = userEvent.setup();
    renderAuthRoute('/register');

    await user.type(screen.getByLabelText(/full name/i), 'Ananya Sharma');
    await user.type(screen.getByLabelText(/email/i), 'ananya@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'StrongPass123!');

    expect(screen.getByText(/strong password/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      expect(screen.getByText('Dashboard Home')).toBeInTheDocument();
    });
  });

  it('submits forgot-password and handles expired reset-password token', async () => {
    const user = userEvent.setup();
    renderAuthRoute('/forgot-password');

    await user.type(screen.getByLabelText(/email/i), 'vikram.rao@example.com');
    await user.click(screen.getByRole('button', { name: /send reset link/i }));

    expect(await screen.findByText(/check your inbox/i)).toBeInTheDocument();

    renderAuthRoute('/reset-password?token=expired-token');
    await user.type(screen.getByLabelText(/^new password/i), 'NewPassword123!');
    await user.type(screen.getByLabelText(/confirm password/i), 'NewPassword123!');
    await user.click(screen.getByRole('button', { name: /reset password/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/expired/i);
  });

  it('persists session on page reload under React StrictMode with a single refresh request', async () => {
    window.localStorage.setItem('house-has-session', '1');
    let refreshCalls = 0;

    server.use(
      http.post('*/api/v1/auth/refresh', () => {
        refreshCalls += 1;
        // Simulate real refresh token rotation: a second concurrent call with stale token fails
        if (refreshCalls > 1) {
          return HttpResponse.json(
            {
              error: {
                code: 'token_reused',
                message: 'Refresh token reuse detected.',
              },
            },
            { status: 401 }
          );
        }
        return HttpResponse.json({
          user: {
            id: '507f1f77bcf86cd799439011',
            email: 'vikram.rao@example.com',
            name: 'Vikram Rao',
            phone: '+91 98450 12345',
            roles: ['owner'],
            is_active: true,
            created_at: '2026-01-01T09:00:00Z',
            updated_at: '2026-03-01T09:00:00Z',
          },
          access_token: 'rotated_access_token_1',
          expires_in: 900,
        });
      })
    );

    function SessionProbe() {
      const { isLoading, isAuthenticated, user } = useAuth();
      if (isLoading) return <div>Loading session...</div>;
      return (
        <div data-testid="session-probe">
          {isAuthenticated ? `Authenticated: ${user?.name}` : 'Signed out'}
        </div>
      );
    }

    const queryClient = createQueryClient();
    render(
      <StrictMode>
        <ThemeProvider defaultTheme="light">
          <QueryClientProvider client={queryClient}>
            <AuthProvider>
              <ToastProvider>
                <SessionProbe />
              </ToastProvider>
            </AuthProvider>
          </QueryClientProvider>
        </ThemeProvider>
      </StrictMode>
    );

    expect(await screen.findByTestId('session-probe')).toHaveTextContent(
      'Authenticated: Vikram Rao'
    );
    expect(refreshCalls).toBe(1);
    expect(window.localStorage.getItem('house-has-session')).toBe('1');
    window.localStorage.removeItem('house-has-session');
  });
});
