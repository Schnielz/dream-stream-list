import { expect, test, type Page } from '@playwright/test';
import {
  attachComposerCapture,
  startComposerCapture,
} from './composer-capture.js';
import { openOnlyStream } from './open.js';

test.afterEach(async ({ page }, info) => {
  if (info.status !== info.expectedStatus)
    await attachComposerCapture(page, info);
});

async function enter(page: Page, username: string) {
  await page.goto('/');
  await page.getByLabel('Benutzername').fill(username);
  await page.getByLabel('Passwort').fill('synthetic test password');
  await page.getByRole('button', { name: 'Registrieren' }).click();
  await expect(page.getByRole('status')).toContainText(
    'Registrierung erfolgreich',
  );
  await page.getByLabel('Passwort').fill('synthetic test password');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await openOnlyStream(page);
  await expect(
    page.getByText('Keine Einträge.', { exact: true }),
  ).toBeVisible();
}
async function create(page: Page, text: string) {
  const composer = page.getByRole('region', { name: 'Composer' });
  const input = composer.locator('textarea');
  await startComposerCapture(page);
  await input.fill(text);
  await composer.locator('.composer-add').click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  // The status can still refer to a previous save; wait for this entry and reset.
  await expect(
    page.locator('li[data-entry-id] .text-action').getByText(text.trim(), {
      exact: true,
    }),
  ).toBeVisible();
  await expect(input).toHaveValue('');
  await expect(input).toBeEnabled();
}
// The app writes over `scoped-mutations` (ADR-30 Phase 2) and only
// falls back to `mutations` against an older server; both are writes.
const MUTATIONS = /\/v1\/streams\/[^/]+\/(?:scoped-)?mutations$/u;
const rows = (page: Page) => page.locator('li[data-entry-id]');

test('composer capture records internal state and survives reload', async ({
  page,
}) => {
  await enter(page, 'B3Capture');
  await startComposerCapture(page);
  await page.locator('.composer-zone textarea').fill('capture-before-reload');
  await page.reload();
  await expect(
    page.getByRole('button', { name: 'Konto öffnen' }),
  ).toBeVisible();
  const events = await page.evaluate(
    () =>
      (
        window as Window & {
          composerCapture113?: {
            events: { label: string; domValue?: string; state: unknown }[];
          };
        }
      ).composerCapture113?.events ?? [],
  );
  expect(events).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        domValue: 'capture-before-reload',
        textareaDisabled: false,
        buttonDisabled: false,
        state:
          process.env['COMPOSER_DIAGNOSTIC_DEV_BUILD'] === '1'
            ? expect.objectContaining({
                draft: expect.objectContaining({
                  kind: 'create',
                  type: 'item',
                  content: expect.objectContaining({
                    text: 'capture-before-reload',
                  }),
                }),
                saving: false,
                uncertain: false,
                needsReview: false,
                ready: true,
                composerType: 'item',
              })
            : 'unavailable (production build)',
      }),
      expect.objectContaining({ label: 'capture-start' }),
    ]),
  );
  expect(
    events.filter((event: { label: string }) => event.label === 'capture-start')
      .length,
  ).toBeGreaterThanOrEqual(2);
});
const row = (page: Page, text: string) =>
  rows(page).filter({ has: page.locator('.text-action', { hasText: text }) });
async function selectRow(rowLocator: ReturnType<typeof row>) {
  const selectBtn = rowLocator.getByRole('button', { name: /auswählen$/ });
  if (await selectBtn.isVisible()) {
    await selectBtn.click();
  } else {
    await rowLocator.getByRole('button', { name: /^Menü für/ }).click();
    await rowLocator
      .page()
      .getByRole('group', { name: 'Eintragsaktionen' })
      .getByRole('button', { name: 'Auswählen', exact: true })
      .click();
  }
}
async function texts(page: Page) {
  return rows(page)
    .locator('.text-action')
    .allTextContents()
    .then((values) => values.map((value) => value.trim()));
}

