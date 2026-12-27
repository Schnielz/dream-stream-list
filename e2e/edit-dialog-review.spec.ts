import { expect, test, type Page } from '@playwright/test';
import { expandEditRow } from './helpers/edit-dialog.js';
import { openOnlyStream } from './helpers/open-only-stream.js';

/**
 * #271 review findings, mocked API: write results inside the open dialog
 * (the page behind is inert), Back before any gesture after a cold start,
 * focus after the edited entry was deleted, an unavailable reminder
 * section and no second personal save while one runs. Synthetic texts.
 */

const NOW = new Date('2026-11-17T09:00:00Z');
test.use({ timezoneId: 'Europe/Berlin', locale: 'de-DE' });

interface MockEntry {
  entryId: string;
  streamId: string;
  type: 'item';
  createdAt: string;
  content: { text: string; checked: boolean; due?: { date: string } };
}
interface Posted {
  operationId: string;
  command: { kind: string; entryId?: string; content?: MockEntry['content'] };
}

const item = (
  entryId: string,
  text: string,
  due?: string,
  streamId = 's',
): MockEntry => ({
  entryId,
  streamId,
  type: 'item',
  createdAt: '2026-10-20T08:00:00Z',
  content: { text, checked: false, ...(due ? { due: { date: due } } : {}) },
});

const STREAM = (streamId: string, name: string) => ({
  streamId,
  name,
  createdAt: '2026-01-01T00:00:00Z',
  role: 'owner',
  revision: '0',
  orderRevision: '0',
});

/** One private stream „Familie“ (classic routes) with personal reminders. */
async function setup(page: Page, initial: MockEntry[]) {
  await page.clock.setFixedTime(NOW);
  await page.setViewportSize({ width: 390, height: 800 });
  const state = { entries: initial };
  let version = 1;
  const posts: Posted[] = [];
  const personal: string[] = [];
  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/v1/auth/session')
      return route.fulfill({
        json: {
          accountId: 'a',
          defaultStreamId: 's',
          authenticationGeneration: '1',
          sessionExpiresAt: '2030-01-01T00:00:00Z',
        },
      });
    if (path === '/v1/streams')
      return route.fulfill({ json: { streams: [STREAM('s', 'Familie')] } });
    if (path === '/v1/sharing') return route.fulfill({ json: { streams: [] } });
    if (path === '/v1/streams/s/entries')
      return route.fulfill({
        json: {
          precondition: `p${version}`,
          revision: String(version),
          orderRevision: String(version),
          order: state.entries.map((entry) => entry.entryId),
          entries: state.entries,
        },
      });
    if (path === '/v1/streams/s/personal-reminders')
      return route.fulfill({ json: { reminders: [] } });
    const reminder =
      /^\/v1\/streams\/s\/entries\/([^/]+)\/personal-reminder$/u.exec(path);
    if (reminder) {
      personal.push(request.method());
      const body = request.postDataJSON() as { before: unknown; zone: string };
      return route.fulfill({ json: { entryId: reminder[1], ...body } });
    }
    if (path === '/v1/streams/s/mutations') {
      const body = request.postDataJSON() as Posted;
      posts.push(body);
      const { command } = body;
      if (command.kind === 'edit' && command.content)
        state.entries = state.entries.map((entry) =>
          entry.entryId === command.entryId
            ? { ...entry, content: command.content! }
            : entry,
        );
      version++;
      return route.fulfill({
        json: {
          operationId: body.operationId,
          outcome: 'applied',
          precondition: `p${version}`,
          undo: null,
        },
      });
    }
    return route.fulfill({
      status: 404,
      json: { error: { code: 'NOT_FOUND', message: 'Not found.' } },
    });
  });
  return { posts, personal, state };
}

const row = (page: Page, id: string) =>
  page.locator(`li[data-entry-id="${id}"]`);
const editDialog = (page: Page) => page.locator('dialog.edit-dialog');

async function openEditor(page: Page, id: string): Promise<void> {
  await row(page, id).hover();
  await row(page, id).locator('.menu-trigger').click();
  await page.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
  await expect(editDialog(page)).toBeVisible();
}

