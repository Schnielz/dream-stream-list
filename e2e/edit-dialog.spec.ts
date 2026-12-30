import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { longPress } from './followup-mock.js';
import { openStreamEditor } from './helpers/stream-editor.js';
import { openOnlyStream } from './helpers/open-only-stream.js';

/**
 * #271: edit dialog, Back order, chip taps, × for the due, settings dialog
 * and profile labels at 320/390/1200 px. Synthetic texts only; unknown API
 * paths (sharing, push, previews) answer 404.
 */

const STREAMS = [
  {
    streamId: 'home',
    name: 'Einkauf',
    createdAt: '2030-01-01T00:00:00Z',
    role: 'owner',
    revision: '0',
    orderRevision: '0',
  },
  {
    streamId: 'garden',
    name: 'Garten',
    createdAt: '2030-01-02T00:00:00Z',
    role: 'owner',
    revision: '0',
    orderRevision: '0',
  },
];

const item = (
  streamId: string,
  entryId: string,
  text: string,
  extras: Record<string, unknown> = {},
) => ({
  entryId,
  streamId,
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text, checked: false, ...extras },
});

async function mock(page: Page, streams = STREAMS) {
  const data: Record<string, ReturnType<typeof item>[]> = {
    home: [
      item('home', 'milk', 'Milch', {
        price: { amountMinor: 129, currency: 'EUR' },
      }),
      item('home', 'doc', 'Arzttermin', { due: { date: '2030-02-03' } }),
      item('home', 'bread', 'Brot'),
      ...Array.from({ length: 8 }, (_, i) =>
        item('home', `fill-${i}`, `Füllzeile ${i}`),
      ),
    ],
    garden: [item('garden', 'mow', 'Rasen mähen')],
  };
  const commands: { kind: string; content?: Record<string, unknown> }[] = [];
  let version = 1;
  await page.route('**/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === '/v1/auth/session')
      return route.fulfill({
        json: {
          accountId: 'a',
          username: 'nils',
          defaultStreamId: 'home',
          authenticationGeneration: '1',
          sessionExpiresAt: '2030-01-01T00:00:00Z',
        },
      });
    if (path === '/v1/streams') return route.fulfill({ json: { streams } });
    if (/^\/v1\/streams\/[^/]+\/images$/u.test(path))
      return route.fulfill({ json: { revision: String(version), images: [] } });
    const entries = /^\/v1\/streams\/([^/]+)\/entries$/u.exec(path);
    if (entries) {
      const list = data[entries[1]!] ?? [];
      return route.fulfill({
        json: {
          precondition: `p-${version}`,
          revision: String(version),
          orderRevision: String(version),
          order: list.map((entry) => entry.entryId),
          entries: list,
        },
      });
    }
    const mutation = /^\/v1\/streams\/([^/]+)\/mutations$/u.exec(path);
    if (mutation) {
      const body = route.request().postDataJSON() as {
        operationId: string;
        command: {
          kind: string;
          entryId: string;
          content?: Record<string, unknown>;
        };
      };
      commands.push(body.command);
      const list = data[mutation[1]!]!;
      const index = list.findIndex((e) => e.entryId === body.command.entryId);
      if (body.command.kind === 'edit' && index >= 0)
        list[index] = {
          ...list[index]!,
          content: body.command.content as never,
        };
      version++;
      return route.fulfill({
        json: {
          operationId: body.operationId,
          outcome: 'applied',
          precondition: `p-${version}`,
          undo: null,
        },
      });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  return { commands };
}

const overview = (page: Page) => page.getByRole('list', { name: 'Streams' });
const editDialog = (page: Page) => page.locator('dialog.edit-dialog');
const row = (page: Page, id: string) =>
  page.locator(`li[data-entry-id="${id}"]`);
const activeIsField = (page: Page) =>
  page.evaluate(
    () =>
      !!document.activeElement?.matches(
        'input:not([type=checkbox]), textarea, select',
      ),
  );
const focusOnBody = (page: Page) =>
  page.evaluate(
    () => !document.activeElement || document.activeElement === document.body,
  );
const shotsDir = process.env['SHOTS_DIR'];

async function openStream(page: Page, name: string): Promise<void> {
  await overview(page)
    .getByRole('button', { name: new RegExp(`^${name}`) })
    .click();
  await page.locator('.stream-title', { hasText: name }).waitFor();
}

async function editByMenuOrSelection(
  page: Page,
  id: string,
  touch: boolean,
): Promise<void> {
  if (touch) {
    // Touch: tapping the text opens the editor.
    await row(page, id).locator('.text-action').click();
  } else {
    await row(page, id).locator('.menu-trigger').click();
    await row(page, id).getByRole('button', { name: 'Bearbeiten' }).click();
  }
  await expect(editDialog(page)).toBeVisible();
}

const contexts = [
  { name: 'touch 320', width: 320, touch: true },
  { name: 'touch 390', width: 390, touch: true },
  { name: 'desktop 1200', width: 1200, touch: false },
];

for (const context of contexts) {
  test.describe(`edit dialog (${context.name})`, () => {
    test.use({ hasTouch: context.touch, isMobile: context.touch });
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: context.width, height: 760 });
    });

    test('opens without a focused field; Back closes it, the next Back shows the list', async ({
      page,
    }) => {
      const { commands } = await mock(page);
      await page.goto('/');
      await openStream(page, 'Einkauf');
      await editByMenuOrSelection(page, 'bread', context.touch);
      // AC 2: the title has the focus, no keyboard.
      await expect(page.locator('#edit-title')).toBeFocused();
      expect(await activeIsField(page)).toBe(false);
      // No inline form in the row any more (AC 1).
      await expect(row(page, 'bread').locator('form')).toHaveCount(0);
      const box = (await editDialog(page).boundingBox())!;
      if (context.width <= 600) {
        // Full-screen sheet on phones.
        expect(Math.round(box.width)).toBe(context.width);
        expect(box.y).toBeLessThanOrEqual(1);
      } else {
        expect(box.width).toBeLessThanOrEqual(520);
        expect(box.x).toBeGreaterThan(100);
      }
      await expect(
        editDialog(page).getByRole('button', { name: 'Speichern' }),
      ).toBeInViewport();
      await expect(
        editDialog(page).getByRole('button', { name: 'Abbrechen' }),
      ).toBeInViewport();
      // AC 3: Back closes the dialog (unchanged: nothing written).
      await page.goBack();
      await expect(editDialog(page)).not.toBeVisible();
      await expect(page.locator('.stream-title')).toHaveText('Einkauf');
      expect(commands).toHaveLength(0);
      expect(await focusOnBody(page)).toBe(false);
      await page.goBack();
      await expect(overview(page)).toBeVisible();
    });

    test('Back with a change saves it (D1); „Abbrechen“ discards', async ({
      page,
    }) => {
      const { commands } = await mock(page);
      await page.goto('/');
      await openStream(page, 'Einkauf');
      await editByMenuOrSelection(page, 'bread', context.touch);
      await page.getByLabel('Text bearbeiten').fill('Vollkornbrot');
      await page.goBack();
      await expect(editDialog(page)).not.toBeVisible();
      await expect.poll(() => commands.length).toBe(1);
      expect(commands[0]).toMatchObject({
        kind: 'edit',
        content: { text: 'Vollkornbrot' },
      });
      await expect(row(page, 'bread')).toContainText('Vollkornbrot');
      // Still in the stream: exactly one Back was used by the dialog.
      await expect(page.locator('.stream-title')).toHaveText('Einkauf');
      await editByMenuOrSelection(page, 'bread', context.touch);
      await page.getByLabel('Text bearbeiten').fill('Verworfen');
      await editDialog(page).getByRole('button', { name: 'Abbrechen' }).click();
      await expect(editDialog(page)).not.toBeVisible();
      expect(commands).toHaveLength(1);
      expect(await focusOnBody(page)).toBe(false);
      await page.goBack();
      await expect(overview(page)).toBeVisible();
    });

    test('a price chip opens the dialog at the visible, focused price field', async ({
      page,
    }) => {
      await mock(page);
      await page.goto('/');
      await openStream(page, 'Einkauf');
      await row(page, 'milk').getByTestId('price-chip').click();
      await expect(editDialog(page)).toBeVisible();
      const price = editDialog(page).getByRole('textbox', { name: 'Preis' });
      await expect(price).toBeFocused();
      await expect(price).toBeInViewport();
      await expect(price).toHaveValue('1,29');
      await editDialog(page).getByRole('button', { name: 'Abbrechen' }).click();
      await expect(row(page, 'milk').getByTestId('price-chip')).toBeFocused();
    });

    test('a due chip opens the dialog at the due field; × removes the due', async ({
      page,
    }) => {
      const { commands } = await mock(page);
      await page.goto('/');
      await openStream(page, 'Einkauf');
      await row(page, 'doc').getByTestId('due-badge').click();
      const date = editDialog(page).locator('#due-date-input');
      await expect(date).toBeFocused();
      await expect(date).toBeInViewport();
      const clear = editDialog(page).getByRole('button', {
        name: 'Fälligkeit entfernen',
      });
      await expect(clear).toBeVisible();
      await expect(
        editDialog(page).getByRole('button', { name: 'Datum entfernen' }),
      ).toHaveCount(0);
      // × sits in the date field's row, right of the field.
      const field = (await date.boundingBox())!;
      const cross = (await clear.boundingBox())!;
      expect(
        Math.abs(cross.y + cross.height / 2 - (field.y + field.height / 2)),
      ).toBeLessThan(4);
      await clear.click();
      await expect(date).toHaveValue('');
      await expect(clear).toHaveCount(0);
      await expect(date).toBeFocused();
      await editDialog(page).getByRole('button', { name: 'Speichern' }).click();
      await expect.poll(() => commands.length).toBe(1);
      expect(commands[0]!.content).not.toHaveProperty('due');
    });

    test('in selection mode a chip tap selects instead of opening', async ({
      page,
    }) => {
      await mock(page);
      await page.goto('/');
      await openStream(page, 'Einkauf');
      await longPress(page, 'bread');
      await expect(page.locator('.selection-bar')).toBeVisible();
      await row(page, 'milk').getByTestId('price-chip').click();
      await expect(page.getByText('2 ausgewählt')).toBeVisible();
      await expect(editDialog(page)).not.toBeVisible();
    });

    test('settings are reachable from the list and the stream; Back closes them', async ({
      page,
    }) => {
      await mock(page);
      await page.goto('/');
      const account = page.getByRole('button', { name: 'Konto öffnen' });
      await account.click();
      const panel = page.locator('#account-panel');
      // #328: the overview has no duplicate entry point; only the FAB
      // opens „Neuer Stream“.
      await expect(
        panel.getByRole('button', { name: 'Streams verwalten' }),
      ).toHaveCount(0);
      await expect(panel.getByRole('radio')).toHaveCount(0);
      await panel.getByRole('button', { name: 'Einstellungen' }).click();
      const settings = page.locator('dialog.settings-dialog');
      await expect(settings).toBeVisible();
      await expect(
        settings.getByRole('radio', { name: 'Dunkel' }),
      ).toBeVisible();
      await expect(settings.getByText('Akzentfarbe')).toBeVisible();
      await expect(page.locator('#settings-title')).toBeFocused();
      await page.goBack();
      await expect(settings).not.toBeVisible();
      await expect(overview(page)).toBeVisible();
      await expect(account).toBeFocused();

      await openStream(page, 'Einkauf');
      // #420: phones have no account button in the stream header; the same
      // path is checked just above that breakpoint.
      const size = page.viewportSize()!;
      if (size.width <= 600) {
        await expect(
          page.getByRole('button', { name: 'Konto öffnen' }),
        ).toHaveCount(0);
        await page.setViewportSize({ width: 700, height: size.height });
      }
      // #340: „Stream bearbeiten“ no longer lives in the account menu.
      await page.getByRole('button', { name: 'Konto öffnen' }).click();
      await expect(
        panel.getByRole('button', { name: 'Streams verwalten' }),
      ).toHaveCount(0);
      await panel.getByRole('button', { name: 'Einstellungen' }).click();
      await expect(settings).toBeVisible();
      await settings.getByRole('radio', { name: 'Dunkel' }).check();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await page.keyboard.press('Escape');
      await expect(settings).not.toBeVisible();
      await expect(page.locator('.stream-title')).toHaveText('Einkauf');
      // Escape removed the settings' history entry: one Back leaves the stream.
      // #315: the dialog hides at once, but its native `close` event, which
      // removes that entry with the app's own Back, follows as a later task.
      // A Back before it would close the already hidden layer instead; wait
      // until the app's Back has landed on the stream's entry.
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (history.state as { dreamStream?: string } | null)?.dreamStream,
          ),
        )
        .toBe('stream');
      await page.goBack();
      await expect(overview(page)).toBeVisible();
    });

    test('„Stream bearbeiten“ shows the actions of this stream (rename, delete)', async ({
      page,
    }) => {
      await mock(page);
      await page.goto('/');
      await openStream(page, 'Garten');
      // #340: „Stream bearbeiten“ opens via a tap on the stream header now.
      await openStreamEditor(page);
      const manager = page.getByRole('dialog', { name: 'Stream bearbeiten' });
      await expect(manager).toBeVisible();
      await expect(manager.getByLabel('Name des aktiven Streams')).toHaveValue(
        'Garten',
      );
      await expect(
        manager.getByRole('button', { name: 'Stream löschen …' }),
      ).toBeVisible();
    });
  });
}

