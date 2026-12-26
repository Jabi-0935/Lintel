import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { uniqueRunId } from './fixtures';

export const API_BASE_URL = `http://${process.env.E2E_API_HOST ?? '127.0.0.1'}:${process.env.E2E_API_PORT ?? '8001'}/api/v1`;
export const MAILPIT_API_URL = process.env.MAILPIT_API_URL ?? 'http://127.0.0.1:8025/api/v1';

export interface OwnerCredentials {
  name: string;
  email: string;
  phone: string;
  password: string;
}

export interface ApiAuthSession {
  owner: OwnerCredentials;
  accessToken: string;
  userId: string;
}

export function makeOwnerCredentials(tag = 'owner'): OwnerCredentials {
  const id = uniqueRunId(tag);
  return {
    name: `Owner ${id}`,
    email: `${id}@example.com`,
    phone: '+919845012345',
    password: 'HouseE2e#2026!',
  };
}

export function todayIstIso(): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(new Date());
}

export function daysAgoIstIso(days: number): string {
  const d = new Date(Date.now() - days * 86_400_000);
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(d);
}

/**
 * Registers a brand new owner directly via the real API and returns bearer token.
 */
export async function registerOwnerViaApi(
  request: APIRequestContext,
  tag = 'owner'
): Promise<ApiAuthSession> {
  const owner = makeOwnerCredentials(tag);
  const res = await request.post(`${API_BASE_URL}/auth/register`, {
    data: {
      name: owner.name,
      email: owner.email,
      phone: owner.phone,
      password: owner.password,
    },
  });
  expect(res.status(), `Failed to register owner ${owner.email}`).toBe(201);
  const body = (await res.json()) as {
    access_token: string;
    user: { id: string };
  };
  return {
    owner,
    accessToken: body.access_token,
    userId: body.user.id,
  };
}

/**
 * Signs in an existing owner through the real /login UI so cookies & React state
 * match an authentic browser session.
 */
export async function signInViaUi(
  page: Page,
  creds: { email: string; password: string }
): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(creds.email);
  await page.getByLabel('Password', { exact: true }).fill(creds.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/$/);
}

/**
 * Registers a brand new owner via the real /register UI.
 */
export async function registerViaUi(page: Page, creds: OwnerCredentials): Promise<void> {
  await page.goto('/register');
  await page.getByLabel('Full name').fill(creds.name);
  await page.getByLabel('Email').fill(creds.email);
  await page.getByLabel('Phone (optional)').fill(creds.phone);
  await page.getByLabel('Password', { exact: true }).fill(creds.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/$/);
}

interface MailpitMessageSummary {
  ID: string;
  Subject: string;
  To: Array<{ Address: string }>;
}

interface MailpitMessageDetail {
  ID: string;
  Text?: string;
  HTML?: string;
}

/**
 * Polls Mailpit API for the latest email sent to `recipientEmail` matching `subjectContains`
 * and extracts the password reset token from the reset-password URL.
 */
export async function fetchResetTokenFromMailpit(
  request: APIRequestContext,
  recipientEmail: string
): Promise<string> {
  let token = '';
  await expect
    .poll(
      async () => {
        const listRes = await request.get(`${MAILPIT_API_URL}/messages?limit=50`);
        if (!listRes.ok()) return '';
        const data = (await listRes.json()) as { messages?: MailpitMessageSummary[] };
        const matched = (data.messages ?? []).find(
          (m) =>
            m.To?.some((t) => t.Address.toLowerCase() === recipientEmail.toLowerCase()) &&
            m.Subject.toLowerCase().includes('reset')
        );
        if (!matched) return '';

        const detailRes = await request.get(`${MAILPIT_API_URL}/message/${matched.ID}`);
        if (!detailRes.ok()) return '';
        const detail = (await detailRes.json()) as MailpitMessageDetail;
        const body = `${detail.Text ?? ''}\n${detail.HTML ?? ''}`;
        const match = body.match(/reset-password\?token=([A-Za-z0-9_~.-]+)/);
        if (match?.[1]) {
          token = decodeURIComponent(match[1]);
          return token;
        }
        return '';
      },
      {
        message: `Waiting for password reset email in Mailpit for ${recipientEmail}`,
        timeout: 15_000,
        intervals: [300, 500, 1000],
      }
    )
    .not.toBe('');

  return token;
}

export async function apiJson<T>(
  request: APIRequestContext,
  accessToken: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  data?: unknown
): Promise<T> {
  const res = await request.fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    data,
  });
  if (!res.ok()) {
    const text = await res.text();
    throw new Error(`API ${method} ${path} failed (${res.status()}): ${text}`);
  }
  if (res.status() === 204) return undefined as T;
  return (await res.json()) as T;
}

/**
 * Helper to fill MoneyInput cleanly regardless of browser / decimal formatting.
 */
export async function fillMoneyInput(
  locator: ReturnType<Page['getByLabel']>,
  rupeesText: string
): Promise<void> {
  await locator.click();
  await locator.fill('');
  await locator.fill(rupeesText);
}
