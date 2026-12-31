import { expect, test, type Page } from '@playwright/test';

/**
 * #273 (ADR-34): „Verschieben“ in the selection bar and its dialog against
 * a mocked API (scoped reads, transfer routes). Layout at 320/390/1200 px in
 * light and dark, filter with umlauts, kept target selection, identical
 * names, many targets, empty filter, confirmation, unclear outcome without
 * retry and blocked states. The real two-account proof is
 * `e2e-real/item-transfer.spec.ts`. With SHOTS_DIR set, screenshots are
 * saved there (not committed).
 */
interface MockEntry {
  entryId: string;
  streamId: 's';
  type: 'item' | 'heading';
  createdAt: string;
  content: { text: string; checked?: boolean; due?: { date: string } };
}
type CommitMode = 'applied' | 'lost' | 'conflict';

const long =
  'Ein sehr langer Streamname für die gemeinsame Wohnungsrenovierung im Frühjahr';
const item = (entryId: string, text: string, due?: string): MockEntry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2026-11-20T08:00:00Z',
  content: { text, checked: false, ...(due ? { due: { date: due } } : {}) },
});

async function setup(
  page: Page,
  width: number,
  options: { commit?: CommitMode; many?: boolean } = {},
) {
  await page.setViewportSize({ width, height: 800 });
  let entries: MockEntry[] = [
    {
      entryId: 'h',
      streamId: 's',
      type: 'heading',
      createdAt: '2026-11-20T08:00:00Z',
      content: { text: 'Markt' },
    },
    item('a', 'Äpfel', '2031-03-02'),
    item('b', 'Brot'),
    item('c', 'Käse'),
  ];
  let revision = 1;
  const transferStreams = [
    { streamId: 's', name: 'Einkauf', role: 'owner', shared: false },
    { streamId: 't1', name: 'Haus', role: 'editor', shared: true },
    { streamId: 't2', name: long, role: 'owner', shared: false },
    { streamId: 't3', name: 'Haus', role: 'owner', shared: false },
    { streamId: 't4', name: 'Übersee', role: 'owner', shared: false },
    ...(options.many
      ? Array.from({ length: 40 }, (_, index) => ({
          streamId: `m${index}`,
          name: `Liste ${index + 1}`,
          role: 'owner',
          shared: index % 3 === 0,
        }))
      : []),
  ];
  const calls: { path: string; body: unknown }[] = [];
  const page_ = () => ({
    precondition: `p${revision}`,
    revision: String(revision),
    orderRevision: String(revision),
    order: entries.map((entry) => entry.entryId),
    entries,
    epoch: 'E1',
    orderPrecondition: `O${revision}`,
    entryPreconditions: Object.fromEntries(
      entries.map((entry) => [entry.entryId, `T-${entry.entryId}`]),
    ),
  });
  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const post = request.method() === 'POST';
    if (post) calls.push({ path, body: request.postDataJSON() as unknown });
    if (path === '/v1/auth/session')
      return route.fulfill({
        json: {
          accountId: 'a',
          username: 'nils',
          defaultStreamId: 's',
          authenticationGeneration: '1',
          sessionExpiresAt: '2030-01-01T00:00:00Z',
        },
      });
    if (path === '/v1/streams')
      return route.fulfill({
        json: {
          streams: transferStreams.slice(0, 5).map((stream) => ({
            streamId: stream.streamId,
            name: stream.name,
            createdAt: '2026-01-01T00:00:00Z',
            role: stream.role,
            revision: String(revision),
            orderRevision: String(revision),
          })),
        },
      });
    if (path === '/v1/sharing')
      return route.fulfill({ json: { streams: [], joined: [] } });
    if (path === '/v1/stream-icons')
      return route.fulfill({ json: { icons: [] } });
    if (path === '/v1/stream-previews')
      return route.fulfill({ json: { previews: [] } });
    if (path === '/v1/hidden-open-counts')
      return route.fulfill({ json: { streamIds: [] } });
    if (path === '/v1/pinned-streams')
      return route.fulfill({ json: { streamIds: [] } });
    if (path === '/v1/archived-streams')
      return route.fulfill({ json: { streamIds: [] } });
    if (path === '/v1/folders')
      return route.fulfill({
        json: { revision: '0', folders: [], assignments: [] },
      });
    if (path === '/v1/push/config')
      return route.fulfill({ json: { available: false } });
    if (path === '/v1/streams/s/personal-reminders')
      return route.fulfill({ json: { reminders: [] } });
    if (path === '/v1/streams/s/scoped-entries')
      return route.fulfill({ json: page_() });
    if (path === '/v1/streams/s/entries')
      return route.fulfill({ json: page_() });
    if (path === '/v1/streams/s/images')
      return route.fulfill({
        json: {
          revision: String(revision),
          images: [
            {
              entryId: 'c',
              imageId: '00000000-0000-4000-8000-0000000000a1',
              position: 0,
              width: 10,
              height: 10,
            },
          ],
        },
      });
    if (path === '/v1/streams/s/item-transfers/targets')
      return route.fulfill({
        json: {
          sourceStreamId: 's',
          targets: transferStreams.map((stream) => ({
            ...stream,
            precondition: `P-${stream.streamId}`,
          })),
        },
      });
    if (path === '/v1/streams/s/item-transfers/prepare') {
      const body = request.postDataJSON() as { operationId: string };
      return route.fulfill({
        json: {
          operationId: body.operationId,
          outcome: 'prepared',
          prepareToken: 'prepare-token-1',
          expiresAt: '2030-01-01T00:15:00Z',
          imageCopies: 1,
        },
      });
    }
    if (path === '/v1/streams/s/item-transfers/commit') {
      const body = request.postDataJSON() as { operationId: string };
      if (options.commit === 'lost') return route.abort('connectionreset');
      if (options.commit === 'conflict')
        return route.fulfill({
          status: 409,
          json: { error: { code: 'CONFLICT', message: 'Reload required.' } },
        });
      entries = entries.filter((entry) => !['a', 'c'].includes(entry.entryId));
      revision++;
      return route.fulfill({
        json: { operationId: body.operationId, outcome: 'applied' },
      });
    }
    if (path === '/v1/streams/s/item-transfers/resolve') {
      const body = request.postDataJSON() as { operationId: string };
      if (options.commit === 'conflict')
        return route.fulfill({
          json: { operationId: body.operationId, outcome: 'cancelled' },
        });
      entries = entries.filter((entry) => !['a', 'c'].includes(entry.entryId));
      revision++;
      return route.fulfill({
        json: { operationId: body.operationId, outcome: 'applied' },
      });
    }
    if (path === '/v1/streams/s/item-transfers/abort') {
      const body = request.postDataJSON() as { operationId: string };
      return route.fulfill({
        json: { operationId: body.operationId, outcome: 'cancelled' },
      });
    }
    return route.fulfill({
      status: 404,
      json: { error: { code: 'NOT_FOUND', message: 'Not found.' } },
    });
  });
  const transferCalls = (action: string) =>
    calls.filter((call) => call.path.endsWith(`/item-transfers/${action}`));
  return { calls, transferCalls };
}

