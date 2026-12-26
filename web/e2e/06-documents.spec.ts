import { expect, test } from '@playwright/test';
import { createTinyPdfBuffer, createTinyPngBuffer, uniqueRunId } from './fixtures';
import { apiJson, registerOwnerViaApi, signInViaUi } from './helpers';

test.describe('Documents Upload (MinIO Presigned PUT), Viewer, Archive & KYC Checklist', () => {
  test('upload PNG to tenant via MinIO -> KYC checklist updates -> view in DocumentViewerSheet -> archive -> upload PDF bill copy', async ({
    page,
    request,
  }) => {
    const auth = await registerOwnerViaApi(request, 'docs');
    const prop = await apiJson<{ id: string }>(request, auth.accessToken, 'POST', '/properties', {
      name: `Palm ${uniqueRunId('prop')}`,
      type: 'apartment_building',
      address_line: '12 Palm Ave',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560034',
    });
    await apiJson<{ id: string }>(
      request,
      auth.accessToken,
      'POST',
      `/properties/${prop.id}/units`,
      { name: 'Flat 301', listed_rent_paise: 1400000 }
    );
    const tenant = await apiJson<{ id: string; full_name: string }>(
      request,
      auth.accessToken,
      'POST',
      '/tenants',
      {
        full_name: `Kiran ${uniqueRunId('ten')}`,
        phone: '+919833344455',
      }
    );

    await signInViaUi(page, auth.owner);

    // 1. Upload PNG on Tenant KYC Checklist (Aadhaar)
    await page.goto(`/tenants/${tenant.id}`);
    await expect(page.getByText('0 of 4 recommended documents uploaded')).toBeVisible();

    await page.getByRole('button', { name: 'Upload' }).first().click();
    await expect(page.getByTestId('document-uploader')).toBeVisible();

    const pngBuf = createTinyPngBuffer();
    await page.getByLabel('Choose image from gallery').setInputFiles({
      name: 'aadhaar-front.png',
      mimeType: 'image/png',
      buffer: pngBuf,
    });

    // Checklist updates to 1 of 4 (25%) and Aadhaar shows Present
    await expect(page.getByText('1 of 4 recommended documents uploaded')).toBeVisible();
    await expect(page.getByText('25%')).toBeVisible();
    await expect(page.getByText('aadhaar-front.png').first()).toBeVisible();

    // 2. Open DocumentViewerSheet and verify image renders from MinIO signed GET URL
    await page.getByRole('button', { name: 'View' }).first().click();
    await expect(page.getByTestId('image-preview-stage')).toBeVisible();
    const img = page.getByTestId('image-preview-stage').locator('img');
    await expect(img).toBeVisible();

    // 3. Archive the document from viewer
    await page.getByRole('button', { name: 'Archive' }).click();
    await page.getByRole('button', { name: 'Confirm archive' }).click();
    await expect(page.getByText('0 of 4 recommended documents uploaded')).toBeVisible();

    // 4. Upload PDF bill copy when creating a utility bill
    await page.goto('/bills');
    await page
      .getByRole('button', { name: /Add( utility)? bill/i })
      .first()
      .click();
    await page.getByRole('radio', { name: 'Whole property' }).click();
    await page.getByRole('radio', { name: 'Elec.' }).click();
    await page.getByLabel('Amount').fill('900');

    const pdfBuf = createTinyPdfBuffer('BESCOM Bill E2E');
    await page.getByLabel('Pick PDF document').setInputFiles({
      name: 'bescom-bill.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
    });
    // Wait until presigned PUT + /documents confirm completes and attachment card renders
    await expect(page.getByRole('button', { name: 'Remove attached bill copy' })).toBeVisible();
    await expect(page.getByText('bescom-bill.pdf').first()).toBeVisible();

    await page.getByRole('button', { name: 'Next: Choose Split' }).click();
    await page.getByRole('radio', { name: 'Owner pays' }).click();
    await page.getByRole('button', { name: 'Next: Review' }).click();
    await page.getByRole('button', { name: 'Save Utility Bill' }).click();
    await expect(page.getByRole('button', { name: 'Save Utility Bill' })).toHaveCount(0);

    await page
      .getByRole('button', { name: /Electricity .* ₹900/i })
      .first()
      .click();
    await expect(page).toHaveURL(/\/bills\/[a-f0-9]+$/);
    await expect(page.getByRole('heading', { name: 'Bill Copy' })).toBeVisible();
    await page.getByRole('button', { name: 'View' }).first().click();
    await expect(page.getByRole('heading', { name: 'electricity bill copy' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download' })).toHaveAttribute(
      'href',
      /bescom-bill\.pdf/
    );
  });
});