/** A personal reminder „1 hour before“ in the open dialog. */
async function choosePersonal(page: Page): Promise<void> {
  await expandEditRow(page, 'Termin');
  await editDialog(page)
    .locator('#remind-personal-unit')
    .selectOption({ index: 2 });
}

test.describe('write results inside the open dialog (P2-1)', () => {
  test('a failed personal reminder: the reopened dialog says why, as an alert', async ({
    page,
  }) => {
    const { posts, personal } = await setup(page, [
      item('doc', 'Arzt', '2026-11-20'),
    ]);
    await page.route('**/v1/streams/s/entries/*/personal-reminder', (route) => {
      personal.push('FAIL');
      return route.fulfill({ status: 500, json: {} });
    });
    await page.goto('/');
    await openOnlyStream(page);
    await openEditor(page, 'doc');
    await editDialog(page).getByLabel('Text bearbeiten').fill('Arzt neu');
    await choosePersonal(page);
    await editDialog(page)
      .getByRole('button', { name: 'Speichern', exact: true })
      .click();
    await expect.poll(() => personal).toEqual(['FAIL']);
    expect(posts).toHaveLength(1);
    await expect(editDialog(page)).toBeVisible();
    const alert = editDialog(page).getByRole('alert');
    await expect(alert).toHaveText(
      'Persönliche Erinnerung nicht gespeichert – erneut versuchen.',
    );
    await expect(alert).toBeVisible();
    // The polite status region of the dialog stays empty (no double).
    await expect(editDialog(page).getByRole('status')).toHaveText('');
  });

  // #371: the browser reports `close` a task later. When the failed save has
  // reopened the dialog by then, that late event must not count as a new
  // dismissal, which would save (and send the reminder) a second time.
  test('a late close event of the saved dialog does not send twice', async ({
    page,
  }) => {
    const { posts, personal } = await setup(page, [
      item('doc', 'Arzt', '2026-11-20'),
    ]);
    await page.route('**/v1/streams/s/entries/*/personal-reminder', (route) => {
      personal.push('FAIL');
      return route.fulfill({ status: 500, json: {} });
    });
    // Holds back the first `close` until the dialog is open again.
    await page.addInitScript(() => {
      let held = false;
      document.addEventListener(
        'close',
        (event) => {
          const dialog = event.target;
          if (held || !(dialog instanceof HTMLDialogElement)) return;
          if (!dialog.classList.contains('edit-dialog')) return;
          held = true;
          event.stopImmediatePropagation();
          const timer = setInterval(() => {
            if (!dialog.open) return;
            clearInterval(timer);
            dialog.dispatchEvent(new Event('close'));
            dialog.dataset['lateClose'] = 'sent';
          }, 5);
        },
        true,
      );
    });
    await page.goto('/');
    await openOnlyStream(page);
    await openEditor(page, 'doc');
    await editDialog(page).getByLabel('Text bearbeiten').fill('Arzt neu');
    await choosePersonal(page);
    await editDialog(page)
      .getByRole('button', { name: 'Speichern', exact: true })
      .click();
    await expect(editDialog(page)).toHaveAttribute('data-late-close', 'sent');
    await expect(editDialog(page).getByRole('alert')).toHaveText(
      'Persönliche Erinnerung nicht gespeichert – erneut versuchen.',
    );
    await expect(editDialog(page)).toBeVisible();
    // A second send would start at once with the late event.
    await page.waitForTimeout(300);
    expect(personal).toEqual(['FAIL']);
    expect(posts).toHaveLength(1);
  });

  test('a personal reminder without a due: no write, the reason in the dialog', async ({
    page,
  }) => {
    const { posts, personal } = await setup(page, [
      item('doc', 'Arzt', '2026-11-20'),
    ]);
    await page.goto('/');
    await openOnlyStream(page);
    await openEditor(page, 'doc');
    await choosePersonal(page);
    await editDialog(page)
      .getByRole('button', { name: 'Fälligkeit entfernen' })
      .click();
    await editDialog(page)
      .getByRole('button', { name: 'Speichern', exact: true })
      .click();
    await expect(editDialog(page).getByRole('alert')).toHaveText(
      'Nicht gespeichert. Eine Erinnerung braucht eine Fälligkeit.',
    );
    await expect(editDialog(page).getByRole('alert')).toBeVisible();
    expect(posts).toHaveLength(0);
    expect(personal).toHaveLength(0);
  });

  test('a message from before the dialog is not repeated in it', async ({
    page,
  }) => {
    await setup(page, [item('doc', 'Arzt', '2026-11-20'), item('b', 'Brot')]);
    await page.route('**/v1/streams/s/mutations', (route) =>
      route.fulfill({ status: 409, json: { error: 'stale' } }),
    );
    await page.goto('/');
    await openOnlyStream(page);
    await openEditor(page, 'b');
    await editDialog(page).getByLabel('Text bearbeiten').fill('Brot neu');
    await editDialog(page)
      .getByRole('button', { name: 'Speichern', exact: true })
      .click();
    await expect(editDialog(page).getByRole('alert')).toContainText(
      'abgelehnt',
    );
    await editDialog(page)
      .getByRole('button', { name: 'Aktuellen Stand geprüft', exact: false })
      .click();
    await editDialog(page).getByRole('button', { name: 'Abbrechen' }).click();
    await expect(editDialog(page)).not.toBeVisible();
    await openEditor(page, 'doc');
    await expect(editDialog(page).getByRole('alert')).toHaveText('');
  });

  test('the same failure again after reopening is shown again (N1)', async ({
    page,
  }) => {
    const { posts, personal } = await setup(page, [
      item('doc', 'Arzt', '2026-11-20'),
    ]);
    await page.route('**/v1/streams/s/entries/*/personal-reminder', (route) => {
      personal.push('FAIL');
      return route.fulfill({ status: 500, json: {} });
    });
    await page.goto('/');
    await openOnlyStream(page);
    const alert = editDialog(page).getByTestId('edit-write-alert');
    const save = editDialog(page).getByRole('button', {
      name: 'Speichern',
      exact: true,
    });
    const failure =
      'Persönliche Erinnerung nicht gespeichert – erneut versuchen.';
    await openEditor(page, 'doc');
    await choosePersonal(page);
    await save.click();
    await expect.poll(() => personal).toEqual(['FAIL']);
    await expect(alert).toHaveText(failure);
    await editDialog(page).getByRole('button', { name: 'Abbrechen' }).click();
    await expect(editDialog(page)).not.toBeVisible();
    // Reopened: the old failure is not repeated …
    await openEditor(page, 'doc');
    await expect(alert).toHaveText('');
    // … but the identical new failure of this dialog is.
    await choosePersonal(page);
    await save.click();
    await expect.poll(() => personal).toEqual(['FAIL', 'FAIL']);
    await expect(alert).toHaveText(failure);
    await expect(alert).toBeVisible();
    expect(posts).toHaveLength(0);
  });

  test('the same validation failure again after reopening is shown again (N1)', async ({
    page,
  }) => {
    const { posts, personal } = await setup(page, [
      item('doc', 'Arzt', '2026-11-20'),
    ]);
    await page.goto('/');
    await openOnlyStream(page);
    const alert = editDialog(page).getByTestId('edit-write-alert');
    const failure =
      'Nicht gespeichert. Eine Erinnerung braucht eine Fälligkeit.';
    for (const round of [1, 2]) {
      await openEditor(page, 'doc');
      if (round === 2) await expect(alert).toHaveText('');
      await choosePersonal(page);
      await editDialog(page)
        .getByRole('button', { name: 'Fälligkeit entfernen' })
        .click();
      await editDialog(page)
        .getByRole('button', { name: 'Speichern', exact: true })
        .click();
      await expect(alert).toHaveText(failure);
      await editDialog(page).getByRole('button', { name: 'Abbrechen' }).click();
      await expect(editDialog(page)).not.toBeVisible();
    }
    expect(posts).toHaveLength(0);
    expect(personal).toHaveLength(0);
  });
});

