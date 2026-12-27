import { expect, test, type Page } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 390, height: 800 },
});

async function setup(page: Page) {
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
        order: [],
        entries: [],
      },
    }),
  );
  await page.route('**/v1/streams/s/mutations', async (route) => {
    const body = route.request().postDataJSON() as { operationId: string };
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.fulfill({
      json: {
        operationId: body.operationId,
        outcome: 'applied',
        precondition: 'p2',
        undo: null,
      },
    });
  });
}

/** Counts focus losses of the composer: each one closes the phone keyboard. */
async function watchBlur(page: Page) {
  await page
    .getByRole('textbox', { name: 'Neuer Eintrag' })
    .evaluate((field) => {
      const w = window as unknown as { blurs: string[] };
      w.blurs = [];
      field.addEventListener('blur', (event) =>
        w.blurs.push(
          String(
            (event as FocusEvent).relatedTarget &&
              (event as FocusEvent).relatedTarget instanceof Element
              ? (
                  (event as FocusEvent).relatedTarget as Element
                ).outerHTML.slice(0, 80)
              : 'none',
          ),
        ),
      );
    });
  return () =>
    page.evaluate(() => (window as unknown as { blurs: string[] }).blurs);
}

for (const via of ['tap send', 'enter'] as const) {
  test(`adding an entry via ${via} never blurs the composer`, async ({
    page,
  }) => {
    await setup(page);
    await page.goto('/');
    await openOnlyStream(page);
    const composer = page.getByRole('textbox', { name: 'Neuer Eintrag' });
    // Typed before the stream is ready, text is cleared on purpose (#134);
    // the composer is aria-busy until then.
    await expect(composer).not.toHaveAttribute('aria-busy', 'true');
    await composer.tap();
    await composer.fill('Milch');
    const blurs = await watchBlur(page);
    if (via === 'enter') await composer.press('Enter');
    else await page.getByRole('button', { name: 'Eintrag hinzufügen' }).tap();
    await expect(composer).toHaveValue('');
    await page.waitForTimeout(500);
    expect(await blurs()).toEqual([]);
    await expect(composer).toBeFocused();
  });
}
