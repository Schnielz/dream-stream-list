import { expect, test, type Locator, type Page } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

/**
 * #247: due date detected in the composer text (like the price; #250:
 * never in the editor), and only
 * the due chip visible next to the entry text (AC 4). UI against mocked API
 * answers, browser clock fixed in Europe/Berlin; with SHOTS_DIR set the
 * tests also save screenshots there (not committed).
 */

// Tuesday 17.11.2026, 10:00 in Berlin.
const NOW = new Date('2026-11-17T09:00:00Z');
test.use({ timezoneId: 'Europe/Berlin', locale: 'de-DE' });

type Due = { date: string } | { at: string; zone: string };
interface Price {
  amountMinor: number;
  currency: 'EUR';
}
interface MockEntry {
  entryId: string;
  streamId: 's';
  type: 'item' | 'heading';
  createdAt: string;
  content: { text: string; checked?: boolean; price?: Price; due?: Due };
}
interface Posted {
  operationId: string;
  precondition: string;
  command: {
    kind: string;
    type?: string;
    entryId?: string;
    content?: MockEntry['content'];
  };
}

const item = (
  entryId: string,
  text: string,
  extras: { price?: Price; due?: Due } = {},
): MockEntry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2026-10-20T08:00:00Z',
  content: { text, checked: false, ...extras },
});

const longText =
  'Ein langer Eintrag, der über mehrere Zeilen umbricht und trotzdem nie unter das Datum rechts unten laufen darf';

const dueSample = (): MockEntry[] => [
  item('today', 'Müll rausbringen', { due: { date: '2026-11-17' } }),
  item('tomorrow', 'Zahnarzt', {
    due: { at: '2026-11-18T13:00:00Z', zone: 'Europe/Berlin' },
  }),
  item('sunday', 'Kuchen backen', { due: { date: '2026-11-22' } }),
  item('long', longText, { due: { date: '2026-11-18' } }),
  item('priced', 'Milch', {
    due: { date: '2026-11-17' },
    price: { amountMinor: 199, currency: 'EUR' },
  }),
  item('plain', 'Ohne Datum'),
];