test('reminder section without any row says it is unavailable (P3-5)', async ({
  page,
}) => {
  await setup(page, [item('doc', 'Arzt', '2026-11-20')]);
  await page.route('**/v1/streams/s/personal-reminders', (route) =>
    route.fulfill({ status: 404, json: {} }),
  );
  await page.goto('/');
  await openOnlyStream(page);
  await openEditor(page, 'doc');
  await expandEditRow(page, 'Termin');
  const section = editDialog(page).getByTestId('edit-remind');
  await expect(section.getByTestId('remind-personal')).toHaveCount(0);
  await expect(section.getByTestId('remind-shared')).toHaveCount(0);
  await expect(section).toContainText(
    'Erinnerungen sind gerade nicht verfügbar.',
  );
});

test('no second personal save while one runs: Speichern, Escape, Back, backdrop (P3-7)', async ({
  page,
}) => {
  const { posts, personal } = await setup(page, [
    item('doc', 'Arzt', '2026-11-20'),
  ]);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    '**/v1/streams/s/entries/*/personal-reminder',
    async (route) => {
      personal.push(route.request().method());
      await held;
      const body = route.request().postDataJSON() as object;
      await route.fulfill({ json: { entryId: 'doc', ...body } });
    },
  );
  await page.goto('/');
  await openOnlyStream(page);
  await openEditor(page, 'doc');
  await choosePersonal(page);
  const save = editDialog(page).getByRole('button', {
    name: 'Speichern',
    exact: true,
  });
  await save.click();
  await expect.poll(() => personal).toEqual(['PUT']);
  // Every dismiss path while the personal-only save runs.
  await page.keyboard.press('Escape');
  await page.goBack();
  await page.mouse.click(4, 4);
  await editDialog(page)
    .locator('form')
    .evaluate((form: HTMLFormElement) => form.requestSubmit());
  await page.waitForTimeout(300);
  expect(personal).toEqual(['PUT']);
  await expect(editDialog(page)).toBeVisible();
  release();
  await expect(editDialog(page)).not.toBeVisible();
  expect(personal).toEqual(['PUT']);
  expect(posts).toHaveLength(0);
});

