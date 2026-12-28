import { expect, test } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

test('account screen displays rejected login and ordered entries, then clears them on logout', async ({
  page,
}) => {
  await page.route('**/v1/auth/session', (route) =>
    route.fulfill({
      status: 401,
      json: { error: { code: 'UNAUTHENTICATED', message: 'missing' } },
    }),
  );
  let attempts = 0;
  await page.route('**/v1/auth/login', async (route) => {
    attempts++;
    if (attempts === 1)
      return route.fulfill({
        status: 401,
        json: { error: { code: 'UNAUTHENTICATED', message: 'invalid' } },
      });
    return route.fulfill({
      json: {
        accountId: 'a',
        defaultStreamId: 's',
        authenticationGeneration: '1',
        sessionExpiresAt: '2030-01-01T00:00:00Z',
      },
    });
  });
  await page.route('**/v1/streams', (route) =>
    route.fulfill({
      json: {
        streams: [
          { streamId: 's', role: 'owner', revision: '0', orderRevision: '0' },
        ],
      },
    }),
  );
  await page.route('**/v1/streams/s/entries', (route) =>
    route.fulfill({
      json: {
        precondition: 'p1',
        revision: '0',
        orderRevision: '0',
        order: ['i'],
        entries: [
          {
            entryId: 'i',
            streamId: 's',
            type: 'item',
            createdAt: '2026-01-01',
            content: { text: 'Testeintrag', checked: false },
          },
        ],
      },
    }),
  );
  await page.route('**/v1/auth/logout', (route) =>
    route.fulfill({ json: { loggedOut: true } }),
  );
  await page.goto('/');
  await page.getByLabel('Benutzername').fill('abc');
  await page.getByLabel('Passwort').fill('wrong');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(page.getByRole('status')).toContainText('fehlgeschlagen');
  await page.getByLabel('Passwort').fill('correct');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await openOnlyStream(page);
  await expect(page.getByText('Testeintrag')).toBeVisible();
  await page.getByRole('button', { name: 'Konto öffnen' }).click();
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.getByRole('button', { name: 'Anmelden' })).toBeVisible();
  await expect(
    page.locator('section[aria-label="Konto"] [role="status"]'),
  ).toHaveText('');
  await expect(page.getByText('Testeintrag')).toHaveCount(0);
});
