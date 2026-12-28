import { expect, test, type Locator, type Page } from '@playwright/test';
import { longPress, shot } from './followup-mock.js';
import { openOnlyStream } from './helpers/open-only-stream.js';

/**
 * #240: sum of open amounts per heading (right of the date) and sum of the
 * selection under the count. UI against mocked API answers, synthetic texts;
 * with SHOTS_DIR set the tests also save screenshots there (not committed).
 */

interface Price {
  amountMinor: number;
  currency: 'EUR' | 'USD' | 'GBP' | 'CHF';
}
interface MockEntry {
  entryId: string;
  streamId: 's';
  type: 'item' | 'heading';
  createdAt: string;
  content: { text: string; checked?: boolean; price?: Price };
}
interface Posted {
  operationId: string;
  precondition: string;
  command: { kind: string; entryId?: string; content?: MockEntry['content'] };
}

const eur = (amountMinor: number): Price => ({ amountMinor, currency: 'EUR' });
const item = (
  entryId: string,
  text: string,
  options: { checked?: boolean; price?: Price } = {},
): MockEntry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2026-10-20T08:00:00Z',
  content: {
    text,
    checked: options.checked ?? false,
    ...(options.price ? { price: options.price } : {}),
  },
});
const heading = (entryId: string, text: string): MockEntry => ({
  entryId,
  streamId: 's',
  type: 'heading',
  createdAt: '2026-10-20T08:00:00Z',
  content: { text },
});

const sample = (title = 'Einkaufen'): MockEntry[] => [
  item('lead', 'Vor allen Überschriften', { price: eur(9900) }),
  heading('shop', title),
  item('milk', 'Milch', { price: eur(199) }),
  item('bread', 'Brot', { price: eur(349), checked: true }),
  item('plain', 'Ohne Preis'),
  heading('gone', 'Alles erledigt'),
  item('done', 'Erledigt', { price: eur(500), checked: true }),
  heading('empty', 'Leer'),
];

