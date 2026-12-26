import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { apiJson, daysAgoIstIso, registerOwnerViaApi, signInViaUi } from './helpers';
import { uniqueRunId } from './fixtures';

const PROTECTED_ROUTES = [
  '/',
  '/properties',
  '/money',
  '/bills',
  '/documents',
  '/tenants',
  '/menu',
];

test.describe('Accessibility (@axe-core/playwright), Light/Dark Themes & Offline Banner', () => {
  test('zero critical axe violations across core routes in light and dark themes + offline banner', async ({
    page,
    request,
    context,
  }) => {
    const auth = await registerOwnerViaApi(request, 'a11y');
    const prop = await apiJson<{ id: string }>(request, auth.accessToken, 'POST', '/properties', {
      name: `A11y Villa ${uniqueRunId('prop')}`,
      type: 'villa',
      address_line: '101 Indiranagar',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560038',
    });
    const unit = await apiJson<{ id: string }>(
      request,
      auth.accessToken,
      'POST',
      `/properties/${prop.id}/units`,
      { name: 'Villa 1', listed_rent_paise: 2500000 }
    );
    const tenant = await apiJson<{ id: string }>(request, auth.accessToken, 'POST', '/tenants', {
      full_name: `A11y Tenant ${uniqueRunId('ten')}`,
      phone: '+919866677788',
    });
    await apiJson(request, auth.accessToken, 'POST', '/tenancies', {
      unit_id: unit.id,
      tenant_id: tenant.id,
      start_date: daysAgoIstIso(10),
      agreed_rent_paise: 2500000,
      billing_day: 1,
      grace_days: 5,
      first_period_mode: 'full',
    });

    // Check /login in light and dark before signing in
    for (const theme of ['light', 'dark'] as const) {
      await page.addInitScript((t) => {
        window.localStorage.setItem('house-theme', t);
      }, theme);
      await page.goto('/login');
      await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();

      const loginResults = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      const loginCritical = loginResults.violations.filter((v) => v.impact === 'critical');
      expect(loginCritical, `/login (${theme}) critical axe violations`).toEqual([]);
    }

    // Sign in and audit all protected routes in light & dark themes
    await signInViaUi(page, auth.owner);

    for (const theme of ['light', 'dark'] as const) {
      await page.goto('/menu');
      await page
        .getByRole('radio', { name: theme === 'light' ? 'Light' : 'Dark', exact: true })
        .click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

      for (const route of PROTECTED_ROUTES) {
        await page.goto(route);
        await page.waitForLoadState('networkidle');
        const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();

        const critical = results.violations.filter((v) => v.impact === 'critical');
        const serious = results.violations.filter((v) => v.impact === 'serious');

        if (serious.length > 0) {
          console.log(
            `[axe-serious] ${route} (${theme}):`,
            serious.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)
          );
        }
        expect(critical, `${route} (${theme}) critical axe violations`).toEqual([]);
      }
    }

    // Offline banner smoke
    await page.goto('/');
    await expect(page.getByTestId('hero-collection-card')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await context.setOffline(true);
    await expect(page.getByText(/You are currently offline/i)).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByText(/You are currently offline/i)).toHaveCount(0);
  });
});