test.describe('cold start inside a stream (AC 4)', () => {
  test('a start link into a stream: Back shows the list, not leaving the app', async ({
    page,
  }) => {
    await mock(page);
    await page.goto('/?open-stream=garden&open-entry=mow');
    await expect(page.locator('.stream-title')).toHaveText('Garten');
    const start = new URL(page.url()).origin;
    await page.goBack();
    await expect(overview(page)).toBeVisible();
    expect(new URL(page.url()).origin).toBe(start);
  });

  // ADR-44: no single-stream shortcut; start and reload show the overview.
  test('a reload inside the only stream shows the overview', async ({
    page,
  }) => {
    await mock(page, [STREAMS[0]!]);
    await page.goto('/');
    await openStream(page, 'Einkauf');
    await page.reload();
    await expect(overview(page)).toBeVisible();
    await expect(page.locator('.stream-title')).toHaveCount(0);
  });

  for (const lateImageError of [false, true]) {
    const suffix = lateImageError ? ' (late image-index error)' : '';
    test(`an edit dialog after a cold start: Back order dialog → stream → list${suffix}`, async ({
      page,
    }) => {
      const { commands } = await mock(page);
      let releaseImages: (() => void) | undefined;
      if (lateImageError) {
        const gate = new Promise<void>((resolve) => {
          releaseImages = resolve;
        });
        await page.route('**/v1/streams/home/images', async (route) => {
          await gate;
          await route.fulfill({ status: 404, json: {} });
        });
      }
      await page.goto('/?open-stream=home&open-entry=bread');
      await expect(page.locator('.stream-title')).toHaveText('Einkauf');
      // The title precedes the notification jump's deferred scroll/focus.
      // Wait for its observable completion, then use a stable, hit-tested click.
      await expect(row(page, 'bread').getByRole('checkbox')).toBeFocused();
      if (releaseImages) {
        const notice = page.getByText('Bildübersicht gerade nicht verfügbar.');
        await expect(notice).not.toBeVisible();
        const before = (await row(page, 'bread').boundingBox())!;
        releaseImages();
        await expect(notice).toBeVisible();
        await expect
          .poll(async () => (await row(page, 'bread').boundingBox())?.y)
          .toBeGreaterThan(before.y);
      }
      await row(page, 'bread').locator('.menu-trigger').click();
      await row(page, 'bread')
        .getByRole('button', { name: 'Bearbeiten' })
        .click();
      await expect(editDialog(page)).toBeVisible();
      await expect(page.getByLabel('Text bearbeiten')).toHaveValue('Brot');
      await page.goBack();
      await expect(editDialog(page)).not.toBeVisible();
      await expect(page.locator('.stream-title')).toHaveText('Einkauf');
      expect(commands).toHaveLength(0);
      await page.goBack();
      await expect(overview(page)).toBeVisible();
    });
  }
});

