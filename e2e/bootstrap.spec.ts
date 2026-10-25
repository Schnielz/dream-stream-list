import { expect, test } from '@playwright/test';

test('boots the production shell and the browser-safe contracts export', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole('heading', { name: 'Dream Stream', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('main')).toHaveAttribute(
    'data-toolchain-health',
    'ok',
  );
  await expect(page.getByRole('main')).toContainText(
    'Risikospitze für variable Zeilenhöhen – keine Produktfunktionen.',
  );
  expect(await page.locator('app-root').getAttribute('ng-version')).toMatch(
    /^22\./,
  );
  expect(errors).toEqual([]);
});
