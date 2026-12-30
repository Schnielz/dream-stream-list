import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { longPress } from './followup-mock.js';

interface Row {
  entryId: string;
  streamId: string;
  type: 'heading' | 'item';
  createdAt: string;
  content: {
    text: string;
    checked?: boolean;
    price?: { amountMinor: number; currency: 'EUR' };
  };
}
const row = (entryId: string, type: Row['type'], text: string): Row => ({
  entryId,
  streamId: 's',
  type,
  createdAt: '2026-10-20T08:00:00Z',
  content: type === 'item' ? { text, checked: false } : { text },
});
const sample = (): Row[] => [
  row('lead', 'item', 'Ohne Abschnitt'),
  ...['a', 'b', 'c'].flatMap((section) => [
    row(
      section,
      'heading',
      section === 'b'
        ? 'Ein langer Abschnittstitel mit mehreren Worten für schmale Ansichten'
        : `Abschnitt ${section}`,
    ),
    ...Array.from({ length: 14 }, (_, i) => ({
      ...row(`${section}${i}`, 'item', `Aufgabe ${section} ${i}`),
      content: {
        text: `Aufgabe ${section} ${i}`,
        checked: i === 5,
        ...(i === 0
          ? { price: { amountMinor: 199, currency: 'EUR' as const } }
          : {}),
      },
    })),
  ]),
];
async function setup(page: Page, width = 390) {
  await page.setViewportSize({ width, height: 800 });
  let entries = sample();
  let revision = 1;
  let undoRows: Row[] = [];
  const mutations: string[] = [];
  await page.route('**/v1/streams/s/mutations', async (route) => {
    const body = route.request().postDataJSON() as {
      operationId: string;
      command: {
        kind: string;
        entryId?: string;
        entryIds?: string[];
        content?: Row['content'];
        order?: string[];
      };
    };
    const command = body.command;
    mutations.push(command.kind);
    const before = structuredClone(entries);
    if (command.kind === 'edit')
      entries = entries.map((entry) =>
        entry.entryId === command.entryId
          ? { ...entry, content: command.content! }
          : entry,
      );
    if (command.kind === 'delete' || command.kind === 'deleteMany')
      entries = entries.filter(
        (entry) =>
          entry.entryId !== command.entryId &&
          !command.entryIds?.includes(entry.entryId),
      );
    if (command.kind === 'undo') entries = undoRows;
    if (command.kind === 'reorder')
      entries = command.order!.map((id) =>
        entries.find((entry) => entry.entryId === id)!,
      );
    undoRows = before;
    revision++;
    await route.fulfill({
      json: {
        operationId: body.operationId,
        outcome: 'applied',
        precondition: `p${revision}`,
        undo:
          command.kind === 'delete' ||
          command.kind === 'deleteMany' ||
          command.kind === 'reorder'
            ? {
                deleteOperationId: body.operationId,
                expiresAt: new Date(Date.now() + 5000).toISOString(),
              }
            : null,
      },
    });
  });
  await page.route('**/v1/auth/session', (route) =>
    route.fulfill({
      json: {
        accountId: 'sticky-test',
        defaultStreamId: 's',
        authenticationGeneration: '1',
        sessionExpiresAt: '2030-01-01T00:00:00Z',
      },
    }),
  );
  await page.route('**/v1/streams', (route) =>
    route.fulfill({
      json: {
        streams: ['s', 'other'].map((streamId) => ({
          streamId,
          name: streamId === 's' ? 'Testabschnitte' : 'Anderer Stream',
          role: 'owner',
          revision: '0',
          orderRevision: '0',
        })),
      },
    }),
  );
  for (const pattern of ['**/v1/sharing', '**/scoped-entries*'])
    await page.route(pattern, (route) =>
      route.fulfill({
        status: 404,
        json: { error: { code: 'NOT_FOUND', message: 'Not found.' } },
      }),
    );
  await page.route('**/v1/streams/*/entries', (route) => {
    const shown = route.request().url().includes('/other/')
      ? [row('other-item', 'item', 'Anderer Inhalt')]
      : entries;
    return route.fulfill({
      json: {
        precondition: `p${revision}`,
        revision: String(revision),
        orderRevision: String(revision),
        order: shown.map((e) => e.entryId),
        entries: shown.map((e) => ({
          ...e,
          streamId: route.request().url().includes('/other/') ? 'other' : 's',
        })),
      },
    });
  });
  await page.route('**/v1/auth/logout', (route) =>
    route.fulfill({ json: { loggedOut: true } }),
  );
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Testabschnitte', exact: true })
    .click();
  await expect(page.locator('.composer-input textarea')).toBeEnabled();
  await expect(page.locator('li[data-entry-id="a0"]')).toHaveCount(1);
  return {
    mutations,
    disconnect: () =>
      page.route('**/v1/**', (route) => route.abort('internetdisconnected')),
    replace: async (next: Row[]) => {
      entries = next;
      revision++;
      const response = page.waitForResponse('**/v1/streams/s/entries');
      // #340: no reload button any more; `BackgroundSync` polls
      // `/v1/streams` on `focus` and `pollStreams` always sees this
      // mock's static stream-list revision ('0') mismatch the entries'
      // loaded revision (tracks `revision` above, starting at 1), so it
      // refreshes the open stream's entries.
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await response;
      await expect(page.locator('.composer-input')).not.toHaveAttribute(
        'aria-busy',
        'true',
      );
      await expect(page.locator('.composer-input textarea')).toBeEnabled();
    },
  };
}
async function align(page: Page, id: string, offset = 8) {
  await page.locator('.stream-scroll').evaluate(
    (scroll, args) => {
      const row = scroll.querySelector<HTMLElement>(
        `li[data-entry-id="${args.id}"]`,
      )!;
      scroll.scrollTop +=
        row.getBoundingClientRect().top -
        scroll.getBoundingClientRect().top -
        args.offset;
    },
    { id, offset },
  );
}
const sticky = (page: Page) => page.locator('.sticky-section-heading');