test('settings are reachable from the share view (AC 9)', async ({ page }) => {
  // The static server has no app-shell fallback for /share (see #216 spec).
  await page.route(
    (url) => url.pathname === '/share',
    async (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: await readFile('apps/web/dist/web/browser/index.html', 'utf8'),
      }),
  );
  await mock(page);
  await page.goto('/share?title=&text=Hallo%20Welt&url=');
  const heading = page.getByRole('heading', { name: 'Geteilter Inhalt' });
  await expect(heading).toBeVisible();
  await page.getByRole('button', { name: 'Konto öffnen' }).click();
  await page
    .locator('#account-panel')
    .getByRole('button', { name: 'Einstellungen' })
    .click();
  const settings = page.locator('dialog.settings-dialog');
  await expect(settings).toBeVisible();
  await expect(settings.getByText('Darstellung')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).not.toBeVisible();
  await expect(heading).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Konto öffnen' }),
  ).toBeFocused();
});

for (const mode of ['light', 'dark'] as const)
  test(`screenshots 390 px ${mode}: edit dialog and settings`, async ({
    page,
  }) => {
    test.skip(!shotsDir, 'SHOTS_DIR not set');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: mode });
    await mock(page);
    await page.goto('/');
    await openStream(page, 'Einkauf');
    await page.screenshot({ path: `${shotsDir}/list-preview-${mode}.png` });
    await row(page, 'doc').getByTestId('due-badge').click();
    await expect(editDialog(page)).toBeVisible();
    await page.locator('#edit-title').focus();
    await page.screenshot({ path: `${shotsDir}/edit-dialog-390-${mode}.png` });
    await editDialog(page).getByRole('button', { name: 'Abbrechen' }).click();
    await page.getByRole('button', { name: 'Konto öffnen' }).click();
    await page
      .locator('#account-panel')
      .getByRole('button', { name: 'Einstellungen' })
      .click();
    await expect(page.locator('dialog.settings-dialog')).toBeVisible();
    await page.screenshot({ path: `${shotsDir}/settings-390-${mode}.png` });
  });

