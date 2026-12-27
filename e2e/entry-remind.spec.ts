import { expect, test, type Page } from '@playwright/test';
import { expandEditRow } from './helpers/edit-dialog.js';
import { openOnlyStream } from './helpers/open-only-stream.js';

/**
 * #262 (ADR-33 §7): reminder rows in the inline editor and the bell on the
 * due chip, against mocked API answers (no service worker: the device
 * section stays hidden). Browser clock fixed in Europe/Berlin.
 */

const NOW = new Date('2026-11-17T09:00:00Z');
test.use({ timezoneId: 'Europe/Berlin', locale: 'de-DE' });

type Due = { date: string } | { at: string; zone: string };
interface Remind {
  before: { value: number; unit: 'minutes' | 'hours' | 'days' };
  zone: string;
}
interface MockEntry {
  entryId: string;
  streamId: 's';
  type: 'item';
  createdAt: string;
  content: { text: string; checked: boolean; due?: Due; remind?: Remind };
}
interface Posted {
  operationId: string;
  command: { kind: string; entryId?: string; content?: MockEntry['content'] };
}

const item = (
  entryId: string,
  text: string,
  extras: { due?: Due; remind?: Remind } = {},
): MockEntry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2026-10-20T08:00:00Z',
  content: { text, checked: false, ...extras },
});

async function setup(
  page: Page,
  width: number,
  role: 'owner' | 'editor',
  initial: MockEntry[],
) {
  await page.clock.setFixedTime(NOW);
  await page.setViewportSize({ width, height: 800 });
  let entries = initial;
  let version = 1;
  const posts: Posted[] = [];
  const personal: { method: string; body: unknown }[] = [];
  let mine: { entryId: string; before: unknown; zone: string }[] = [];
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
          {
            streamId: 's',
            name: 'Familie',
            createdAt: '2026-01-01T00:00:00Z',
            role,
            revision: '0',
            orderRevision: '0',
          },
        ],
      },
    }),
  );
  await page.route('**/v1/sharing', (route) =>
    route.fulfill({ json: { streams: [] } }),
  );
  // Classic path: the scoped read is unknown to this mocked server.
  await page.route('**/v1/streams/s/scoped-entries*', (route) =>
    route.fulfill({
      status: 404,
      json: { error: { code: 'NOT_FOUND', message: 'Not found.' } },
    }),
  );
  await page.route('**/v1/streams/s/entries', (route) =>
    route.fulfill({
      json: {
        precondition: `p${version}`,
        revision: String(version),
        orderRevision: String(version),
        order: entries.map((entry) => entry.entryId),
        entries,
      },
    }),
  );
  await page.route('**/v1/streams/s/personal-reminders', (route) =>
    route.fulfill({ json: { reminders: mine } }),
  );
  await page.route(
    '**/v1/streams/s/entries/*/personal-reminder',
    async (route) => {
      const request = route.request();
      const entryId = new URL(request.url()).pathname.split('/')[5]!;
      personal.push({
        method: request.method(),
        body: request.postDataJSON() as unknown,
      });
      if (request.method() === 'DELETE') {
        mine = mine.filter((m) => m.entryId !== entryId);
        return route.fulfill({ status: 204, body: '' });
      }
      const body = request.postDataJSON() as { before: unknown; zone: string };
      mine = [
        ...mine.filter((m) => m.entryId !== entryId),
        { entryId, ...body },
      ];
      await route.fulfill({ json: { entryId, ...body } });
    },
  );
  await page.route('**/v1/streams/s/mutations', async (route) => {
    const body = route.request().postDataJSON() as Posted;
    posts.push(body);
    const { command } = body;
    if (command.kind === 'edit' && command.content)
      entries = entries.map((entry) =>
        entry.entryId === command.entryId
          ? { ...entry, content: command.content! }
          : entry,
      );
    version++;
    await route.fulfill({
      json: {
        operationId: body.operationId,
        outcome: 'applied',
        precondition: `p${version}`,
        undo: null,
      },
    });
  });
  return { posts, personal };
}

const row = (page: Page, id: string) =>
  page.locator(`li[data-entry-id="${id}"]`);
async function openEditor(page: Page, id: string): Promise<void> {
  await row(page, id).hover();
  await row(page, id).locator('.menu-trigger').click();
  await page.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
  await expandEditRow(page, 'Termin');
}
async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() =>
    [document.documentElement, document.querySelector('main')!].map(
      (element) => element.scrollWidth - element.clientWidth,
    ),
  );
  expect(overflow).toEqual([0, 0]);
}