test('composer clear and keyboard-back preserve unsent input and protect an in-flight real save', async ({
  page,
}) => {
  await enter(page, 'Composer252');
  const input = page.getByRole('textbox', {
    name: 'Neuer Eintrag',
    exact: true,
  });
  const clear = page.getByRole('button', { name: 'Eingabe löschen' });
  const back = page.getByRole('button', { name: 'Zurück zur Streamliste' });
  await input.fill('Morgen Einkauf 5 €');
  await input.press('Escape');
  await expect(input).toHaveValue('Morgen Einkauf 5 €');
  await expect(input).not.toBeFocused();
  await input.focus();
  await back.click();
  await expect(input).not.toBeFocused();
  await expect(input).toHaveValue('Morgen Einkauf 5 €');
  await clear.click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('');
  await expect(rows(page)).toHaveCount(0);
  let releaseWrite!: () => void;
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const release = new Promise<void>((resolve) => {
    releaseWrite = resolve;
  });
  await page.route(MUTATIONS, async (route) => {
    markStarted();
    await release;
    await route.continue();
  });
  await input.fill('Protected composer entry');
  await page.locator('.composer-add').click();
  await started;
  await expect(clear).toBeDisabled();
  await input.press('Escape');
  await expect(input).toHaveValue('Protected composer entry');
  await expect(input).not.toBeFocused();
  releaseWrite();
  await expect(row(page, 'Protected composer entry')).toHaveCount(1);
  await expect(input).toHaveValue('');
  await expect(clear).toHaveCount(0);
});

test('create waits for its own save and composer reset', async ({ page }) => {
  await enter(page, 'B3CreateSync');
  await create(page, 'First sync');
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let entered!: () => void;
  const requestSeen = new Promise<void>((resolve) => (entered = resolve));
  await page.route(MUTATIONS, async (route) => {
    entered();
    await gate;
    await route.continue();
  });
  const saving = create(page, 'Second sync');
  try {
    await requestSeen;
    const finishedEarly = await Promise.race([
      saving.then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 300)),
    ]);
    expect(finishedEarly).toBe(false);
  } finally {
    release();
  }
  await saving;
  await expect(row(page, 'Second sync')).toHaveCount(1);
});

