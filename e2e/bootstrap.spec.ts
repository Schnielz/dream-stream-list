import { expect, test } from '@playwright/test';

test('boots the production shell and the browser-safe contracts export', async ({
  page,
}) => {
  await page.route('**/v1/auth/session', (route) =>
    route.fulfill({
      json: {
        accountId: 'a',
        defaultStreamId: 's',
        authenticationGeneration: '1',
        sessionExpiresAt: '2030-01-01T00:00:00Z',
      },
    }),
  );
  await page.route('**/v1/streams', (route) =>
    route.fulfill({ json: { streams: [] } }),
  );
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