test('sticky section follows the topmost fully visible row in both directions', async ({
  page,
}) => {
  await setup(page);
  await align(page, 'a3');
  await expect(sticky(page)).toBeVisible();
  await expect(sticky(page)).toContainText('Abschnitt a');
  await expect(sticky(page)).toContainText('1,99 €');
  const top = await page
    .locator('.stream-scroll')
    .evaluate((el) => el.getBoundingClientRect().top);
  expect((await sticky(page).boundingBox())!.y).toBeCloseTo(top + 8, 0);
  await align(page, 'b', -10);
  await expect(sticky(page)).toContainText('Ein langer Abschnittstitel');
  await align(page, 'c3');
  await expect(sticky(page)).toContainText('Abschnitt c');
  await align(page, 'a3');
  await expect(sticky(page)).toContainText('Abschnitt a');
  await align(page, 'lead');
  await expect(sticky(page)).toHaveCount(0);
});

for (const width of [320, 390, 1200]) {
  for (const mode of ['light', 'dark'] as const) {
    test(`sticky heading geometry ${width} ${mode}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: mode, reducedMotion: 'reduce' });
      await setup(page, width);
      await align(page, 'b3');
      await expect(sticky(page)).toBeVisible();
      await expect(sticky(page)).toContainText('Ein langer Abschnittstitel');
      await expect(sticky(page)).toContainText('20.10.2026');
      const assertGeometry = async () => {
        await expect
          .poll(async () =>
            page.evaluate(() => {
              const overlay = document
                .querySelector('.sticky-section-heading')!
                .getBoundingClientRect();
              const scroll = document
                .querySelector('.stream-scroll')!
                .getBoundingClientRect();
              return (
                overlay.top >= scroll.top + 7 &&
                overlay.top <= scroll.top + 9 &&
                overlay.left >= scroll.left &&
                overlay.right <= scroll.right &&
                overlay.bottom <= scroll.bottom
              );
            }),
          )
          .toBe(true);
      };
      await assertGeometry();
      const shots = process.env['SHOTS_DIR'] ?? '.t/sticky-shots';
      mkdirSync(shots, { recursive: true });
      await page.screenshot({ path: `${shots}/sticky-${width}-${mode}.png` });
      await page.setViewportSize({ width, height: 520 });
      await align(page, 'b3');
      await assertGeometry();
      await page.getByRole('button', { name: 'Suche öffnen' }).click();
      await page
        .getByRole('searchbox', { name: 'Einträge und Überschriften suchen' })
        .fill('Aufgabe c 3');
      await expect(page.locator('li[data-entry-id="c3"] mark')).toBeVisible();
      await expect(sticky(page)).toContainText('Abschnitt c');
      await assertGeometry();
      await page.screenshot({
        path: `${shots}/sticky-${width}-${mode}-short-search.png`,
      });
      await page.getByRole('button', { name: 'Suche schließen' }).click();
      await align(page, 'a3');
      await page
        .getByRole('checkbox', { name: 'Abgehakte anzeigen' })
        .uncheck();
      await expect(page.locator('li[data-entry-id="a5"]')).toHaveCount(0);
      await expect(sticky(page)).toContainText('Abschnitt a');
      await longPress(page, 'a3');
      await assertGeometry();
      await expect(sticky(page)).toHaveAttribute('aria-hidden', 'true');
      expect(
        await sticky(page).evaluate((el) => getComputedStyle(el).pointerEvents),
      ).toBe('none');
      await expect(page.locator('.selection-bar')).toBeVisible();
      await page.getByRole('button', { name: 'Auswahl beenden' }).click();
    });
  }
}

test('sticky heading derives fresh content, section order and empty states after reload', async ({
  page,
}) => {
  const api = await setup(page);
  await align(page, 'a3');
  await expect(sticky(page)).toContainText('Abschnitt a');
  const renamed = sample().map((entry) =>
    entry.entryId === 'a'
      ? { ...entry, content: { text: 'Neu benannt' } }
      : entry,
  );
  await api.replace(renamed);
  await expect(sticky(page)).toContainText('Neu benannt');
  await api.replace(renamed.filter((entry) => entry.entryId !== 'a'));
  await expect(sticky(page)).toHaveCount(0);
  // The confirmed Undo read restores the same source, not a retained visual copy.
  await api.replace(renamed);
  await expect(sticky(page)).toContainText('Neu benannt');
  const moved = renamed.filter((entry) => entry.entryId !== 'a');
  moved.splice(
    moved.findIndex((entry) => entry.entryId === 'a6'),
    0,
    renamed.find((entry) => entry.entryId === 'a')!,
  );
  await api.replace(moved);
  await align(page, 'a3');
  await expect(sticky(page)).toHaveCount(0);
  const inserted = [...moved];
  inserted.splice(
    inserted.findIndex((entry) => entry.entryId === 'a0'),
    0,
    row('new', 'heading', 'Neu angelegt'),
  );
  await api.replace(inserted);
  await align(page, 'a3');
  await expect(sticky(page)).toContainText('Neu angelegt');
  await api.replace(sample().filter((entry) => entry.type === 'item'));
  await expect(sticky(page)).toHaveCount(0);
  await api.replace([]);
  await expect(
    page.getByText('Keine Einträge.', { exact: true }),
  ).toBeVisible();
  await expect(sticky(page)).toHaveCount(0);
});

test('sticky heading updates after actual edit, check, reorder, delete and Undo controls', async ({
  page,
}) => {
  const api = await setup(page, 1200);
  await align(page, 'a');
  const heading = page.locator('li[data-entry-id="a"]');
  await heading.locator('h3.entry-text').click();
  await page.getByLabel('Text bearbeiten').fill('Bearbeiteter Abschnitt');
  const save = page.getByRole('button', { name: 'Speichern', exact: true });
  await save.focus();
  await page.keyboard.press('Enter');
  await expect(heading.locator('h3.entry-text')).toHaveText(
    'Bearbeiteter Abschnitt',
  );
  await align(page, 'a0');
  await expect(sticky(page)).toContainText('Bearbeiteter Abschnitt');
  await page
    .getByRole('checkbox', { name: 'Aufgabe a 0', exact: true })
    .click();
  await expect(
    page.getByRole('checkbox', { name: 'Aufgabe a 0', exact: true }),
  ).toBeChecked();
  await expect(sticky(page)).not.toContainText('1,99 €');
  await align(page, 'a');
  const handle = heading.getByRole('button', {
    name: 'Bearbeiteter Abschnitt verschieben',
  });
  await expect(handle).toBeEnabled();
  await handle.focus();
  await expect(handle).toBeFocused();
  await handle.press('ArrowDown');
  await expect.poll(() => api.mutations).toContain('reorder');
  await expect(handle).toBeEnabled();
  await align(page, 'a0');
  await expect(sticky(page)).toHaveCount(0);
  await align(page, 'a3');
  await expect(sticky(page)).toContainText('Bearbeiteter Abschnitt');
  await align(page, 'a');
  await heading
    .getByRole('button', { name: 'Menü für Bearbeiteter Abschnitt' })
    .click();
  await heading.getByRole('button', { name: 'Löschen', exact: true }).click();
  await expect(heading).toHaveCount(0);
  await page.getByRole('button', { name: /^Rückgängig/ }).click();
  await expect(heading).toHaveCount(1);
  await align(page, 'a3');
  await expect(sticky(page)).toContainText('Bearbeiteter Abschnitt');
  expect(api.mutations).toEqual(['edit', 'edit', 'reorder', 'delete', 'undo']);
});

test('sticky heading works from the offline read cache without retained DOM', async ({
  page,
}) => {
  const api = await setup(page);
  await align(page, 'a3');
  await expect(sticky(page)).toContainText('Abschnitt a');
  await api.disconnect();
  await page.reload();
  await page
    .getByRole('button', { name: 'Testabschnitte', exact: true })
    .click();
  await expect(page.locator('li[data-entry-id="a3"]')).toHaveCount(1);
  await align(page, 'a3');
  await expect(sticky(page)).toContainText('Abschnitt a');
  await expect(sticky(page)).toContainText('1,99 €');
});

test('sticky heading preserves bottom follow and the anchor when content grows', async ({
  page,
}) => {
  const api = await setup(page);
  const extra = [
    row('n', 'heading', 'Neuer Abschnitt'),
    ...Array.from({ length: 18 }, (_, i) =>
      row(`n${i}`, 'item', `Neue Aufgabe ${i}`),
    ),
  ];
  await api.replace([...sample(), ...extra]);
  await expect(page.locator('li[data-entry-id="n17"]')).toBeInViewport();
  await expect(sticky(page)).toContainText('Neuer Abschnitt');
  await align(page, 'a3');
  await expect(sticky(page)).toContainText('Abschnitt a');
  const anchor = (await page.locator('li[data-entry-id="a3"]').boundingBox())!
    .y;
  await api.replace([
    ...sample(),
    ...extra,
    row('tail', 'item', 'Noch eine Aufgabe'),
  ]);
  await expect(page.locator('li[data-entry-id="tail"]')).toHaveCount(1);
  await expect(sticky(page)).toContainText('Abschnitt a');
  expect(
    (await page.locator('li[data-entry-id="a3"]').boundingBox())!.y,
  ).toBeCloseTo(anchor, 0);
});

test.describe('sticky heading touch passthrough', () => {
  test.use({ hasTouch: true, isMobile: true });
  test('real touch long press and subsequent tap still target the original rows', async ({
    page,
    context,
  }) => {
    await setup(page);
    await align(page, 'a3');
    await expect(sticky(page)).toContainText('Abschnitt a');
    const text = page.locator('li[data-entry-id="a7"] .entry-text');
    const box = (await text.boundingBox())!;
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: box.x + 20, y: box.y + box.height / 2 }],
    });
    await expect(page.locator('.selection-bar')).toBeVisible();
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await expect(page.locator('li[data-entry-id="a7"]')).toHaveClass(
      /selected/,
    );
    await align(page, 'a3');
    await expect(sticky(page)).toContainText('Abschnitt a');
    const overlay = (await sticky(page).boundingBox())!;
    const point = {
      x: overlay.x + overlay.width / 2,
      y: overlay.y + overlay.height / 2,
    };
    const target = await page.evaluate(
      ({ x, y }) =>
        document
          .elementFromPoint(x, y)
          ?.closest<HTMLElement>('li[data-entry-id]')?.dataset['entryId'],
      point,
    );
    expect(target).toBeDefined();
    await page.touchscreen.tap(point.x, point.y);
    await expect(page.locator(`li[data-entry-id="${target}"]`)).toHaveClass(
      /selected/,
    );
    await expect(page.locator('.selection-info strong')).toHaveText(
      '2 ausgewählt',
    );
  });
});

test('sticky heading clears on stream switch and logout without moving focus', async ({
  page,
}) => {
  await setup(page);
  await align(page, 'a3');
  await expect(sticky(page)).toContainText('Abschnitt a');
  await page.locator('.stream-scroll').focus();
  await align(page, 'c3');
  await expect(sticky(page)).toContainText('Abschnitt c');
  await expect(page.locator('.stream-scroll')).toBeFocused();
  await page.getByRole('button', { name: 'Zur Streamliste' }).click();
  await expect(sticky(page)).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Anderer Stream', exact: true })
    .click();
  await expect(page.getByText('Anderer Inhalt', { exact: true })).toBeVisible();
  await expect(sticky(page)).toHaveCount(0);
  // #420: on phones the account menu is in the overview.
  if ((page.viewportSize()?.width ?? 0) <= 600)
    await page.getByRole('button', { name: 'Zur Streamliste' }).click();
  await page.getByRole('button', { name: 'Konto öffnen' }).click();
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(
    page.getByRole('button', { name: 'Anmelden', exact: true }),
  ).toBeVisible();
  await expect(sticky(page)).toHaveCount(0);
});