test('edit dialog respects composition, Shift-Enter and focus, and reload preserves scroll position', async ({
  page,
}) => {
  await enter(page, 'B3Focus');
  for (let i = 0; i < 10; i++)
    await create(page, `Entry ${i} ` + 'variable line '.repeat(i * 4));
  const first = row(page, 'Entry 0');
  await first.getByRole('button', { name: /^Menü für/ }).click();
  await page
    .getByRole('group', { name: 'Eintragsaktionen' })
    .getByRole('button', { name: 'Bearbeiten', exact: true })
    .click();
  // #271: the dialog's title has the focus; the user taps the field.
  await expect(page.locator('#edit-title')).toBeFocused();
  const editor = page.getByLabel('Text bearbeiten');
  await editor.focus();
  await editor.fill('Inline');
  await editor.dispatchEvent('keydown', {
    key: 'Enter',
    isComposing: true,
    bubbles: true,
  });
  await expect(editor).toBeVisible();
  await editor.press('End');
  await editor.press('Shift+Enter');
  await editor.pressSequentially('line');
  await expect(editor).toHaveValue('Inline\nline');
  await editor.press('Enter');
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(
    row(page, 'Inline').getByRole('button', {
      name: /^Menü für/,
    }),
  ).toBeFocused();
  const viewport = page.getByLabel('Stream-Scrollbereich', { exact: true });
  await viewport.evaluate((element) => {
    element.scrollTop = 100;
    element.dispatchEvent(new Event('scroll'));
  });
  const before = await viewport.evaluate((element) => element.scrollTop);
  expect(before).toBeGreaterThan(0);
  const response = page.waitForResponse((response) =>
    /\/(?:scoped-)?entries$/u.test(new URL(response.url()).pathname),
  );
  // #340: no manual reload button any more. Another client changes the
  // last entry (below the viewport), so the background refresh on return
  // (`focus` → poll → revision moved → entries read) must keep the scroll.
  const status = await page.evaluate(async () => {
    const streams = (await (await fetch('/v1/streams')).json()) as {
      streams: { streamId: string }[];
    };
    const id = streams.streams[0]!.streamId;
    const current = (await (
      await fetch(`/v1/streams/${id}/entries`)
    ).json()) as {
      precondition: string;
      entries: { entryId: string; content?: { text?: string } }[];
    };
    const last = current.entries.find((entry) =>
      entry.content?.text?.startsWith('Entry 9 '),
    )!;
    const csrf = document.cookie
      .split('; ')
      .find((c) => c.startsWith('dream_stream_csrf='))!
      .split('=')[1]!;
    return (
      await fetch(`/v1/streams/${id}/mutations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-dream-stream-csrf': decodeURIComponent(csrf),
        },
        body: JSON.stringify({
          operationId: crypto.randomUUID(),
          precondition: current.precondition,
          command: {
            kind: 'edit',
            entryId: last.entryId,
            type: 'item',
            content: { text: 'Entry 9 changed elsewhere', checked: false },
          },
        }),
      })
    ).status;
  });
  expect(status).toBe(200);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await response;
  await expect
    .poll(async () =>
      Math.abs(
        (await viewport.evaluate((element) => element.scrollTop)) - before,
      ),
    )
    .toBeLessThan(2);
});

test('details render the date and return focus without browser errors', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await enter(page, 'B3Details');
  await create(page, 'Details example');
  const trigger = row(page, 'Details example').getByRole('button', {
    name: /^Menü für/,
  });
  await trigger.click();
  await page
    .getByRole('group', { name: 'Eintragsaktionen' })
    .getByRole('button', { name: 'Details anzeigen' })
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').locator('time')).not.toHaveText('');
  await page.getByRole('button', { name: 'Details schließen' }).click();
  await expect(trigger).toBeFocused();
  expect(errors).toEqual([]);
});

test('literal search navigates individual hits without filtering or executing markup', async ({
  page,
}) => {
  await enter(page, 'B3Search');
  await create(page, 'Alpha alpha');
  await create(page, '<img src=x onerror=alert(1)>');
  await create(page, 'Unrelated');
  await page.getByRole('button', { name: 'Suche öffnen' }).click();
  await page.getByRole('searchbox').fill('alpha');
  await expect(page.getByTestId('match-count')).toHaveText('1/2');
  await expect(rows(page)).toHaveCount(3);
  await expect(page.locator('mark')).toHaveCount(2);
  await page.getByRole('button', { name: 'Nächster Treffer' }).click();
  await expect(page.getByTestId('match-count')).toHaveText('2/2');
  await expect(page.locator('mark.active-match')).toHaveText('alpha');
  await page.getByRole('searchbox').fill('<img');
  await expect(page.getByTestId('match-count')).toHaveText('1/1');
  await expect(page.locator('li img')).toHaveCount(0);
});

test('pointer single and multi-drag retain stream order and pointer cancellation does not write', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 1600 });
  await enter(page, 'B3Pointer');
  for (const text of ['First', 'Middle', 'Last']) await create(page, text);
  async function drag(from: string, target: string, after: boolean) {
    const handle = row(page, from).getByRole('button', {
      name: from + ' verschieben',
      exact: true,
    });
    await handle.scrollIntoViewIfNeeded();
    const start = (await handle.boundingBox())!;
    const end = (await row(page, target).boundingBox())!;
    await page.mouse.move(
      start.x + start.width / 2,
      start.y + start.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      end.x + end.width / 2,
      end.y + (after ? end.height - 3 : 3),
      { steps: 10 },
    );
    await page.mouse.up();
  }
  await drag('Last', 'First', false);
  await expect.poll(() => texts(page)).toEqual(['Last', 'First', 'Middle']);
  await selectRow(row(page, 'Last'));
  await selectRow(row(page, 'Middle'));
  await drag('Middle', 'First', true);
  await expect.poll(() => texts(page)).toEqual(['First', 'Last', 'Middle']);
  await page.getByRole('button', { name: 'Auswahl beenden' }).click();
  let writes = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && MUTATIONS.test(request.url())) writes++;
  });
  const handle = row(page, 'First').getByRole('button', {
    name: 'First verschieben',
    exact: true,
  });
  // #118: the rows still glide after leaving selection mode. hover() waits for
  // a stable handle; otherwise the press lands on another row.
  await expect(page.locator('.selection-bar')).toHaveCount(0);
  await handle.hover();
  const start = (await handle.boundingBox())!;
  await page.mouse.move(start.x + 5, start.y + 5);
  await page.mouse.down();
  await page.mouse.move(start.x + 5, start.y + 45, { steps: 5 });
  await handle.dispatchEvent('pointercancel', { pointerId: 1, bubbles: true });
  await page.mouse.up();
  await expect(page.locator('[data-trash]')).toHaveCount(0);
  expect(writes).toBe(0);
  expect(await texts(page)).toEqual(['First', 'Last', 'Middle']);
});

test('long press selects without checking and drag to trash supports undo', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 1600 });
  await enter(page, 'B3LongPress');
  await create(page, 'Long press');
  const text = row(page, 'Long press').locator('.text-action');
  const bounds = (await text.boundingBox())!;
  await page.mouse.move(bounds.x + 5, bounds.y + 5);
  await page.mouse.down();
  await page.waitForTimeout(650); // Real user long-press threshold, not a request race.
  await page.mouse.up();
  await expect(page.getByText('1 ausgewählt', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Auswahl beenden' }).click();
  await expect(
    row(page, 'Long press').getByRole('checkbox', {
      name: 'Long press',
      exact: true,
    }),
  ).not.toBeChecked();
  const handle = row(page, 'Long press').getByRole('button', {
    name: 'Long press verschieben',
    exact: true,
  });
  const start = (await handle.boundingBox())!;
  await page.mouse.move(start.x + 5, start.y + 5);
  await page.mouse.down();
  await page.mouse.move(start.x + 5, start.y + 25, { steps: 5 });
  await expect(page.locator('[data-trash]')).toBeVisible();
  const trash = (await page.locator('[data-trash]').boundingBox())!;
  await page.mouse.move(trash.x + trash.width / 2, trash.y + trash.height / 2, {
    steps: 10,
  });
  await page.mouse.up();
  await expect(rows(page)).toHaveCount(0);
  await page.getByRole('button', { name: /^Rückgängig/ }).click();
  await expect(row(page, 'Long press')).toHaveCount(1);
  await expect(
    row(page, 'Long press').getByRole('checkbox', {
      name: 'Long press',
      exact: true,
    }),
  ).not.toBeChecked();
});

test('keyboard block reorder and selected delete undo persist after reload', async ({
  page,
}) => {
  await enter(page, 'B3Order');
  for (const text of ['First', 'Middle', 'Last']) await create(page, text);
  await selectRow(row(page, 'First'));
  await selectRow(row(page, 'Middle'));
  await row(page, 'Middle')
    .getByRole('button', { name: 'Middle verschieben', exact: true })
    .press('ArrowDown');
  await expect.poll(() => texts(page)).toEqual(['Last', 'First', 'Middle']);
  await page.reload();
  await openOnlyStream(page);
  await expect(
    page.getByRole('button', { name: 'Konto öffnen' }),
  ).toBeVisible();
  await expect.poll(() => texts(page)).toEqual(['Last', 'First', 'Middle']);
  await selectRow(row(page, 'First'));
  await selectRow(row(page, 'Last'));
  await page
    .getByRole('button', { name: 'Auswahl löschen', exact: true })
    .click();
  await expect.poll(() => texts(page)).toEqual(['Middle']);
  await page.getByRole('button', { name: /^Rückgängig/ }).click();
  await expect.poll(() => texts(page)).toEqual(['Last', 'First', 'Middle']);
  await page.reload();
  await openOnlyStream(page);
  await expect(
    page.getByRole('button', { name: 'Konto öffnen' }),
  ).toBeVisible();
  await expect.poll(() => texts(page)).toEqual(['Last', 'First', 'Middle']);
});
