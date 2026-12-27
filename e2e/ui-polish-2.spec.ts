import { expect, test, type Page } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

/** Two items and a heading; mutations answer after `delayMs`. */
async function setup(page: Page, delayMs: number) {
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
        order: ['head', 'a', 'b'],
        entries: [
          {
            entryId: 'head',
            streamId: 's',
            type: 'heading',
            createdAt: '2026-01-01',
            content: { text: 'Markt' },
          },
          {
            entryId: 'a',
            streamId: 's',
            type: 'item',
            createdAt: '2026-01-01',
            content: { text: 'Äpfel', checked: false },
          },
          {
            entryId: 'b',
            streamId: 's',
            type: 'item',
            createdAt: '2026-01-01',
            content: { text: 'Birnen', checked: false },
          },
        ],
      },
    }),
  );
  await page.route('**/v1/streams/s/mutations', async (route) => {
    const body = route.request().postDataJSON() as { operationId: string };
    await new Promise((resolve) => setTimeout(resolve, delayMs));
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

test('tapping a heading opens its edit dialog with save on the right', async ({
  page,
}) => {
  await setup(page, 0);
  await page.goto('/');
  await openOnlyStream(page);
  await page.locator('li[data-entry-id="head"] h3').click();
  // #271: a modal dialog instead of the framed inline form.
  const form = page.locator('dialog.edit-dialog');
  await expect(form.getByRole('heading')).toHaveText('Überschrift bearbeiten');
  await expect(form.getByLabel('Text bearbeiten')).toHaveValue('Markt');
  await expect(form).toHaveCSS('border-top-style', 'solid');
  const save = await form
    .getByRole('button', { name: 'Speichern', exact: true })
    .boundingBox();
  const discard = await form
    .getByRole('button', { name: 'Abbrechen' })
    .boundingBox();
  const box = await form.boundingBox();
  expect(save!.x).toBeGreaterThan(discard!.x);
  expect(box!.x + box!.width - (save!.x + save!.width)).toBeLessThan(20);
});

test('search hit navigation uses compact arrow buttons', async ({ page }) => {
  await setup(page, 0);
  await page.goto('/');
  await openOnlyStream(page);
  await page.getByRole('button', { name: 'Suche öffnen' }).click();
  await page.getByRole('searchbox').fill('e');
  for (const name of ['Vorheriger Treffer', 'Nächster Treffer']) {
    const button = page.getByRole('button', { name });
    await expect(button.locator('svg')).toBeVisible();
    expect((await button.boundingBox())!.width).toBeLessThanOrEqual(30);
  }
});

test('the composer never turns read-only while a new entry is saved', async ({
  page,
}) => {
  await setup(page, 400);
  await page.goto('/');
  await openOnlyStream(page);
  const composer = page.getByRole('textbox', { name: 'Neuer Eintrag' });
  // Typed before the stream is ready, text is cleared on purpose (#134);
  // the composer is aria-busy until then.
  await expect(composer).not.toHaveAttribute('aria-busy', 'true');
  await composer.fill('Milch');
  // Record every readOnly change: toggling it closes the phone keyboard.
  await composer.evaluate((field) => {
    (window as unknown as { readOnlySeen: boolean }).readOnlySeen = false;
    new MutationObserver(() => {
      if ((field as HTMLTextAreaElement).readOnly)
        (window as unknown as { readOnlySeen: boolean }).readOnlySeen = true;
    }).observe(field, { attributes: true });
  });
  await composer.press('Enter');
  await expect(composer).toHaveValue('');
  await expect(composer).toBeFocused();
  expect(
    await page.evaluate(
      () => (window as unknown as { readOnlySeen: boolean }).readOnlySeen,
    ),
  ).toBe(false);
});

test('a successful reorder shows no unconfirmed-action panel', async ({
  page,
}) => {
  await setup(page, 400);
  await page.goto('/');
  await openOnlyStream(page);
  let panelSeen = false;
  await page.exposeFunction('panelSeen', () => {
    panelSeen = true;
  });
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (document.querySelector('[aria-label="Unbestätigte Aktion"]'))
        void (window as unknown as { panelSeen: () => void }).panelSeen();
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page
    .getByRole('button', { name: 'Äpfel verschieben' })
    .press('ArrowDown');
  await page.waitForTimeout(800);
  expect(panelSeen).toBe(false);
});

test('an unconfirmed reorder offline keeps its save/discard panel', async ({
  page,
  context,
}) => {
  await setup(page, 0);
  await page.goto('/');
  await openOnlyStream(page);
  await expect(page.locator('li[data-entry-id="a"]')).toBeVisible();
  await context.setOffline(true);
  await page
    .getByRole('button', { name: 'Äpfel verschieben' })
    .press('ArrowDown');
  const panel = page.getByRole('region', { name: 'Unbestätigte Aktion' });
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Aktion verwerfen' }).click();
  await expect(panel).toHaveCount(0);
  await context.setOffline(false);
});
