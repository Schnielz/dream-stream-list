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
  // ADR-30: the signed-in app also reads the sharing overview.
  await page.route('**/v1/sharing', (route) =>
    route.fulfill({ json: { streams: [] } }),
  );
  // #262: the signed-in app reads whether this server sends push.
  await page.route('**/v1/push/config', (route) =>
    route.fulfill({ json: { available: false } }),
  );
  // ADR-36 (#283 part 2): the signed-in app also reads the folder overview.
  await page.route('**/v1/archived-streams', (route) =>
    route.fulfill({ json: { streamIds: [] } }),
  );
  await page.route('**/v1/stream-previews', (route) =>
    route.fulfill({ json: { previews: [] } }),
  );
  await page.route('**/v1/hidden-open-counts', (route) =>
    route.fulfill({ json: { streamIds: [] } }),
  );
  await page.route('**/v1/pinned-streams', (route) =>
    route.fulfill({ json: { streamIds: [] } }),
  );
  await page.route('**/v1/folders', (route) =>
    route.fulfill({ json: { revision: '0', folders: [], assignments: [] } }),
  );
  await page.route('**/v1/stream-icons', (route) =>
    route.fulfill({ json: { icons: [] } }),
  );
  // #352 (ADR-39 §3): the signed-in app reads the account language once.
  await page.route('**/v1/preferences', (route) =>
    route.fulfill({ json: { language: 'de' } }),
  );
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole('heading', { name: 'Dream Stream List', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('main')).toHaveAttribute(
    'data-toolchain-health',
    'ok',
  );
  await expect(page.getByTestId('scroll-spike-viewport')).toHaveCount(0);
  expect(await page.locator('app-root').getAttribute('ng-version')).toMatch(
    /^22\./,
  );
  expect(errors).toEqual([]);
});