test('shared stream at 390px: both rows, edit first, then the personal reminder; bell afterwards', async ({
  page,
}) => {
  const { posts, personal } = await setup(page, 390, 'editor', [
    item('doc', 'Arzt', {
      due: { at: '2026-11-20T13:00:00Z', zone: 'Europe/Berlin' },
    }),
  ]);
  await page.goto('/');
  await openOnlyStream(page);
  await expect(row(page, 'doc')).toBeVisible();
  await expect(row(page, 'doc').getByTestId('reminder-bell')).toHaveCount(0);
  await openEditor(page, 'doc');
  const form = page.locator('dialog.edit-dialog');
  const reminders = form.getByRole('group', { name: 'Erinnerung' });
  await expect(reminders).toBeVisible();
  await reminders
    .getByRole('combobox', { name: 'Für alle Mitglieder: Einheit' })
    .selectOption('days');
  await expect(
    reminders.getByRole('textbox', { name: 'Für alle Mitglieder Anzahl' }),
  ).toHaveValue('1');
  await expect(form.getByTestId('remind-shared-preview')).toHaveText(
    'Erinnerung Do 19.11., 14:00 Uhr',
  );
  await reminders
    .getByRole('combobox', { name: 'Nur für mich: Einheit' })
    .selectOption('minutes');
  const mineValue = reminders.getByRole('textbox', {
    name: 'Nur für mich Anzahl',
  });
  await mineValue.fill('30');
  await expect(form.getByTestId('remind-personal-preview')).toHaveText(
    'Erinnerung Fr 20.11., 13:30 Uhr',
  );
  await noHorizontalScroll(page);
  await form.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(form).not.toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0]!.command.content).toEqual({
    text: 'Arzt',
    checked: false,
    due: { at: '2026-11-20T13:00:00Z', zone: 'Europe/Berlin' },
    remind: { before: { value: 1, unit: 'days' }, zone: 'Europe/Berlin' },
  });
  // The personal reminder follows the confirmed edit.
  await expect.poll(() => personal.length).toBe(1);
  expect(personal).toEqual([
    {
      method: 'PUT',
      body: { before: { value: 30, unit: 'minutes' }, zone: 'Europe/Berlin' },
    },
  ]);
  const badge = row(page, 'doc').getByTestId('due-badge');
  await expect(badge.getByTestId('reminder-bell')).toBeVisible();
  await expect(badge.locator('.sr-only').last()).toHaveText(
    ', Erinnerungen: für alle 1 Tag vorher, für dich 30 Minuten vorher',
  );
});

for (const role of ['owner', 'editor'] as const) {
  test(`#276 at 390px (${role}): unit changes default, typed values remain editable, cancel writes nothing`, async ({
    page,
  }) => {
    const { posts, personal } = await setup(page, 390, role, [
      item('doc', 'Arzt', { due: { date: '2026-11-20' } }),
    ]);
    await page.goto('/');
    await openOnlyStream(page);
    await openEditor(page, 'doc');
    const dialog = page.locator('dialog.edit-dialog');
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((element) => element.matches(':modal'))).toBe(
      true,
    );
    for (const kind of role === 'editor'
      ? ['shared', 'personal']
      : ['personal']) {
      const unit = dialog.locator(`#remind-${kind}-unit`);
      const value = dialog.locator(`#remind-${kind}-value`);
      for (const [choice, expected] of [
        ['minutes', '15'],
        ['hours', '1'],
        ['days', '1'],
      ] as const) {
        await unit.selectOption(choice);
        await expect(value).toHaveValue(expected);
        await value.fill('42');
        await expect(value).toHaveValue('42');
      }
      await unit.selectOption('none');
      await unit.selectOption('minutes');
      await expect(value).toHaveValue('15');
    }
    await noHorizontalScroll(page);
    expect(posts).toEqual([]);
    expect(personal).toEqual([]);
    await dialog
      .getByRole('button', { name: 'Abbrechen', exact: true })
      .click();
    await expect(dialog).not.toBeVisible();
    expect(posts).toEqual([]);
    expect(personal).toEqual([]);
  });
}