async function setup(page: Page, width: number, initial = sample()) {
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
  // Older-server answers: the app falls back to the classic read/write path.
  for (const pattern of ['**/v1/sharing', '**/v1/streams/s/scoped-entries*'])
    await page.route(pattern, (route) =>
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
  await page.goto('/');
  await openOnlyStream(page);
  await page.locator('li[data-entry-id="shop"]').waitFor();
  return { posts };
}

const box = async (locator: Locator) => (await locator.boundingBox())!;
const sum = (page: Page, id: string) =>
  page.locator(`li[data-entry-id="${id}"] .section-sum`);

test('shows the open sum per heading and hides it when nothing is open', async ({
  page,
}) => {
  await setup(page, 1200);
  await expect(sum(page, 'shop').locator('[aria-hidden="true"]')).toHaveText(
    '1,99 €',
  );
  await expect(sum(page, 'shop').locator('.sr-only')).toHaveText(
    'Summe offener Beträge 1,99 Euro',
  );
  await expect(page.locator('.section-sum')).toHaveCount(1);
  await expect(sum(page, 'gone')).toHaveCount(0);
  await expect(sum(page, 'empty')).toHaveCount(0);
  // Right of the date on the same row.
  const date = await box(page.locator('li[data-entry-id="shop"] time'));
  const total = await box(sum(page, 'shop'));
  expect(total.x).toBeGreaterThanOrEqual(date.x + date.width - 0.5);
  expect(
    Math.abs(total.y + total.height / 2 - (date.y + date.height / 2)),
  ).toBeLessThan(2);
});

test('ticking and un-ticking updates the sum, the filter does not change it', async ({
  page,
}) => {
  const { posts } = await setup(page, 1200);
  await page.getByRole('checkbox', { name: 'Milch' }).click();
  await expect(sum(page, 'shop')).toHaveCount(0);
  expect(posts.at(-1)?.command.kind).toBe('edit');
  await page.getByRole('checkbox', { name: 'Brot' }).click();
  await expect(sum(page, 'shop').locator('[aria-hidden="true"]')).toHaveText(
    '3,49 €',
  );
  await page.getByRole('checkbox', { name: 'Abgehakte anzeigen' }).uncheck();
  await expect(page.locator('li[data-entry-id="milk"]')).toHaveCount(0);
  await expect(sum(page, 'shop').locator('[aria-hidden="true"]')).toHaveText(
    '3,49 €',
  );
  await page.getByRole('checkbox', { name: 'Brot' }).click();
  await expect(sum(page, 'shop')).toHaveCount(0);
});

test('selection mode shows the sum under the count in a status region', async ({
  page,
}) => {
  await setup(page, 1200);
  await longPress(page, 'plain');
  const status = page.locator('.selection-bar [role="status"]');
  await expect(status).toHaveCount(1);
  await expect(status).toHaveText('');
  await page.locator('li[data-entry-id="bread"] .select-toggle').click();
  await expect(status.locator('[aria-hidden="true"]')).toHaveText('Σ 3,49 €');
  await expect(status.locator('.sr-only')).toHaveText(
    'Summe der Auswahl 3,49 Euro',
  );
  await expect(page.locator('.selection-bar strong')).toHaveText(
    '2 ausgewählt',
  );
  // Selected headings add nothing.
  await page.locator('li[data-entry-id="shop"] .select-toggle').click();
  await expect(page.locator('.selection-bar strong')).toHaveText(
    '3 ausgewählt',
  );
  await expect(status.locator('[aria-hidden="true"]')).toHaveText('Σ 3,49 €');
});

for (const width of [320, 390, 1200]) {
  test.describe(`geometry at ${width}px`, () => {
    test.use({ hasTouch: width < 1000, isMobile: width < 1000 });

    for (const [kind, title] of [
      ['short', 'Einkaufen'],
      ['long', 'Eine sehr lange Überschrift '.repeat(6)],
    ] as const) {
      test(`${kind} heading keeps title, date, sum and actions apart`, async ({
        page,
      }) => {
        const entries = sample(title);
        entries.splice(
          3,
          0,
          item('usd', 'Dollar', {
            price: { amountMinor: 99_999_999, currency: 'USD' },
          }),
          item('usd2', 'Dollar', {
            price: { amountMinor: 99_999_999, currency: 'USD' },
          }),
          item('chf', 'Franken', {
            price: { amountMinor: 250, currency: 'CHF' },
          }),
        );
        await setup(page, width, entries);
        const line = page.locator('li[data-entry-id="shop"] .entry-line');
        // #257: this test measures the interactive source chip, not its inert
        // floating companion. Keep the source below the sticky threshold.
        const showNaturalHeading = async () => {
          await page.locator('.stream-scroll').evaluate((scroll) => {
            const heading = scroll.querySelector('li[data-entry-id="shop"]')!;
            scroll.scrollTop +=
              heading.getBoundingClientRect().top -
              scroll.getBoundingClientRect().top -
              16;
          });
          await expect(line.locator('.heading-content')).toHaveCSS(
            'opacity',
            '1',
          );
        };
        await showNaturalHeading();
        const measure = (visibleOnly: boolean) =>
          line.evaluate((element, onlyVisible) => {
            const rect = (selector: string) => {
              const target = element.querySelector(selector);
              if (!target) return null;
              // A hidden ⋮/handle (opacity 0, no taps) reserves no space.
              if (onlyVisible && getComputedStyle(target).opacity === '0')
                return null;
              const { x, y, width, height } = target.getBoundingClientRect();
              return {
                x,
                y,
                right: x + width,
                bottom: y + height,
                width,
                height,
              };
            };
            return {
              chip: rect('.heading-content'),
              title: rect('h3'),
              date: rect('time'),
              sum: rect('.section-sum'),
              tools: rect('.row-tools > .menu-trigger'),
              handle: rect('.row-tools > .drag-handle'),
              toggle: rect('.select-toggle'),
            };
          }, visibleOnly);
        const parts = await measure(true);
        const { chip, title: h3, date, sum: total } = parts;
        expect(total).not.toBeNull();
        const overlap = (
          a: NonNullable<typeof total>,
          b: NonNullable<typeof total>,
        ) =>
          a.x < b.right - 0.5 &&
          b.x < a.right - 0.5 &&
          a.y < b.bottom - 0.5 &&
          b.y < a.bottom - 0.5;
        expect(overlap(total!, date!)).toBe(false);
        expect(overlap(total!, h3!)).toBe(false);
        expect(overlap(date!, h3!)).toBe(false);
        // The sum stays inside the chip and is never cut off.
        expect(total!.x).toBeGreaterThanOrEqual(chip!.x - 0.5);
        expect(total!.right).toBeLessThanOrEqual(chip!.right + 0.5);
        expect(total!.bottom).toBeLessThanOrEqual(chip!.bottom + 0.5);
        // Right of the date on its row, or on the row below (narrow wrap).
        expect(
          total!.x >= date!.right - 0.5 || total!.y >= date!.bottom - 1,
        ).toBe(true);
        for (const tool of [parts.tools, parts.handle]) {
          if (tool) expect(overlap(total!, tool)).toBe(false);
        }
        await shot(page, `section-sum-${kind}-${width}`);
        // Selection mode: toggle left and handle right are visible then.
        await longPress(page, 'plain');
        await showNaturalHeading();
        const selecting = await measure(true);
        expect(selecting.sum).not.toBeNull();
        for (const tool of [selecting.toggle, selecting.handle]) {
          expect(tool).not.toBeNull();
          expect(overlap(selecting.sum!, tool!)).toBe(false);
          expect(overlap(selecting.title!, tool!)).toBe(false);
        }
        await shot(page, `section-sum-${kind}-${width}-selecting`);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
      });
    }

    test('selection bar keeps one usable action row with the sum under the count', async ({
      page,
    }) => {
      const entries = sample();
      entries.splice(
        3,
        0,
        item('usd', 'Dollar', {
          price: { amountMinor: 99_999_999, currency: 'USD' },
        }),
        item('usd2', 'Dollar', {
          price: { amountMinor: 99_999_999, currency: 'USD' },
        }),
      );
      await setup(page, width, entries);
      await longPress(page, 'milk');
      await page.locator('li[data-entry-id="usd"] .select-toggle').click();
      const bar = page.locator('.selection-bar');
      const count = await box(bar.locator('strong'));
      const total = await box(bar.locator('[role="status"]'));
      expect(total.y).toBeGreaterThanOrEqual(count.y + count.height - 1);
      const names = [
        'Auswahl bearbeiten',
        'Details zur Auswahl anzeigen',
        'Auswahl verschieben',
        'Auswahl löschen',
        'Auswahl beenden',
      ];
      const buttons = await Promise.all(
        names.map((name) =>
          box(bar.getByRole('button', { name, exact: true })),
        ),
      );
      // #273: phones (≤ 600 px) put count and sum above the action row.
      const phone = width <= 600;
      if (phone)
        expect(total.y + total.height).toBeLessThanOrEqual(buttons[0]!.y);
      let left = phone
        ? 0
        : Math.max(count.x + count.width, total.x + total.width);
      for (const button of buttons) {
        expect(button.x).toBeGreaterThanOrEqual(left - 0.5);
        expect(Math.abs(button.y - buttons[0]!.y)).toBeLessThan(2);
        expect(button.height).toBeGreaterThanOrEqual(44);
        expect(button.width).toBeGreaterThanOrEqual(44);
        left = button.x + button.width;
      }
      expect(left).toBeLessThanOrEqual(width);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await shot(page, `selection-sum-${width}`);
    });
  });
}
