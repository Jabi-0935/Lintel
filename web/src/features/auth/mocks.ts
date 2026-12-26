import { http, HttpResponse } from 'msw';
import type {
  ChangePasswordRequest,
  LoginRequest,
  RegisterRequest,
  ResetPasswordRequest,
  UpdateMeRequest,
  UserOut,
} from '@/api';

const BASE = '*/api/v1';

interface MockAccount {
  user: UserOut;
  password: string;
}

const DEFAULT_USER: UserOut = {
  id: '507f1f77bcf86cd799439011',
  email: 'vikram.rao@example.com',
  name: 'Vikram Rao',
  phone: '+91 98450 12345',
  roles: ['owner'],
  is_active: true,
  created_at: '2026-01-01T09:00:00Z',
  updated_at: '2026-03-01T09:00:00Z',
  last_login_at: '2026-03-10T09:00:00Z',
};

let accounts: MockAccount[] = [{ user: { ...DEFAULT_USER }, password: 'Password123!' }];
let activeUserId: string | null = DEFAULT_USER.id;
let tokenSeq = 1;

export function resetAuthMocks(): void {
  accounts = [{ user: { ...DEFAULT_USER }, password: 'Password123!' }];
  activeUserId = DEFAULT_USER.id;
  tokenSeq = 1;
}

function errorJson(
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>
) {
  return HttpResponse.json(
    {
      error: {
        code,
        message,
        details,
        request_id: `req_mock_${Date.now()}`,
      },
    },
    { status }
  );
}

function nextAccessToken(userId: string): string {
  tokenSeq += 1;
  return `mock_access_${userId}_${tokenSeq}`;
}

export const authHandlers = [
  http.get(`${BASE}/health`, () => {
    return HttpResponse.json({ status: 'ok', db: 'ok', storage: 'ok' });
  }),

  http.get(`${BASE}/version`, () => {
    return HttpResponse.json({ version: '0.1.0-mock', env: 'dev' });
  }),

  http.post(`${BASE}/auth/register`, async ({ request }) => {
    const body = (await request.json()) as RegisterRequest;
    const email = body.email.trim().toLowerCase();
    if (accounts.some((a) => a.user.email === email)) {
      return errorJson(409, 'email_taken', 'An account with this email already exists.');
    }
    if (!body.password || body.password.length < 8) {
      return errorJson(422, 'validation_error', 'Password must be at least 8 characters.', {
        fields: [{ loc: ['body', 'password'], msg: 'Ensure this value has at least 8 characters' }],
      });
    }
    const now = new Date().toISOString();
    const newUser: UserOut = {
      id: `507f1f77bcf86cd79943${String(accounts.length + 1000)}`,
      email,
      name: body.name.trim(),
      phone: body.phone ?? null,
      roles: ['owner'],
      is_active: true,
      created_at: now,
      updated_at: now,
      last_login_at: now,
    };
    accounts.push({ user: newUser, password: body.password });
    activeUserId = newUser.id;
    return HttpResponse.json(
      {
        user: newUser,
        access_token: nextAccessToken(newUser.id),
        expires_in: 900,
      },
      { status: 201 }
    );
  }),

  http.post(`${BASE}/auth/login`, async ({ request }) => {
    const body = (await request.json()) as LoginRequest;
    const email = body.email.trim().toLowerCase();
    const found = accounts.find((a) => a.user.email === email);
    if (!found || found.password !== body.password) {
      return errorJson(401, 'invalid_credentials', 'Invalid email or password.');
    }
    activeUserId = found.user.id;
    return HttpResponse.json({
      user: found.user,
      access_token: nextAccessToken(found.user.id),
      expires_in: 900,
    });
  }),

  http.post(`${BASE}/auth/refresh`, () => {
    const found = accounts.find((a) => a.user.id === activeUserId);
    if (!found) {
      return errorJson(401, 'unauthorized', 'Refresh session expired.');
    }
    return HttpResponse.json({
      user: found.user,
      access_token: nextAccessToken(found.user.id),
      expires_in: 900,
    });
  }),

  http.post(`${BASE}/auth/logout`, () => {
    activeUserId = null;
    return new HttpResponse(null, { status: 204 });
  }),

  http.post(`${BASE}/auth/change-password`, async ({ request }) => {
    const body = (await request.json()) as ChangePasswordRequest;
    const found = accounts.find((a) => a.user.id === activeUserId);
    if (!found) {
      return errorJson(401, 'unauthorized', 'Authentication required.');
    }
    if (found.password !== body.current_password) {
      return errorJson(400, 'invalid_credentials', 'Current password is incorrect.');
    }
    found.password = body.new_password;
    return new HttpResponse(null, { status: 204 });
  }),

  http.post(`${BASE}/auth/forgot-password`, async ({ request }) => {
    await request.json();
    return HttpResponse.json(
      {
        message: 'If that email is registered, we have sent a 30-minute reset link.',
      },
      { status: 202 }
    );
  }),

  http.post(`${BASE}/auth/reset-password`, async ({ request }) => {
    const body = (await request.json()) as ResetPasswordRequest;
    if (body.token === 'expired-token') {
      return errorJson(400, 'invalid_token', 'This reset link has expired or already been used.');
    }
    if (accounts[0]) {
      accounts[0].password = body.new_password;
    }
    return HttpResponse.json({
      message: 'Your password has been updated. All active sessions have been signed out.',
    });
  }),

  http.get(`${BASE}/me`, ({ request }) => {
    const auth = request.headers.get('Authorization');
    if (!auth || !auth.startsWith('Bearer ')) {
      return errorJson(401, 'unauthorized', 'Authentication required.');
    }
    const found = accounts.find((a) => a.user.id === activeUserId) ?? accounts[0];
    if (!found) {
      return errorJson(401, 'unauthorized', 'Authentication required.');
    }
    return HttpResponse.json(found.user);
  }),

  http.patch(`${BASE}/me`, async ({ request }) => {
    const auth = request.headers.get('Authorization');
    if (!auth || !auth.startsWith('Bearer ')) {
      return errorJson(401, 'unauthorized', 'Authentication required.');
    }
    const body = (await request.json()) as UpdateMeRequest;
    const found = accounts.find((a) => a.user.id === activeUserId) ?? accounts[0];
    if (!found) {
      return errorJson(401, 'unauthorized', 'Authentication required.');
    }
    found.user = {
      ...found.user,
      ...(typeof body.name === 'string' && body.name.length > 0 ? { name: body.name } : {}),
      ...(body.phone !== undefined ? { phone: body.phone } : {}),
      updated_at: new Date().toISOString(),
    };
    return HttpResponse.json(found.user);
  }),

  http.get(`${BASE}/me/export`, ({ request }) => {
    const auth = request.headers.get('Authorization');
    if (!auth || !auth.startsWith('Bearer ')) {
      return errorJson(401, 'unauthorized', 'Authentication required.');
    }
    // Minimal valid empty ZIP end-of-central-directory record (22 bytes)
    const zipBytes = new Uint8Array([
      0x50, 0x4b, 0x05, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]);
    return new HttpResponse(zipBytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="house-export-2026-03-15.zip"',
        'Cache-Control': 'no-store',
      },
    });
  }),
];