test('the edited entry deleted meanwhile: focus goes to the draft notice (P3-3)', async ({
  page,
}) => {
  const { state } = await setup(page, [item('a', 'Eins'), item('b', 'Brot')]);
  await page.route('**/v1/streams/s/mutations', (route) => {
    // Deleted on another device: the save is rejected as stale.
    state.entries = state.entries.filter((entry) => entry.entryId !== 'b');
    return route.fulfill({ status: 409, json: { error: 'stale' } });
  });
  await page.goto('/');
  await openOnlyStream(page);
  await openEditor(page, 'b');
  await editDialog(page).getByLabel('Text bearbeiten').fill('Waise');
  await editDialog(page)
    .getByRole('button', { name: 'Speichern', exact: true })
    .click();
  const notice = page.getByRole('region', {
    name: 'Entwurf für gelöschten Eintrag',
  });
  await expect(notice).toBeVisible();
  await expect(editDialog(page)).not.toBeVisible();
  await expect(notice).toBeFocused();
  expect(
    await page.evaluate(() => document.activeElement === document.body),
  ).toBe(false);
});

for (const kind of ['content', 'personal'] as const) {
  test(`Speichern keeps the focus in the dialog while the ${kind} save runs (N2)`, async ({
    page,
  }) => {
    const { posts, personal } = await setup(page, [
      item('doc', 'Arzt', '2026-11-20'),
    ]);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let sent = 0;
    const hold = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
      sent++;
      await held;
      await route.fallback();
    };
    if (kind === 'content') await page.route('**/v1/streams/s/mutations', hold);
    else await page.route('**/v1/streams/s/entries/*/personal-reminder', hold);
    await page.goto('/');
    await openOnlyStream(page);
    await openEditor(page, 'doc');
    if (kind === 'content')
      await editDialog(page).getByLabel('Text bearbeiten').fill('Arzt neu');
    else await choosePersonal(page);
    const save = editDialog(page).getByRole('button', {
      name: 'Speichern',
      exact: true,
    });
    await save.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => sent).toBe(1);
    await expect(save).toBeDisabled();
    const focus = () =>
      page.evaluate(() => {
        const active = document.activeElement;
        return {
          body: active === document.body,
          inDialog: !!active?.closest('dialog.edit-dialog'),
          id: active?.id ?? '',
        };
      });
    expect(await focus()).toEqual({
      body: false,
      inDialog: true,
      id: 'edit-title',
    });
    // Keyboard presses meanwhile change nothing and send nothing.
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    expect(sent).toBe(1);
    release();
    await expect(editDialog(page)).not.toBeVisible();
    expect(sent).toBe(1);
    expect(kind === 'content' ? posts : personal).toHaveLength(1);
  });
}