async function select(page: Page, ...ids: string[]) {
  // Several streams: the app starts on the list; open the source.
  await page.getByRole('button', { name: /^Einkauf/ }).click();
  const [first, ...rest] = ids;
  const row = page.locator(`li[data-entry-id="${first}"]`);
  await row.locator('.menu-trigger').click();
  await row.getByRole('button', { name: 'Auswählen', exact: true }).click();
  for (const id of rest)
    await page.locator(`li[data-entry-id="${id}"] .select-toggle`).click();
  await expect(
    page.locator('.selection-bar').getByText(`${ids.length} ausgewählt`),
  ).toBeVisible();
}

const shots = process.env['SHOTS_DIR'];

for (const scheme of ['light', 'dark'] as const)
  for (const interaction of ['hover', 'active'] as const)
    test(`confirmation ${interaction} has readable contrast (${scheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await setup(page, 390);
      await page.goto('/');
      await select(page, 'a');
      await page.getByRole('button', { name: 'Auswahl verschieben' }).click();
      const dialog = page.getByRole('dialog', {
        name: 'Verschieben',
        exact: true,
      });
      await dialog.getByRole('checkbox', { name: /^Übersee/u }).click();
      await dialog.getByRole('button', { name: 'Weiter', exact: true }).click();
      const button = dialog.getByTestId('transfer-confirm');
      await button.hover();
      if (interaction === 'active') await page.mouse.down();
      const colors = await button.evaluate((element, state) => {
        const style = getComputedStyle(element);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext('2d')!;
        const rgb = (color: string) => {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3);
        };
        const luminance = (value: number[]) =>
          value
            .map((v) => v / 255)
            .map((v) =>
              v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
            )
            .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
        const a = luminance(rgb(style.color));
        const b = luminance(rgb(style.backgroundColor));
        return {
          matches: element.matches(`:${state}`),
          color: style.color,
          background: style.backgroundColor,
          ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
        };
      }, interaction);
      expect(colors.matches).toBe(true);
      console.log(`Confirmation ${scheme} ${interaction}:`, colors);
      expect(
        colors.ratio,
        'Normal size button text requires readable contrast',
      ).toBeGreaterThanOrEqual(4.5);
      if (interaction === 'active') {
        await page.mouse.move(0, 0);
        await page.mouse.up();
      }
    });

for (const width of [320, 390, 1200])
  for (const scheme of ['light', 'dark'] as const)
    test(`moves two items into two streams at ${width}px (${scheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const mock = await setup(page, width);
      await page.goto('/');
      await select(page, 'c', 'a');
      const bar = page.locator('.selection-bar');
      const move = bar.getByRole('button', { name: 'Auswahl verschieben' });
      await expect(move).toBeEnabled();
      // All actions in one row inside the viewport (phones: below the count).
      const boxes = await Promise.all(
        (await bar.locator('.selection-action').all()).map(
          async (action) => (await action.boundingBox())!,
        ),
      );
      expect(boxes).toHaveLength(5);
      for (const box of boxes) {
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        expect(Math.abs(box.y - boxes[0]!.y)).toBeLessThan(1);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      if (shots)
        await bar.screenshot({
          path: `${shots}/transfer-bar-${width}-${scheme}.png`,
        });

      await move.click();
      const dialog = page.getByRole('dialog', { name: 'Verschieben' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText('2 Einträge aus „Einkauf“')).toBeVisible();
      const list = dialog.getByRole('list', { name: 'Ziel-Streams' });
      await expect(list.getByRole('listitem')).toHaveCount(5);
      await expect(list.getByText('Quelle')).toBeVisible();
      // Identical names stay apart by ID.
      await expect(list.getByText('Haus · t1')).toBeVisible();
      await expect(list.getByText('Haus · t3')).toBeVisible();
      // Long names wrap inside the dialog.
      const longBox = (await list.getByText(long).boundingBox())!;
      const dialogBox = (await dialog.boundingBox())!;
      expect(longBox.x + longBox.width).toBeLessThanOrEqual(
        dialogBox.x + dialogBox.width,
      );
      // Filter: case-insensitive with umlauts; chosen targets stay chosen.
      await list.getByRole('checkbox', { name: /Haus · t1/ }).click();
      const filter = dialog.getByRole('searchbox', {
        name: 'Streams nach Namen filtern',
      });
      await filter.fill('ÜBER');
      await expect(list.getByRole('listitem')).toHaveCount(1);
      await list.getByRole('checkbox', { name: /Übersee/ }).click();
      await expect(dialog.getByTestId('transfer-chosen')).toHaveText(
        '2 ausgewählt',
      );
      await expect(dialog.getByText('(1 ausgeblendet)')).toBeVisible();
      await filter.fill('gibt es nicht');
      await expect(
        dialog.getByText('Kein Stream passt zu „gibt es nicht“.'),
      ).toBeVisible();
      if (shots)
        await page.screenshot({
          path: `${shots}/transfer-empty-${width}-${scheme}.png`,
        });
      await filter.fill('');
      await expect(
        list.getByRole('checkbox', { name: /Haus · t1/ }),
      ).toBeChecked();
      await dialog.getByRole('button', { name: 'Weiter' }).click();
      const summary = dialog.getByTestId('transfer-summary');
      await expect(summary).toContainText(
        '2 Einträge verschwinden aus „Einkauf“',
      );
      await expect(summary).toContainText('Bildkopien zählen');
      await expect(summary).toContainText('mehrere Benachrichtigungen');
      if (shots)
        await page.screenshot({
          path: `${shots}/transfer-confirm-${width}-${scheme}.png`,
        });
      expect(mock.transferCalls('prepare')).toHaveLength(0);
      const confirm = dialog.getByTestId('transfer-confirm');
      await confirm.dblclick();
      await expect(dialog.getByTestId('transfer-message')).toContainText(
        'vom Server bestätigt',
      );
      expect(mock.transferCalls('prepare')).toHaveLength(1);
      expect(mock.transferCalls('commit')).toHaveLength(1);
      expect(mock.transferCalls('prepare')[0]!.body).toMatchObject({
        entryIds: ['a', 'c'],
        sourceOrderPrecondition: 'O1',
        entryPreconditions: { a: 'T-a', c: 'T-c' },
        includeSource: false,
        targets: [
          { streamId: 't1', precondition: 'P-t1' },
          { streamId: 't4', precondition: 'P-t4' },
        ],
      });
      await dialog.getByRole('button', { name: 'Fertig' }).click();
      await expect(dialog).toBeHidden();
      await expect(bar).toBeHidden();
      await expect(page.locator('li[data-entry-id="a"]')).toHaveCount(0);
      await expect(page.locator('li[data-entry-id="b"]')).toBeVisible();
      expect(errors).toEqual([]);
    });

test('disables the action for headings and while an undo runs, with a hint', async ({
  page,
}) => {
  await setup(page, 390);
  await page.goto('/');
  await select(page, 'h', 'b');
  const move = page.getByRole('button', { name: 'Auswahl verschieben' });
  await expect(move).toBeDisabled();
  await expect(page.locator('#transfer-block')).toHaveText(
    'Nur Listeneinträge auswählen',
  );
  await expect(move).toHaveAttribute('aria-describedby', 'transfer-block');
  await page.locator('li[data-entry-id="h"] .select-toggle').click();
  await expect(move).toBeEnabled();
  await expect(page.locator('#transfer-block')).toHaveCount(0);
});

test('cancel, Escape and Back change nothing and give the focus back', async ({
  page,
}) => {
  const mock = await setup(page, 390);
  await page.goto('/');
  await select(page, 'b');
  const move = page.getByRole('button', { name: 'Auswahl verschieben' });
  const dialog = page.getByRole('dialog', { name: 'Verschieben' });
  await move.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(dialog).toBeHidden();
  await expect(move).toBeFocused();
  await move.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(move).toBeFocused();
  await move.click();
  await expect(
    dialog.getByRole('list', { name: 'Ziel-Streams' }),
  ).toBeVisible();
  // Back closes only the dialog layer; the selection stays.
  await page.goBack();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.selection-bar')).toBeVisible();
  expect(
    mock.calls.filter((call) => call.path.includes('item-transfers')),
  ).toEqual([]);
});

test('keeps an unclear commit visible without retry and resolves on request', async ({
  page,
}) => {
  const mock = await setup(page, 390, { commit: 'lost' });
  await page.goto('/');
  await select(page, 'a');
  await page.getByRole('button', { name: 'Auswahl verschieben' }).click();
  const dialog = page.getByRole('dialog', { name: 'Verschieben' });
  await dialog
    .getByRole('list', { name: 'Ziel-Streams' })
    .getByRole('checkbox', { name: /Übersee/ })
    .click();
  await dialog.getByRole('button', { name: 'Weiter' }).click();
  await dialog.getByTestId('transfer-confirm').click();
  await expect(dialog.getByTestId('transfer-message')).toContainText(
    'Ausgang unklar',
  );
  // Closing is no rollback: a status line keeps the operation visible.
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  const pending = page.getByRole('status').filter({
    hasText: 'Verschieben: Ausgang unklar',
  });
  await expect(pending).toBeVisible();
  // #420: the status line takes its own room; it never covers the composer.
  const field = (await page
    .getByRole('region', { name: 'Composer' })
    .locator('.composer-input')
    .boundingBox())!;
  const line = (await pending.boundingBox())!;
  expect(line.y).toBeGreaterThanOrEqual(field.y + field.height);
  expect(line.y + line.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await expect(
    page.getByRole('button', { name: 'Auswahl verschieben' }),
  ).toBeDisabled();
  expect(mock.transferCalls('commit')).toHaveLength(1);
  await pending.getByRole('button', { name: 'Klären' }).click();
  await dialog.getByRole('button', { name: 'Ausgang klären' }).click();
  await expect(dialog.getByTestId('transfer-message')).toContainText(
    'vom Server bestätigt',
  );
  expect(mock.transferCalls('commit')).toHaveLength(1);
  expect(mock.transferCalls('resolve')).toHaveLength(1);
});

test('a stale commit asks for a reload and a new confirmation', async ({
  page,
}) => {
  const mock = await setup(page, 390, { commit: 'conflict' });
  await page.goto('/');
  await select(page, 'b');
  await page.getByRole('button', { name: 'Auswahl verschieben' }).click();
  const dialog = page.getByRole('dialog', { name: 'Verschieben' });
  await dialog
    .getByRole('list', { name: 'Ziel-Streams' })
    .getByRole('checkbox', { name: /Einkauf/ })
    .click();
  await dialog.getByRole('button', { name: 'Weiter' }).click();
  await expect(dialog.getByTestId('transfer-summary')).toContainText(
    '1 Eintrag wandert in „Einkauf“ ans Ende.',
  );
  await dialog.getByTestId('transfer-confirm').click();
  await expect(dialog.getByTestId('transfer-message')).toContainText(
    'Nichts verschoben',
  );
  await dialog.getByRole('button', { name: 'Neu laden' }).click();
  await expect(dialog).toBeHidden();
  expect(mock.transferCalls('commit')).toHaveLength(1);
  expect(mock.transferCalls('resolve')).toHaveLength(1);
  // The selection stays for a new confirmation; the dialog left no history
  // layer behind: Back ends the selection, the next one reaches the list.
  await expect(page.locator('.selection-bar')).toBeVisible();
  const back = page.getByRole('button', { name: 'Zurück zur Streamliste' });
  await back.click();
  await expect(page.locator('.selection-bar')).toBeHidden();
  await back.click();
  await expect(page.getByRole('list', { name: 'Streams' })).toBeVisible();
});

test('stays usable with many targets', async ({ page }) => {
  await setup(page, 320, { many: true });
  await page.goto('/');
  await select(page, 'b');
  await page.getByRole('button', { name: 'Auswahl verschieben' }).click();
  const dialog = page.getByRole('dialog', { name: 'Verschieben' });
  const list = dialog.getByRole('list', { name: 'Ziel-Streams' });
  await expect(list.getByRole('listitem')).toHaveCount(45);
  const last = list.getByRole('checkbox', { name: 'Liste 40' });
  await last.scrollIntoViewIfNeeded();
  await last.click();
  await expect(last).toBeChecked();
  const next = dialog.getByRole('button', { name: 'Weiter' });
  await expect(next).toBeInViewport();
  await expect(next).toBeEnabled();
});

// #118: nothing may appear above the list while dragging, else the rows move
// away under the pointer and the drop lands elsewhere.
test('dragging a selection does not shift the list', async ({ page }) => {
  await setup(page, 1200);
  await page.goto('/');
  await select(page, 'a', 'b');
  const row = page.locator('li[data-entry-id="c"]');
  const top = async () => (await row.boundingBox())!.y;
  const before = await top();
  const handle = page
    .locator('li[data-entry-id="a"]')
    .getByRole('button', { name: /verschieben$/ });
  const start = (await handle.boundingBox())!;
  await page.mouse.move(start.x + 5, start.y + 5);
  await page.mouse.down();
  await page.mouse.move(start.x + 5, start.y + 25, { steps: 4 });
  await expect(page.locator('[data-trash]')).toBeVisible();
  expect(await top()).toBe(before);
  await page.mouse.up();
});
