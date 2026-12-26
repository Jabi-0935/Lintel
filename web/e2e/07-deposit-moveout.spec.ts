import { expect, test } from '@playwright/test';
import { apiJson, daysAgoIstIso, registerOwnerViaApi, signInViaUi } from './helpers';
import { uniqueRunId } from './fixtures';

test.describe('Security Deposit & Move-out Settlement', () => {
  test('mark deposit received -> 4-step move-out wizard -> commit settlement -> flat vacant & read-only', async ({
    page,
    request,
  }) => {
    const auth = await registerOwnerViaApi(request, 'moveout');
    const prop = await apiJson<{ id: string }>(request, auth.accessToken, 'POST', '/properties', {
      name: `Maple ${uniqueRunId('prop')}`,
      type: 'apartment_building',
      address_line: '55 HSR Layout',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560102',
    });
    const unit = await apiJson<{ id: string; name: string }>(
      request,
      auth.accessToken,
      'POST',
      `/properties/${prop.id}/units`,
      { name: 'Flat 401', listed_rent_paise: 1500000 }
    );
    const tenant = await apiJson<{ id: string; full_name: string }>(
      request,
      auth.accessToken,
      'POST',
      '/tenants',
      {
        full_name: `Siddharth ${uniqueRunId('ten')}`,
        phone: '+919844455566',
      }
    );

    const startIso = daysAgoIstIso(20);
    const billingDay = Math.min(28, Math.max(1, Number.parseInt(startIso.slice(8, 10), 10)));
    const tenancy = await apiJson<{ id: string }>(request, auth.accessToken, 'POST', '/tenancies', {
      unit_id: unit.id,
      tenant_id: tenant.id,
      start_date: startIso,
      agreed_rent_paise: 1500000,
      billing_day: billingDay,
      grace_days: 5,
      first_period_mode: 'full',
      deposit_amount_paise: 4000000, // ₹40,000 expected
    });

    await signInViaUi(page, auth.owner);

    // 1. Mark deposit received on Tenancy Detail
    await page.goto(`/tenancies/${tenancy.id}`);
    await page.getByRole('button', { name: 'Mark Deposit Received' }).click();
    await page.getByRole('button', { name: 'Save Deposit' }).click();
    await expect(page.getByText('Received').first()).toBeVisible();
    await expect(page.getByText('₹40,000').first()).toBeVisible();

    // 2. Start 4-step Move-Out Settlement Wizard
    await page.getByRole('link', { name: /Start Move-Out Settlement/i }).click();
    await expect(page).toHaveURL(new RegExp(`/tenancies/${tenancy.id}/move-out$`));

    // Step 1: Move-out Date & Last Rent
    await expect(page.getByText('Step 1 of 4 · Move-out Date & Last Rent')).toBeVisible();
    await page.getByRole('radio', { name: /None \(cancel last charge\)/i }).click();
    await page.getByRole('button', { name: 'Next: Review Dues' }).click();

    // Step 2: Dues & Credit Summary
    await expect(page.getByText('Step 2 of 4 · Dues & Credit Summary')).toBeVisible();
    await expect(page.getByText('₹40,000').first()).toBeVisible();
    await page.getByRole('button', { name: 'Next: Deductions' }).click();

    // Step 3: Add deduction (Painting ₹3,000) -> Projected refund ₹37,000
    await expect(page.getByText('Step 3 of 4 · Deductions & Dues Adjustment')).toBeVisible();
    await page.getByRole('button', { name: 'Add deduction' }).click();
    await page.getByLabel('Deduction 1 reason').fill('Painting');
    await page.getByLabel('Amount', { exact: true }).fill('3000');
    await expect(page.getByText('₹37,000').first()).toBeVisible();
    await page.getByRole('button', { name: 'Next: Review & Refund' }).click();

    // Step 4: Review & Commit
    await expect(page.getByText('Net Deposit Refund to Tenant')).toBeVisible();
    await expect(page.getByText('₹37,000').first()).toBeVisible();
    await page.getByRole('button', { name: /Complete Move-out/i }).click();

    // 3. Settlement summary renders
    await expect(page).toHaveURL(new RegExp(`/tenancies/${tenancy.id}/settlement$`));
    await expect(page.getByTestId('settlement-summary-card')).toBeVisible();
    await expect(page.getByText('Painting')).toBeVisible();
    await expect(page.getByText('₹37,000').first()).toBeVisible();
    await expect(page.getByText('Ended · Read-only')).toBeVisible();

    // 4. Tenancy detail is read-only & deposit button disabled
    await page.goto(`/tenancies/${tenancy.id}`);
    await expect(page.getByText('Settled · Read-only')).toBeVisible();
    await expect(page.getByRole('button', { name: /disabled after settlement/i })).toBeDisabled();

    // 5. Flat becomes vacant
    await page.goto(`/units/${unit.id}`);
    await expect(page.getByText('Vacant').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add tenant' })).toBeVisible();
  });
});
