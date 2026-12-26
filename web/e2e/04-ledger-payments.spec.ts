import { expect, test } from '@playwright/test';
import { apiJson, daysAgoIstIso, registerOwnerViaApi, signInViaUi } from './helpers';
import { uniqueRunId } from './fixtures';

test.describe('Rent Ledger, Payments, Late Fees & Audit Trail', () => {
  test('partial payment -> paid -> overpayment credit -> manual late fee (<=3 taps) -> edit payment audit -> <10s payment flow', async ({
    page,
    request,
  }) => {
    const auth = await registerOwnerViaApi(request, 'led');
    const prop = await apiJson<{ id: string }>(request, auth.accessToken, 'POST', '/properties', {
      name: `Emerald ${uniqueRunId('prop')}`,
      type: 'apartment_building',
      address_line: '7 Park Ave',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560002',
    });
    const unit = await apiJson<{ id: string }>(
      request,
      auth.accessToken,
      'POST',
      `/properties/${prop.id}/units`,
      { name: 'Flat 201', listed_rent_paise: 1000000 } // ₹10,000
    );
    const tenant = await apiJson<{ id: string }>(request, auth.accessToken, 'POST', '/tenants', {
      full_name: `Ananya ${uniqueRunId('ten')}`,
      phone: '+919800011122',
    });
    const startIso = daysAgoIstIso(15);
    const billingDay = Math.min(28, Math.max(1, Number.parseInt(startIso.slice(8, 10), 10)));
    const tenancy = await apiJson<{ id: string }>(request, auth.accessToken, 'POST', '/tenancies', {
      unit_id: unit.id,
      tenant_id: tenant.id,
      start_date: startIso,
      agreed_rent_paise: 1000000,
      billing_day: billingDay,
      grace_days: 5,
      first_period_mode: 'full',
    });

    await signInViaUi(page, auth.owner);
    await page.goto(`/tenancies/${tenancy.id}/ledger`);

    // Ensure rent charge of ₹10,000 exists (generate rent if needed)
    await expect(page.getByText('₹10,000').first()).toBeVisible();

    // 1. Partial payment of ₹4,000 -> status=partial
    await page
      .getByRole('button', { name: /Record Payment/i })
      .first()
      .click();
    await page.getByLabel('Amount received').fill('4000');
    await page.getByRole('radio', { name: 'Cash' }).click();
    await page.getByRole('button', { name: /Confirm Payment/i }).click();
    await expect(page.getByRole('button', { name: /Confirm Payment/i })).toHaveCount(0);
    await expect(page.getByText(/Partial/i).first()).toBeVisible();
    // Remaining outstanding ₹6,000
    await expect(page.getByText('₹6,000').first()).toBeVisible();

    // 2. Remaining payment of ₹6,000 -> timed < 10s flow -> status=paid
    const startMs = Date.now();
    await page
      .getByRole('button', { name: /Record Payment/i })
      .first()
      .click();
    await page.getByRole('button', { name: /Full due/i }).click();
    await page.getByRole('radio', { name: 'UPI' }).click();
    await page.getByRole('button', { name: /Confirm Payment/i }).click();
    await expect(page.getByRole('button', { name: /Confirm Payment/i })).toHaveCount(0);
    const elapsedMs = Date.now() - startMs;
    expect(elapsedMs).toBeLessThan(10_000);

    await expect(page.getByText('Paid').first()).toBeVisible();

    // 3. Overpayment of ₹2,500 -> Advance Credit ₹2,500 appears
    await page
      .getByRole('button', { name: /Record Payment/i })
      .first()
      .click();
    await page.getByLabel('Amount received').fill('2500');
    await page.getByRole('button', { name: /Confirm Payment/i }).click();
    await expect(page.getByRole('button', { name: /Confirm Payment/i })).toHaveCount(0);
    await expect(page.getByText('₹2,500').first()).toBeVisible();

    // 4. Manual late fee charge (<= 3 taps on ledger)
    await page
      .getByRole('button', { name: /Add charge|Charge/i })
      .first()
      .click();
    await page.getByRole('button', { name: 'Add Charge' }).click();
    await expect(page.getByText('Late fee').first()).toBeVisible();

    // 5. Edit a payment & verify audit history sheet
    await page
      .getByRole('button', { name: /Payment · Cash/i })
      .first()
      .click();
    await page.getByRole('button', { name: 'Edit payment' }).click();
    await expect(page.getByLabel('Paid on')).not.toHaveValue('');
    await page.getByLabel('Reference (opt.)').fill('CASH-EDITED-01');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('CASH-EDITED-01').first()).toBeVisible();

    await page.getByRole('button', { name: 'View history' }).click();
    await expect(page.getByText('Payment Edit History')).toBeVisible();
  });
});