async function setup(page: Page, width: number, initial: MockEntry[]) {
  await page.clock.setFixedTime(NOW);
  await page.setViewportSize({ width, height: 800 });
  let entries = initial;
  let version = 1;
  const posts: Posted[] = [];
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
            name: 'Dein Stream',
            role: 'owner',
            revision: '0',
            orderRevision: '0',
          },
        ],
      },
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
  await page.route('**/v1/streams/s/mutations', async (route) => {
    const body = route.request().postDataJSON() as Posted;
    posts.push(body);
    const { command } = body;
    if (command.kind === 'create' && command.content)
      entries = [
        ...entries,
        { ...item(`n${posts.length}`, ''), content: command.content },
      ];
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
  return { posts };
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['SHOTS_DIR'];
  if (dir)
    await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

const row = (page: Page, id: string) =>
  page.locator(`li[data-entry-id="${id}"]`);

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width - 0.5 &&
  b.x < a.x + a.width - 0.5 &&
  a.y < b.y + b.height - 0.5 &&
  b.y < a.y + a.height - 0.5;

/** #420: nothing is reserved or painted after the entry text any more. */
const reservation = (text: Locator) =>
  text.evaluate((element) => {
    const style = getComputedStyle(element, '::after');
    return {
      content: style.content,
      visibility: style.visibility,
      display: style.display,
    };
  });

for (const width of [320, 390, 1200]) {
  test(`only the due chip shows the date – no visible copy next to or below it at ${width}px (#247 AC 4)`, async ({
    page,
  }) => {
    await setup(page, width, dueSample());
    await page.goto('/');
    await openOnlyStream(page);
    await expect(row(page, 'plain')).toBeVisible();
    await shot(page, `due-chip-${width}`);
    for (const [id, label] of [
      ['today', 'Heute'],
      ['tomorrow', 'Morgen 14:00'],
      ['sunday', 'So 22.11.'],
      ['long', 'Morgen'],
      ['priced', 'Heute'],
    ] as const) {
      const entry = row(page, id);
      const text = entry.locator('.entry-text');
      const badge = entry.getByTestId('due-badge');
      await expect(badge.locator('span[aria-hidden]')).toHaveText(label);
      // #420: the chip has its own line below the text, no invisible copy.
      expect((await reservation(text)).content).toBe('none');
      // Screen reader text unchanged.
      await expect(badge.locator('.sr-only')).toHaveText(/^Fällig /u);
      // No word of the entry text runs under the chip.
      const chip = (await badge.boundingBox())!;
      const words = await text.locator('span').evaluateAll((spans) =>
        spans.flatMap((span) =>
          [...span.getClientRects()].map((r) => ({
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
          })),
        ),
      );
      for (const word of words) expect(overlaps(word, chip)).toBe(false);
    }
    // #420: the chip sits below the text.
    const short = row(page, 'today');
    // Both boxes in one frame: the list may still be scrolling.
    const gap = await short.evaluate((element) => {
      const box = (selector: string) =>
        element.querySelector(selector)!.getBoundingClientRect();
      const padding = getComputedStyle(
        element.querySelector('.entry-text')!,
      ).paddingBottom;
      // The label itself; the tap target may reach into the text's padding.
      return (
        box('[data-testid="due-badge"] span[aria-hidden]').top -
        (box('.entry-text').bottom - parseFloat(padding))
      );
    });
    expect(gap).toBeGreaterThanOrEqual(-0.5);
    // Inside the bubble, with room below.
    const room = await short.evaluate(
      (element) =>
        element.querySelector('.bubble')!.getBoundingClientRect().bottom -
        element
          .querySelector('[data-testid="due-badge"]')!
          .getBoundingClientRect().bottom,
    );
    expect(room).toBeGreaterThanOrEqual(4);
    // Left aligned with the text, not beside it.
    const textLeft = await short.locator('.entry-text').boundingBox();
    const chipLeft = await short.getByTestId('due-badge').boundingBox();
    expect(Math.abs(chipLeft!.x - textLeft!.x)).toBeLessThan(1);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  });
}

test('typing "Zahnarzt morgen 14 Uhr" in the composer lifts the due out of the text (#247)', async ({
  page,
}) => {
  const { posts } = await setup(page, 390, [item('plain', 'Ohne Datum')]);
  await page.goto('/');
  await openOnlyStream(page);
  await expect(row(page, 'plain')).toBeVisible();
  const composer = page.getByRole('region', { name: 'Composer' });
  await composer.locator('textarea').fill('Zahnarzt morgen 14 Uhr');
  await composer.locator('.composer-add').click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  const create = posts.find((post) => post.command.kind === 'create');
  expect(create?.command.content).toEqual({
    text: 'Zahnarzt',
    checked: false,
    due: { at: '2026-11-18T13:00:00Z', zone: 'Europe/Berlin' },
  });
  const added = page
    .getByRole('list', { name: 'Bestätigte Einträge' })
    .getByRole('listitem')
    .filter({ hasText: 'Zahnarzt' });
  await expect(added.locator('.entry-text')).toHaveText('Zahnarzt');
  await expect(
    added.getByTestId('due-badge').locator('span[aria-hidden]'),
  ).toHaveText('Morgen 14:00');
  await shot(page, 'composer-detect-390');
});

// #292: a time without a date, typed key by key (now 10:00 in Berlin).
for (const [input, at, label] of [
  ['Termin 15 Uhr', '2026-11-17T14:00:00Z', 'Heute 15:00'],
  ['Termin 3:15 Uhr', '2026-11-18T02:15:00Z', 'Morgen 03:15'],
] as const)
  test(`typing "${input}" in the composer lifts the time out of the text (#292)`, async ({
    page,
  }) => {
    const { posts } = await setup(page, 390, [item('plain', 'Ohne Datum')]);
    await page.goto('/');
    await openOnlyStream(page);
    await expect(row(page, 'plain')).toBeVisible();
    const composer = page.getByRole('region', { name: 'Composer' });
    const textbox = composer.locator('textarea');
    await textbox.click();
    await textbox.pressSequentially(input);
    await expect(textbox).toHaveValue(input);
    await composer.locator('.composer-add').click();
    await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
    expect(
      posts.find((post) => post.command.kind === 'create')?.command.content,
    ).toEqual({
      text: 'Termin',
      checked: false,
      due: { at, zone: 'Europe/Berlin' },
    });
    const added = page
      .getByRole('list', { name: 'Bestätigte Einträge' })
      .getByRole('listitem')
      .filter({ hasText: 'Termin' });
    await expect(added.locator('.entry-text')).toHaveText('Termin');
    await expect(
      added.getByTestId('due-badge').locator('span[aria-hidden]'),
    ).toHaveText(label);
  });

test('price and due are both detected in one text (#247 AC 3)', async ({
  page,
}) => {
  const { posts } = await setup(page, 390, [item('plain', 'Ohne Datum')]);
  await page.goto('/');
  await openOnlyStream(page);
  await expect(row(page, 'plain')).toBeVisible();
  const composer = page.getByRole('region', { name: 'Composer' });
  await composer.locator('textarea').fill('Arzt morgen 14 Uhr 20 €');
  await composer.locator('.composer-add').click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  expect(
    posts.find((post) => post.command.kind === 'create')?.command.content,
  ).toEqual({
    text: 'Arzt',
    checked: false,
    price: { amountMinor: 2000, currency: 'EUR' },
    due: { at: '2026-11-18T13:00:00Z', zone: 'Europe/Berlin' },
  });
});

test('the editor saves „Kapitel morgen 14 Uhr 20 €“ as typed; chips stay as in the fields (#250)', async ({
  page,
}) => {
  const due: Due = { date: '2026-12-01' };
  const { posts } = await setup(page, 390, [
    item('k', 'Kapitel', { due, price: { amountMinor: 500, currency: 'EUR' } }),
  ]);
  await page.goto('/');
  await openOnlyStream(page);
  await expect(row(page, 'k')).toBeVisible();
  await row(page, 'k')
    .getByRole('button', { name: /^Menü für/ })
    .click();
  await page
    .getByRole('group', { name: 'Eintragsaktionen' })
    .getByRole('button', { name: 'Bearbeiten', exact: true })
    .click();
  await page
    .getByRole('textbox', { name: 'Text bearbeiten' })
    .fill('Kapitel morgen 14 Uhr 20 €');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]!.command.content).toEqual({
    text: 'Kapitel morgen 14 Uhr 20 €',
    checked: false,
    due,
    price: { amountMinor: 500, currency: 'EUR' },
  });
  await expect(row(page, 'k').locator('.entry-text')).toHaveText(
    'Kapitel morgen 14 Uhr 20 €',
  );
  await expect(
    row(page, 'k').getByTestId('due-badge').locator('span[aria-hidden]'),
  ).toContainText('1.12.');
  await expect(row(page, 'k').getByTestId('price-chip')).toContainText('5,00');
});

