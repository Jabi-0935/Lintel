import { expect, test } from '@playwright/test';
import { apiJson, daysAgoIstIso, registerOwnerViaApi, signInViaUi, todayIstIso } from './helpers';
import { uniqueRunId } from './fixtures';

test.describe('Owner Dashboard Live Updates', () => {
  test('record payment from Needs Attention / Who Owes updates hero collected and pending live without reload', async ({
    page,
    request,
    isMobile,
  }) => {
    const auth = await registerOwnerViaApi(request, 'dash');
    const prop = await apiJson<{ id: string }>(request, auth.accessToken, 'POST', '/properties', {
      name: `Oakwood ${uniqueRunId('prop')}`,
      type: 'apartment_building',
      address_line: '99 Koramangala',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560034',
    });
    const unit = await apiJson<{ id: string; name: string }>(
      request,
      auth.accessToken,
      'POST',
      `/properties/${prop.id}/units`,
      { name: 'Flat 501', listed_rent_paise: 1200000 }
    );
    const tenant = await apiJson<{ id: string; full_name: string }>(
      request,
      auth.accessToken,
      'POST',
      '/tenants',
      {
        full_name: `Neha ${uniqueRunId('ten')}`,
        phone: '+919855566677',
      }
    );

    const today = todayIstIso();
    const startIso = daysAgoIstIso(10);
    const tenancy = await apiJson<{ id: string }>(request, auth.accessToken, 'POST', '/tenancies', {
      unit_id: unit.id,
      tenant_id: tenant.id,
      start_date: startIso,
      agreed_rent_paise: 1200000,
      billing_day: 1,
      grace_days: 0,
      first_period_mode: 'full',
    });

    // Add an overdue charge due in the current month (or yesterday if today is the 1st)
    const dueInCurrentMonth =
      today.slice(8, 10) === '01' ? daysAgoIstIso(2) : `${today.slice(0, 8)}01`;
    await apiJson(request, auth.accessToken, 'POST', '/charges', {
      tenancy_id: tenancy.id,
      type: 'other',
      label: 'Overdue Maintenance Fee',
      amount_paise: 500000, // ₹5,000
      due_date: dueInCurrentMonth,
    });

    await signInViaUi(page, auth.owner);
    await expect(page).toHaveURL(/\/$/);

    // Before payment: Hero collected is ₹0, and Flat 501 appears in Needs Attention / Who Owes
    await expect(page.getByTestId('hero-collected-amount')).toContainText('₹0');

    // Verify we don't reload by attaching a window marker
    await page.evaluate(() => {
      (window as unknown as { __noReloadMarker?: string }).__noReloadMarker = 'alive';
    });

    // Record payment in <= 2 taps directly from Needs Attention (mobile) or Who Owes (desktop)
    if (isMobile) {
      await page
        .getByRole('button', { name: new RegExp(`Record payment for ${unit.name}`) })
        .click();
    } else {
      await page.getByRole('button', { name: new RegExp(`Pay ${unit.name}`) }).click();
    }

    await page.getByRole('button', { name: /Confirm Payment/i }).click();
    await expect(page.getByRole('button', { name: /Confirm Payment/i })).toHaveCount(0);

    // Hero collected amount updates live without page reload!
    await expect(page.getByTestId('hero-collected-amount')).not.toHaveText('₹0');
    await expect(page.getByTestId('all-collected-banner')).toBeVisible();

    const marker = await page.evaluate(
      () => (window as unknown as { __noReloadMarker?: string }).__noReloadMarker
    );
    expect(marker).toBe('alive');
  });
});
