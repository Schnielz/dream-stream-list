import { expect, test, type Page } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

/**
 * Production bug after #352: with the account language on English the entry
 * list stopped scrolling. Cause: `app.css` selected the two shell sections by
 * their German `aria-label` text, so a translated label dropped the
 * `display: flex; min-height: 0` rule that keeps the list the scroller.
 */

const ids = Array.from({ length: 40 }, (_, i) => `entry-${i}`);

async function mock(page: Page, language: 'de' | 'en'): Promise<void> {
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
        order: ids,
        entries: ids.map((entryId) => ({
          entryId,
          streamId: 's',
          type: 'item',
          createdAt: '2026-01-01',
          content: { text: entryId, checked: false },
        })),
      },
    }),
  );
  await page.route('**/v1/streams/s/mutations', (route) =>
    route.fulfill({ status: 503, json: {} }),
  );
  await page.route('**/v1/preferences', (route) =>
    route.fulfill({ json: { language } }),
  );
}

for (const language of ['de', 'en'] as const) {
  test(`the entry list stays the scroller with account language ${language}`, async ({
    page,
  }) => {
    await mock(page, language);
    await page.goto('/');
    await openOnlyStream(page);

    const section = page.locator('main > section.streams-section');
    await expect(section).toHaveCount(1);
    await expect(section).toHaveCSS('display', 'flex');

    const scroll = page.locator('.stream-scroll');
    await expect(scroll.locator('li')).toHaveCount(40);
    const metrics = await scroll.evaluate((element) => ({
      client: element.clientHeight,
      total: element.scrollHeight,
    }));
    expect(metrics.total).toBeGreaterThan(metrics.client);

    await scroll.evaluate((element) => {
      element.scrollTop = 200;
    });
    expect(await scroll.evaluate((element) => element.scrollTop)).toBe(200);
  });
}