for (const timezoneId of ['Europe/Berlin', 'UTC']) {
  test.describe(`#276 time picker (${timezoneId})`, () => {
    test.use({ timezoneId });
    test('390px modal seeds only empty time; cancel preserves date, reminders and stored minutes', async ({
      page,
    }) => {
      const remind: Remind = {
        before: { value: 37, unit: 'minutes' },
        zone: 'Pacific/Honolulu',
      };
      const { posts, personal } = await setup(page, 390, 'editor', [
        item('day', 'Kalendertag', { due: { date: '2026-11-20' }, remind }),
        item('timed', 'Uhrzeit', {
          due: {
            at:
              timezoneId === 'UTC'
                ? '2026-11-20T14:35:00Z'
                : '2026-11-20T13:35:00Z',
            zone: 'Pacific/Honolulu',
          },
          remind,
        }),
      ]);
      await page.clock.setFixedTime(
        new Date(
          timezoneId === 'UTC'
            ? '2026-11-17T14:37:48Z'
            : '2026-11-17T13:37:48Z',
        ),
      );
      await page.addInitScript(() => {
        HTMLInputElement.prototype.showPicker = function () {
          this.dataset['openedValue'] = this.value;
        };
      });
      await page.goto('/');
      await openOnlyStream(page);
      const dialog = page.locator('dialog.edit-dialog');
      for (const [id, expected] of [
        ['day', '14:00'],
        ['timed', '14:35'],
      ] as const) {
        await openEditor(page, id);
        await expect(dialog).toBeVisible();
        const time = dialog.locator('#due-time-input');
        const picker = dialog.getByTestId('due-picker-time');
        await dialog
          .getByRole('button', { name: 'Uhrzeit wählen', exact: true })
          .click();
        await expect(picker).toHaveAttribute('data-opened-value', expected);
        await expect(picker).toHaveValue(expected);
        // A picker cancellation is not the modal dialog's bubbling cancel.
        await picker.dispatchEvent('cancel', { bubbles: false });
        await picker.dispatchEvent('blur');
        await expect(time).toHaveValue(id === 'day' ? '' : '14:35');
        await expect(dialog.locator('#remind-shared-value')).toHaveValue('37');
        expect(posts).toEqual([]);
        expect(personal).toEqual([]);
        // Closing the editor explicitly discards; opening alone never saves.
        await dialog
          .getByRole('button', { name: 'Abbrechen', exact: true })
          .click();
        await expect(dialog).not.toBeVisible();
        expect(posts).toEqual([]);
        expect(personal).toEqual([]);
      }
      await openEditor(page, 'day');
      const time = dialog.locator('#due-time-input');
      await time.fill('abc');
      const picker = dialog.getByTestId('due-picker-time');
      await picker.evaluate((element) =>
        element.removeAttribute('data-opened-value'),
      );
      await dialog
        .getByRole('button', { name: 'Uhrzeit wählen', exact: true })
        .click();
      await expect(time).toHaveValue('abc');
      await expect(time).toBeFocused();
      await expect(picker).not.toHaveAttribute('data-opened-value');
      expect(posts).toEqual([]);
      expect(personal).toEqual([]);
    });
  });
}

for (const width of [320, 1200]) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`private stream at ${width}px (${scheme}): one row, disabled without a due, past hint`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await setup(page, width, 'owner', [
        item('plain', 'Ohne Datum'),
        item('today', 'Müll', { due: { date: '2026-11-17' } }),
      ]);
      await page.goto('/');
      await openOnlyStream(page);
      await openEditor(page, 'plain');
      const form = page.locator('dialog.edit-dialog');
      const group = form.getByRole('group', { name: 'Erinnerung' });
      // A disabled fieldset disables every control in it.
      await expect(
        group.getByRole('combobox', { name: 'Erinnerung: Einheit' }),
      ).toBeDisabled();
      await expect(form.getByTestId('remind-needs-due')).toBeVisible();
      await expect(form.getByTestId('remind-shared')).toHaveCount(0);
      await form
        .getByRole('button', { name: 'Abbrechen', exact: true })
        .click();
      await openEditor(page, 'today');
      await expect(form.getByTestId('remind-shared')).toHaveCount(0);
      await form
        .getByRole('combobox', { name: 'Erinnerung: Einheit' })
        .selectOption('hours');
      // 09:00 today minus one hour is already over.
      await expect(form.getByTestId('remind-personal-preview')).toContainText(
        'liegt in der Vergangenheit',
      );
      await noHorizontalScroll(page);
      // Focus stays inside the editor (never on body).
      expect(
        await page.evaluate(() => document.activeElement?.tagName),
      ).not.toBe('BODY');
    });
  }
}