for (const bubble of ['own', 'foreign'] as const)
  for (const mode of ['light', 'dark'] as const)
    for (const width of [320, 390, 1200])
      test(`link preview keeps air below the bubble's top edge (AC 8) ${bubble} ${mode} ${width}px`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.emulateMedia({ colorScheme: mode });
        const entry = (entryId: string, text: string) =>
          item('home', entryId, text);
        const entries = [
          entry('a', 'Davor'),
          entry('link', 'Rezept https://example.org/rezept'),
          entry('b', 'Danach'),
        ];
        const order = entries.map((e) => e.entryId);
        await page.route('**/v1/**', async (route) => {
          const path = new URL(route.request().url()).pathname;
          if (path === '/v1/auth/session')
            return route.fulfill({
              json: {
                accountId: 'a',
                defaultStreamId: 'home',
                authenticationGeneration: '1',
                sessionExpiresAt: '2030-01-01T00:00:00Z',
              },
            });
          if (path === '/v1/streams')
            return route.fulfill({ json: { streams: [STREAMS[0]] } });
          if (path === '/v1/streams/home/entries')
            return route.fulfill({
              json: {
                precondition: 'p',
                revision: '1',
                orderRevision: '1',
                order: ['a', 'link', 'b'],
                entries: [
                  entry('a', 'Davor'),
                  entry('link', 'Rezept https://example.org/rezept'),
                  entry('b', 'Danach'),
                ],
              },
            });
          if (path === '/v1/link-preview')
            return route.fulfill({
              json: {
                url: 'https://example.org/rezept',
                title: 'Gemüse aus dem Ofen',
                description: 'Ein einfaches Rezept.',
                siteName: 'Beispielküche',
              },
            });
          return route.fulfill({ status: 404, json: {} });
        });
        // Registered last: answers first, everything else falls through.
        await page.route('**/v1/**', async (route) => {
          const path = new URL(route.request().url()).pathname;
          // #271 review: a foreign member's bubble in a shared stream (own
          // name hidden, creator line) needs the same inset.
          if (bubble === 'foreign' && path === '/v1/sharing')
            return route.fulfill({
              json: {
                streams: [
                  { streamId: 'home', ownerName: 'nils', members: ['Anna'] },
                ],
              },
            });
          if (
            bubble === 'foreign' &&
            path === '/v1/streams/home/scoped-entries'
          )
            return route.fulfill({
              json: {
                precondition: 'p',
                revision: '1',
                orderRevision: '1',
                order,
                entries,
                epoch: 'E1',
                orderPrecondition: 'O1',
                entryPreconditions: Object.fromEntries(
                  order.map((e) => [e, `T-${e}`]),
                ),
                creators: Object.fromEntries(
                  order.map((e) => [
                    e,
                    e === 'link'
                      ? { self: false, name: 'Anna' }
                      : { self: true, name: 'nils' },
                  ]),
                ),
              },
            });
          return route.fallback();
        });
        await page.goto('/');
        await openOnlyStream(page);
        await expect(row(page, 'link').locator('.preview-card')).toBeVisible();
        if (bubble === 'foreign')
          await expect(row(page, 'link')).toHaveClass(/\bforeign\b/u);
        else await expect(row(page, 'link')).not.toHaveClass(/\bforeign\b/u);
        const gaps = await page.evaluate(() => {
          const box = (selector: string) =>
            document.querySelector(selector)!.getBoundingClientRect();
          const before = box('li[data-entry-id="a"] .bubble');
          const bubble = box('li[data-entry-id="link"] .bubble');
          const card = box('li[data-entry-id="link"] .preview-card');
          const after = box('li[data-entry-id="b"] .bubble');
          return {
            inset: card.top - bubble.top,
            // #420: the author's name stands between a foreign run and
            // the entry before it.
            above:
              (document
                .querySelector('li[data-entry-id="link"] .run-author')
                ?.getBoundingClientRect().top ?? bubble.top) - before.bottom,
            below: after.top - bubble.bottom,
          };
        });
        // Was 2 px (the card's margin collapsed through the bubble): now
        // 8 px more inside the bubble, and the rows keep their usual gap.
        expect(gaps.inset).toBeGreaterThanOrEqual(8);
        expect(gaps.inset).toBeLessThanOrEqual(12);
        expect(Math.abs(gaps.above - gaps.below)).toBeLessThanOrEqual(1);
        if (shotsDir && width === 390)
          await page.screenshot({
            path: `${shotsDir}/link-preview-390-${bubble}-${mode}.png`,
          });
      });
