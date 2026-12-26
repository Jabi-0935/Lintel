import { expect, test } from '@playwright/test';
import {
  API_BASE_URL,
  apiJson,
  daysAgoIstIso,
  registerOwnerViaApi,
  signInViaUi,
  todayIstIso,
} from './helpers';
import { uniqueRunId } from './fixtures';

test.describe('Tenants & Tenancies', () => {
  test('add tenant with masked/revealed ID, 4-step tenancy wizard with preview, rent revision, flat history, and second-active-tenancy guard', async ({
    page,
    request,
  }) => {
    const auth = await registerOwnerViaApi(request, 'ten');
    const prop = await apiJson<{ id: string }>(request, auth.accessToken, 'POST', '/properties', {
      name: `Lotus ${uniqueRunId('prop')}`,
      type: 'apartment_building',
      address_line: '10 MG Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560001',
    });
    const unit = await apiJson<{ id: string; name: string }>(
      request,
      auth.accessToken,
      'POST',
      `/properties/${prop.id}/units`,
      { name: 'Flat 101', listed_rent_paise: 1500000 }
    );

    const tenantName = `Rohan ${uniqueRunId('ten')}`;
    const rawIdNumber = '7812 9904 4821';

    await signInViaUi(page, auth.owner);

    // 1. Add tenant via UI with Aadhaar ID number
    await page.goto('/tenants');
    await page.getByRole('button', { name: 'Add tenant' }).first().click();
    await page.getByLabel('Full name').fill(tenantName);
    await page.getByLabel('Phone', { exact: true }).fill('+919876543210');
    await page.getByLabel('ID Proof Type').click();
    await page.getByRole('option', { name: 'Aadhaar' }).click();
    await page.getByLabel('ID Number (masked in lists)').fill(rawIdNumber);
    await page.getByRole('button', { name: 'Save Tenant' }).click();

    await expect(page).toHaveURL(/\/tenants\/[a-f0-9]+$/);
    const tenantId = page.url().split('/').pop()!;

    // Masked in list view
    await page.goto('/tenants');
    await expect(page.getByText(tenantName)).toBeVisible();
    await expect(page.getByText(/••••.*4821/).first()).toBeVisible();
    await expect(page.getByText(rawIdNumber)).toHaveCount(0);

    // Masked by default in detail view, revealed on tap
    await page.goto(`/tenants/${tenantId}`);
    await expect(page.getByText(/••••.*4821/).first()).toBeVisible();
    await expect(page.getByText(rawIdNumber)).toHaveCount(0);
    await page.getByRole('button', { name: 'Reveal ID number' }).click();
    await expect(page.getByText(rawIdNumber)).toBeVisible();

    // 2. 4-step Create Tenancy Wizard using live /tenancies/preview + deposit_amount_paise
    await page.goto(`/units/${unit.id}`);
    await page.getByRole('button', { name: 'Add tenant' }).click();
    await expect(page).toHaveURL(/\/tenancies\/new/);

    // Step 1: Flat
    await expect(page.getByText('Step 1 of 4 · Choose Flat')).toBeVisible();
    await page.getByRole('button', { name: new RegExp(unit.name) }).click();
    await page.getByRole('button', { name: 'Next: Choose Tenant' }).click();

    // Step 2: Tenant
    await expect(page.getByText('Step 2 of 4 · Choose or Add Tenant')).toBeVisible();
    await page.getByRole('button', { name: new RegExp(tenantName) }).click();
    await page.getByRole('button', { name: 'Next: Rent Terms' }).click();

    // Step 3: Rent terms + live preview from /tenancies/preview
    await expect(page.getByText('Step 3 of 4 · Rent Terms & Billing Cycle')).toBeVisible();
    await page.getByLabel('Start / move-in date').fill(daysAgoIstIso(10));
    await page.getByRole('button', { name: /Billing day/i }).click();
    await page.getByRole('option', { name: '1st of month', exact: true }).click();
    await expect(page.getByText('Live period preview')).toBeVisible();
    await expect(page.getByText(/Your periods will be/i)).toBeVisible();
    await page.getByRole('button', { name: 'Next: Deposit & Review' }).click();

    // Step 4: Deposit & Review
    await expect(page.getByText('Step 4 of 4 · Security Deposit & Review')).toBeVisible();
    await page.getByLabel('Expected security deposit (optional)').fill('30000');
    await page.getByRole('button', { name: /Create Tenancy/i }).click();

    await expect(page).toHaveURL(/\/tenancies\/[a-f0-9]+$/);
    const tenancyId = page.url().split('/').pop()!;
    await expect(page.getByText('₹15,000').first()).toBeVisible();

    // 3. Add a future rent revision
    await page.getByRole('button', { name: 'Add revision' }).click();
    const nextYearIso = `${Number(todayIstIso().slice(0, 4)) + 1}-01-01`;
    await page.getByLabel('Effective from').fill(nextYearIso);
    await page.getByLabel('New monthly rent').fill('16500');
    await page.getByLabel('Reason (optional)').fill('Annual renewal hike');
    await page.getByRole('button', { name: 'Save Revision' }).click();

    await expect(page.getByText('₹16,500').first()).toBeVisible();
    await expect(page.getByText('Annual renewal hike')).toBeVisible();

    // 4. Flat history timeline shows active tenancy
    await page.goto(`/units/${unit.id}`);
    await expect(page.getByText('Tenancy History (1)')).toBeVisible();
    await expect(page.getByText(tenantName).first()).toBeVisible();

    // 5. Negative check: occupied flat is disabled in Create Tenancy wizard & blocked by API (409)
    await page.goto('/tenancies/new');
    const unitOption = page.getByRole('button', { name: new RegExp(unit.name) });
    await expect(unitOption).toBeDisabled();

    const dupRes = await request.post(`${API_BASE_URL}/tenancies`, {
      headers: { Authorization: `Bearer ${auth.accessToken}` },
      data: {
        unit_id: unit.id,
        tenant_id: tenantId,
        start_date: todayIstIso(),
        agreed_rent_paise: 1500000,
        billing_day: 1,
        grace_days: 5,
        first_period_mode: 'full',
      },
    });
    expect(dupRes.status()).toBe(409);
    expect(tenancyId).toMatch(/^[a-f0-9]+$/);
  });
});
