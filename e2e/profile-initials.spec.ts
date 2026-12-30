import { expect, test } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

test('profile button shows the first two letters of the user name and headings are #195 chips', async ({
  page,
}) => {
  await page.route('**/v1/auth/session', (route) =>
    route.fulfill({
      json: {
        accountId: 'a',
        username: 'nils-h',
        defaultStreamId: 'home',
        authenticationGeneration: '1',
        sessionExpiresAt: '2030-01-01T00:00:00Z',
      },
    }),
  );
  await page.route('**/v1/streams', (route) =>
    route.fulfill({
      json: {
        streams: [
          {
            streamId: 'home',
            name: 'Standardstream',
            createdAt: '2030-01-01T00:00:00Z',
            role: 'owner',
            revision: '0',
            orderRevision: '0',
          },
        ],
      },
    }),
  );
  await page.route('**/v1/streams/*/entries', (route) =>
    route.fulfill({
      json: {
        precondition: 'p',
        revision: '1',
        orderRevision: '1',
        order: ['h'],
        entries: [
          {
            entryId: 'h',
            streamId: 'home',
            type: 'heading',
            createdAt: '2026-11-01T10:00:00Z',
            content: { text: 'Obst' },
          },
        ],
      },
    }),
  );
  await page.goto('/');
  await openOnlyStream(page);
  await expect(page.getByRole('button', { name: 'Konto öffnen' })).toHaveText(
    'NI',
  );
  const heading = page.getByRole('heading', { name: 'Obst' });
  await expect(heading).toBeVisible();
  const style = await heading.evaluate((element) => ({
    size: getComputedStyle(element).fontSize,
    weight: getComputedStyle(element).fontWeight,
  }));
  // #195: a semi-bold 12–13 px title in the heading chip (#420: 13 px).
  expect(style).toEqual({ size: '13px', weight: '650' });
});
