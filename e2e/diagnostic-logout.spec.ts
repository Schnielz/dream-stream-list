import { expect, test } from '@playwright/test';

test('an authenticated user can log out from the scroll diagnostic', async ({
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
  let logoutRequests = 0;
  await page.route('**/v1/auth/logout', (route) => {
    logoutRequests++;
    return route.fulfill({ json: { loggedOut: true } });
  });

  await page.goto('/?diagnose=scroll');
  await expect(page.getByTestId('scroll-spike-viewport')).toBeVisible();
  await expect(page.getByLabel('Streams und Einträge')).toHaveCount(0);
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.getByRole('button', { name: 'Anmelden' })).toBeVisible();
  await expect(
    page.locator('section[aria-label="Konto"] [role="status"]'),
  ).toHaveText('');
  await expect(page.getByRole('button', { name: 'Abmelden' })).toHaveCount(0);
  expect(logoutRequests).toBe(1);
});
