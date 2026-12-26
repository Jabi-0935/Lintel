import { expect, test } from '@playwright/test';
import { apiJson, daysAgoIstIso, registerOwnerViaApi, signInViaUi } from './helpers';
import { uniqueRunId } from './fixtures';

test.describe('Utility Bills & Split Preview', () => {
  test('per-flat bill appears on ledger; property equal split preview matches saved shares; owner-pays creates zero tenant charges', async ({
    page,
    request,
  }) => {
    const auth = await registerOwnerViaApi(request, 'bill');
    const prop = await apiJson<{ id: string; name: string }>(
      request,
      auth.accessToken,
      'POST',
      '/properties',
      {
        name: `Kaveri ${uniqueRunId('prop')}`,
        type: 'apartment_building',
        address_line: '88 Indiranagar',
        city: 'Bengaluru',
        state: 'Karnataka',
        pincode: '560038',
      }
    );

    const unit1 = await apiJson<{ id: string; name: string }>(
      request,
      auth.accessToken,
      'POST',
      `/properties/${prop.id}/units`,
      { name: 'Flat 1A', listed_rent_paise: 1200000 }
    );
    const unit2 = await apiJson<{ id: string; name: string }>(
      request,
      auth.accessToken,
      'POST',
      `/properties/${prop.id}/units`,
      { name: 'Flat 1B', listed_rent_paise: 1200000 }
    );

    const tenant1 = await apiJson<{ id: string }>(request, auth.accessToken, 'POST', '/tenants', {
      full_name: `Dev ${uniqueRunId('t1')}`,
      phone: '+919811111111',
    });
    const tenant2 = await apiJson<{ id: string }>(request, auth.accessToken, 'POST', '/tenants', {
      full_name: `Meera ${uniqueRunId('t2')}`,
      phone: '+919822222222',
    });

    const startIso = daysAgoIstIso(25);
    const tenancy1 = await apiJson<{ id: string }>(
      request,
      auth.accessToken,
      'POST',
      '/tenancies',
      {
        unit_id: unit1.id,
        tenant_id: tenant1.id,
        start_date: startIso,
        agreed_rent_paise: 1200000,
        billing_day: 1,
        grace_days: 5,
        first_period_mode: 'full',
      }
    );
    await apiJson<{ id: string }>(request, auth.accessToken, 'POST', '/tenancies', {
      unit_id: unit2.id,
      tenant_id: tenant2.id,
      start_date: startIso,
      agreed_rent_paise: 1200000,
      billing_day: 1,
      grace_days: 5,
      first_period_mode: 'full',
    });

    await signInViaUi(page, auth.owner);
    await page.goto('/bills');

    // 1. Per-flat electricity bill (₹1,500) -> appears on Flat 1A's ledger
    await page
      .getByRole('button', { name: /Add( utility)? bill/i })
      .first()
      .click();
    await page.getByRole('radio', { name: 'This flat' }).click();
    await page.getByRole('radio', { name: 'Elec.' }).click();
    await page.getByLabel('Amount').fill('1500');
    await page.getByRole('button', { name: 'Next: Review' }).click();
    await page.getByRole('button', { name: /Save & Charge Tenant/i }).click();
    await expect(page.getByRole('button', { name: /Save & Charge Tenant/i })).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: /Electricity .* ₹1,500/i }).first()
    ).toBeVisible();

    await page.goto(`/tenancies/${tenancy1.id}/ledger`);
    await expect(page.getByText(/Electricity/i).first()).toBeVisible();
    await expect(page.getByText('₹1,500').first()).toBeVisible();

    // 2. Property water bill (₹1,000.01) equal split -> preview ₹500.01 + ₹500 matches saved shares
    await page.goto('/bills');
    await page
      .getByRole('button', { name: /Add( utility)? bill/i })
      .first()
      .click();
    await page.getByRole('radio', { name: 'Whole property' }).click();
    await page.getByRole('radio', { name: 'Water' }).click();
    await page.getByLabel('Amount').fill('1000.01');
    await page.getByRole('button', { name: 'Next: Choose Split' }).click();

    await expect(page.getByText('₹500.01').first()).toBeVisible();
    await expect(page.getByText('₹500', { exact: true }).first()).toBeVisible();

    await page.getByRole('button', { name: 'Next: Review' }).click();
    await page.getByRole('button', { name: /Save & Create 2 Charges/i }).click();
    await expect(page.getByRole('button', { name: /Save & Create 2 Charges/i })).toHaveCount(0);

    // Open the ₹1,000.01 water bill detail and confirm shares match preview
    await page
      .getByRole('button', { name: /Water .* ₹1,000\.01/i })
      .first()
      .click();
    await expect(page).toHaveURL(/\/bills\/[a-f0-9]+$/);
    await expect(page.getByText('₹500.01').first()).toBeVisible();
    await expect(page.getByText('₹500', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Shares per Flat (Owner absorbed: ₹0)')).toBeVisible();

    // 3. Property owner-pays municipal bill (₹2,200) -> zero tenant charges
    await page.goto('/bills');
    await page
      .getByRole('button', { name: /Add( utility)? bill/i })
      .first()
      .click();
    await page.getByRole('radio', { name: 'Whole property' }).click();
    await page.getByRole('radio', { name: 'Munic.' }).click();
    await page.getByLabel('Amount').fill('2200');
    await page.getByRole('button', { name: 'Next: Choose Split' }).click();

    await page.getByRole('radio', { name: 'Owner pays' }).click();
    await expect(page.getByText('Owner absorbs full bill')).toBeVisible();
    await page.getByRole('button', { name: 'Next: Review' }).click();
    await page.getByRole('button', { name: 'Save Utility Bill' }).click();
    await expect(page.getByRole('button', { name: 'Save Utility Bill' })).toHaveCount(0);

    await page
      .getByRole('button', { name: /Municipal .* ₹2,200/i })
      .first()
      .click();
    await expect(page).toHaveURL(/\/bills\/[a-f0-9]+$/);
    await expect(page.getByText(/No tenant charges created/i)).toBeVisible();
    await expect(page.getByText('Shares per Flat (Owner absorbed: ₹2,200)')).toBeVisible();
  });
});
