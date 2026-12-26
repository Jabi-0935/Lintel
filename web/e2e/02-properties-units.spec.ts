import { expect, test } from '@playwright/test';
import { apiJson, registerOwnerViaApi, signInViaUi } from './helpers';
import { uniqueRunId } from './fixtures';

test.describe('Properties & Flats', () => {
  test('create property with utilities, bulk add flats, edit rent, archive/show archived, and owner isolation', async ({
    page,
    request,
    browser,
  }) => {
    const ownerA = await registerOwnerViaApi(request, 'prop-a');
    const ownerB = await registerOwnerViaApi(request, 'prop-b');
    const propName = `Sunrise ${uniqueRunId('apt')}`;

    await signInViaUi(page, ownerA.owner);
    await page.goto('/properties');

    // Create property with utility connections
    await page.getByRole('button', { name: 'Add property' }).first().click();
    await page.getByLabel('Property name').fill(propName);
    await page.getByLabel('Pincode').fill('560038');
    await page.getByLabel('Address').fill('42 12th Main Rd, Indiranagar');
    await page.getByLabel('City').fill('Bengaluru');
    await page.getByLabel('State').fill('Karnataka');

    await page.getByLabel('Provider').first().fill('BESCOM');
    await page.getByLabel('Consumer no.').first().fill('CA-998877');
    await page.getByLabel('Meter no.').first().fill('MTR-1001');

    await page.getByRole('button', { name: 'Save Property' }).click();
    await expect(page).toHaveURL(/\/properties\/[a-f0-9]+$/);
    const propertyUrl = page.url();
    const propertyId = propertyUrl.split('/').pop()!;

    await expect(page.locator('text=CA-998877 >> visible=true').first()).toBeVisible();

    // Bulk add flats
    await page.getByRole('button', { name: 'Bulk add', exact: true }).click();
    await page.getByLabel('Flat names / numbers').fill('2A, 2B');
    await page.getByLabel('Listed monthly rent (per flat)').fill('18000');
    await page.getByLabel('Floor (optional)').fill('2nd Floor');
    await page.getByLabel('Configuration').fill('2BHK');
    await page.getByRole('button', { name: 'Add 2 flats' }).click();

    await expect(page.getByText('2A', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('2B', { exact: true }).first()).toBeVisible();

    // Open flat 2A and edit listed rent
    await page.getByText('2A', { exact: true }).first().click();
    await expect(page).toHaveURL(/\/units\/[a-f0-9]+$/);
    await page
      .locator('header')
      .getByRole('button', { name: /Edit( flat)?$/i })
      .click();
    await page.getByRole('button', { name: '2. Rent' }).click();
    await page.getByLabel('Listed monthly rent').fill('19500');
    await page.getByRole('button', { name: 'Save Flat' }).click();
    await expect(page.getByText('₹19,500')).toBeVisible();

    // Archive flat 2A -> hidden from active list -> visible with Archived toggle
    await page
      .locator('header')
      .getByRole('button', { name: /Archive( flat)?$/i })
      .click();
    await page.getByRole('button', { name: 'Archive Flat' }).click();
    await expect(page.getByText(/archived/i).first()).toBeVisible();

    await page.goto(`/properties/${propertyId}`);
    await expect(page.getByText('2B', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('2A', { exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: /archived/i }).click();
    await expect(page.getByText('2A', { exact: true }).first()).toBeVisible();

    // Second-owner isolation check (both API 404 and UI isolation)
    const isolationRes = await request.get(
      `${process.env.E2E_API_URL ?? `http://${process.env.E2E_API_HOST ?? '127.0.0.1'}:${process.env.E2E_API_PORT ?? '8001'}/api/v1`}/properties/${propertyId}`,
      { headers: { Authorization: `Bearer ${ownerB.accessToken}` } }
    );
    expect(isolationRes.status()).toBe(404);

    // Ensure second owner sees empty properties list and 404 error state on direct URL
    const ctxB = await browser.newContext();
    const pageB = await ctxB.newPage();
    try {
      await signInViaUi(pageB, ownerB.owner);
      await pageB.goto('/properties');
      await expect(pageB.getByText('Add your first property')).toBeVisible();
      await expect(pageB.getByText(propName)).toHaveCount(0);

      await pageB.goto(`/properties/${propertyId}`);
      await expect(pageB.getByText('Could not load property')).toBeVisible();
    } finally {
      await ctxB.close();
    }

    // Sanity: owner A still owns property via API
    const propData = await apiJson<{ id: string }>(
      request,
      ownerA.accessToken,
      'GET',
      `/properties/${propertyId}`
    );
    expect(propData.id).toBe(propertyId);
  });
});