test('a waiting (queued) entry carries the detected due and shows only the chip', async ({
  page,
}) => {
  await setup(page, 390, [item('plain', 'Ohne Datum')]);
  await page.goto('/');
  await openOnlyStream(page);
  await expect(row(page, 'plain')).toBeVisible();
  // The request outcome stays unclear: the create moves into the queue.
  await page.route('**/v1/streams/s/mutations', (route) =>
    route.abort('internetdisconnected'),
  );
  const composer = page.getByRole('region', { name: 'Composer' });
  await composer.locator('textarea').fill('Müll rausbringen übermorgen');
  await composer.locator('.composer-add').click();
  const waiting = page
    .getByRole('list', { name: 'Wartende Einträge' })
    .locator('li');
  await expect(waiting.locator('.entry-text')).toHaveText('Müll rausbringen');
  await expect(
    waiting.getByTestId('due-badge').locator('span[aria-hidden]'),
  ).toHaveText('Do 19.11.');
  const after = await reservation(waiting.locator('.entry-text'));
  expect(after.content).toBe('none');
  await shot(page, 'due-waiting-390');
});

// #353: English entry text is understood in the composer whatever the UI
// language is; these run in an English browser locale.
test.describe('English entry text in the composer (#353)', () => {
  test.use({ locale: 'en-GB' });

  for (const [input, due] of [
    [
      'Dentist tomorrow 3pm',
      { at: '2026-11-18T14:00:00Z', zone: 'Europe/Berlin' },
    ],
    ['Dentist on Friday', { date: '2026-11-20' }],
    ['Dentist 20/11/2026', { date: '2026-11-20' }],
    [
      'Dentist at 3:30 pm',
      { at: '2026-11-17T14:30:00Z', zone: 'Europe/Berlin' },
    ],
  ] as const) {
    test(`typing "${input}" lifts the due out of the text`, async ({
      page,
    }) => {
      const { posts } = await setup(page, 390, [item('plain', 'Ohne Datum')]);
      await page.goto('/');
      await openOnlyStream(page);
      await expect(row(page, 'plain')).toBeVisible();
      const composer = page.getByRole('region', { name: 'Composer' });
      await composer.locator('textarea').fill(input);
      await composer.locator('.composer-add').click();
      await expect(page.getByTestId('write-status')).toContainText('Saved');
      expect(
        posts.find((post) => post.command.kind === 'create')?.command.content,
      ).toEqual({ text: 'Dentist', checked: false, due });
    });
  }

  test('typing "Milk €12.50" lifts the price out of the text', async ({
    page,
  }) => {
    const { posts } = await setup(page, 390, [item('plain', 'Ohne Datum')]);
    await page.goto('/');
    await openOnlyStream(page);
    await expect(row(page, 'plain')).toBeVisible();
    const composer = page.getByRole('region', { name: 'Composer' });
    await composer.locator('textarea').fill('Milk €12.50');
    await composer.locator('.composer-add').click();
    await expect(page.getByTestId('write-status')).toContainText('Saved');
    expect(
      posts.find((post) => post.command.kind === 'create')?.command.content,
    ).toEqual({
      text: 'Milk',
      checked: false,
      price: { amountMinor: 1250, currency: 'EUR' },
    });
  });
});
