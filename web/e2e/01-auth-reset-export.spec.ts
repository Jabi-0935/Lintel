import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  API_BASE_URL,
  fetchResetTokenFromMailpit,
  makeOwnerCredentials,
  registerViaUi,
} from './helpers';

test.describe('Auth, Reload Persistence, Password Reset & Data Export', () => {
  test('register, reload persistence, profile edit, export zip, forgot/reset password, and rate limit', async ({
    page,
    request,
  }) => {
    const owner = makeOwnerCredentials('auth');
    const updatedName = `${owner.name} Updated`;
    const newPassword = 'NewHouseE2e#2026!';

    // 1. Register via UI
    await registerViaUi(page, owner);
    await expect(page.getByText(/Welcome to House/i)).toBeVisible();

    // 2. Reload page — verifies <StrictMode> single-flight cookie refresh keeps user signed in
    await page.reload();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText(/Welcome to House/i)).toBeVisible();

    // 3. Edit profile & export owner data ZIP from /menu
    await page.goto('/menu');
    await expect(page.getByText(owner.email)).toBeVisible();

    await page.getByRole('button', { name: 'Edit' }).click();
    await page.getByLabel('Full name').fill(updatedName);
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.locator('#main-content').getByText(updatedName)).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Export my data/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.zip$/i);
    const zipPath = await download.path();
    expect(zipPath).toBeTruthy();
    const zipBuf = fs.readFileSync(zipPath!);
    expect(zipBuf.length).toBeGreaterThan(100);
    // ZIP magic bytes: 'PK' (0x50 0x4B)
    expect(zipBuf[0]).toBe(0x50);
    expect(zipBuf[1]).toBe(0x4b);

    // 4. Logout -> Login
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);

    await page.getByLabel('Email').fill(owner.email);
    await page.getByLabel('Password', { exact: true }).fill(owner.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/$/);

    // 5. Logout -> Forgot password -> Mailpit token -> Reset password -> Login with new password
    await page.goto('/menu');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);

    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await expect(page).toHaveURL(/\/forgot-password$/);
    await expect(page.getByRole('heading', { name: 'Reset password' })).toBeVisible();
    await page.getByLabel('Email').fill(owner.email);
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.getByText('Check your inbox')).toBeVisible();

    const resetToken = await fetchResetTokenFromMailpit(request, owner.email);
    expect(resetToken.length).toBeGreaterThan(10);

    await page.goto(`/reset-password?token=${encodeURIComponent(resetToken)}`);
    await expect(page.getByRole('heading', { name: 'Set a new password' })).toBeVisible();
    await page.getByLabel('New password', { exact: true }).fill(newPassword);
    await page.getByLabel('Confirm password').fill(newPassword);
    await page.getByRole('button', { name: 'Reset password' }).click();
    await expect(page.getByText('Password updated')).toBeVisible();

    await page.getByRole('button', { name: 'Sign in with new password' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();

    await page.getByLabel('Email').fill(owner.email);
    await page.getByLabel('Password', { exact: true }).fill(newPassword);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/$/);

    // 6. Rate-limit smoke on a dedicated synthetic email (triggers 429 and verifies UI error)
    await page.goto('/menu');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);

    const rateEmail = `ratelimit-${Date.now()}@example.com`;
    let hit429 = false;
    for (let i = 0; i < 45; i += 1) {
      const res = await request.post(`${API_BASE_URL}/auth/login`, {
        data: { email: rateEmail, password: 'WrongPassword123' },
      });
      if (res.status() === 429) {
        hit429 = true;
        break;
      }
    }
    expect(hit429).toBe(true);

    await page.getByLabel('Email').fill(rateEmail);
    await page.getByLabel('Password', { exact: true }).fill('WrongPassword123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toContainText(/Too many sign-in attempts/i);
  });
});