test('an unclear outcome is said once in the dialog, with its action (N3)', async ({
  page,
}) => {
  await setup(page, [item('doc', 'Arzt', '2026-11-20')]);
  await page.route('**/v1/streams/s/mutations', (route) =>
    route.abort('failed'),
  );
  await page.goto('/');
  await openOnlyStream(page);
  await openEditor(page, 'doc');
  await editDialog(page).getByLabel('Text bearbeiten').fill('Arzt neu');
  await editDialog(page)
    .getByRole('button', { name: 'Speichern', exact: true })
    .click();
  const alert = editDialog(page).getByTestId('edit-write-alert');
  await expect(alert).toContainText('Ausgang unklar');
  await expect(alert).toBeVisible();
  await expect(
    editDialog(page).getByRole('button', { name: 'Ergebnis aufklären' }),
  ).toBeVisible();
  const said = await editDialog(page).evaluate(
    (dialog) => (dialog.textContent ?? '').split('Ausgang unklar').length - 1,
  );
  expect(said).toBe(1);
});

test.describe('cold start without any user gesture (P2-2, AC 4)', () => {
  async function mockTwo(page: Page) {
    await page.route('**/v1/**', (route) => {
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
        return route.fulfill({
          json: {
            streams: [STREAM('home', 'Einkauf'), STREAM('garden', 'Garten')],
          },
        });
      const entries = /^\/v1\/streams\/(home|garden)\/entries$/u.exec(path);
      if (entries)
        return route.fulfill({
          json: {
            precondition: 'p1',
            revision: '1',
            orderRevision: '1',
            order: ['x'],
            entries: [item('x', 'Rasen mähen', undefined, entries[1])],
          },
        });
      return route.fulfill({ status: 404, json: {} });
    });
  }

  test('Back (a close request) before any tap shows the list', async ({
    page,
  }) => {
    // Records every history change with the activation state at that time.
    await page.addInitScript(() => {
      const log: string[] = [];
      (window as unknown as { __history: string[] }).__history = log;
      const active = () =>
        (navigator as Navigator & { userActivation: UserActivation })
          .userActivation.hasBeenActive;
      for (const method of ['pushState', 'replaceState'] as const) {
        const original = history[method].bind(history);
        history[method] = (state: unknown, title: string, url?: string) => {
          const kind = (state as { dreamStream?: string } | null)?.dreamStream;
          log.push(`${method} ${kind} activated=${active()}`);
          original(state, title, url);
        };
      }
    });
    await mockTwo(page);
    const loaded = page.waitForResponse('**/v1/streams/garden/entries');
    // `commit` and plain waits only: `page.evaluate` and locator checks
    // may run as a user gesture and would hide the bug (activation).
    await page.goto('/?open-stream=garden&open-entry=x', {
      waitUntil: 'commit',
    });
    await loaded;
    await page.waitForTimeout(1500);
    // Escape is a close request like Android Back and gives no activation.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    const after = await page.evaluate(() => ({
      watcher: typeof (window as { CloseWatcher?: unknown }).CloseWatcher,
      log: (window as unknown as { __history: string[] }).__history,
      state: (history.state as { dreamStream?: string } | null)?.dreamStream,
    }));
    expect(after.watcher).toBe('function');
    // The stream's entry was pushed without a gesture (Chrome's Back would
    // skip the list entry below it and leave the app) and nothing gave
    // the page an activation before the close request.
    expect(after.log).toContain('pushState stream activated=false');
    expect(after.log.some((line) => line.endsWith('activated=true'))).toBe(
      false,
    );
    expect(after.state).toBe('list');
    await expect(page.getByRole('list', { name: 'Streams' })).toBeVisible();
    await expect(page.locator('.stream-title')).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe('/');
  });
});
