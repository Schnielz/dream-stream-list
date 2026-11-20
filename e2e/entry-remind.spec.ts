import { expect, test, type Page } from '@playwright/test';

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
  await expect(row(page, 'doc')).toBeVisible();
  await expect(row(page, 'doc').getByTestId('reminder-bell')).toHaveCount(0);
  await openEditor(page, 'doc');
  const form = page.locator('form.inline-edit');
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
  await expect(form).toHaveCount(0);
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
      await openEditor(page, 'plain');
      const form = page.locator('form.inline-edit');
      const group = form.getByRole('group', { name: 'Erinnerung' });
      // A disabled fieldset disables every control in it.
      await expect(
        group.getByRole('combobox', { name: 'Erinnerung: Einheit' }),
      ).toBeDisabled();
      await expect(form.getByTestId('remind-needs-due')).toBeVisible();
      await expect(form.getByTestId('remind-shared')).toHaveCount(0);
      await form
        .getByRole('button', { name: 'Änderung verwerfen', exact: true })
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
