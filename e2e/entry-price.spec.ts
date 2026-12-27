import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  ACCENT_COLORS,
  BUBBLE_TONES,
  PRICE_CHIP_TONES,
  contrastRatio,
  oklchToHex,
  oklchToLinearSrgb,
  relativeLuminance,
} from '../apps/web/src/app/accent.js';
import { expandEditRow } from './helpers/edit-dialog.js';
import { openOnlyStream } from './helpers/open-only-stream.js';

/**
 * #202: price chip in the bubble (geometry, accessibility, done state,
 * contrast), the editor's price field, auto-detection at add time (composer
 * only, #250: never in the editor) and the
 * details dialog. UI against mocked API answers; with SHOTS_DIR set the
 * tests also save screenshots there (not committed).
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
  command: {
    kind: string;
    entryId?: string;
    content?: { text: string; checked?: boolean; price?: Price };
  };
}

const recipe = 'https://www.chefkoch.de/rezepte/123/Ofengemuese.html';
const longText =
  'Ein langer Eintrag, der über mehrere Zeilen umbricht und trotzdem nie unter das Abhakfeld oder den Preis rechts unten laufen darf, auch nicht ganz knapp vor dem Rand';
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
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

const sample = (): MockEntry[] => [
  heading('shop', 'Einkaufen'),
  item('milk', 'Milch', { price: eur(199) }),
  item('bread', 'Brot', { price: eur(349), checked: true }),
  item('long', longText, { price: { amountMinor: 129_900, currency: 'USD' } }),
  item('recipe', `Rezept ausprobieren ${recipe}`, {
    price: { amountMinor: 950, currency: 'CHF' },
  }),
  item('plain', 'Ohne Preis'),
  item('big', 'Wirklich teuer', { price: eur(99_999_999) }),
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
    if (body.precondition !== `p${version}`)
      return route.fulfill({
        status: 409,
        json: { error: { code: 'CONFLICT', message: 'stale' } },
      });
    const { command } = body;
    if (command.kind === 'create' && command.content)
      entries = [
        ...entries,
        {
          ...item(`n${posts.length}`, command.content.text),
          content: command.content,
        },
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
  await page.route('**/v1/link-preview', async (route) => {
    const { url } = route.request().postDataJSON() as { url: string };
    await route.fulfill({
      json: {
        url,
        title: 'Ofengemüse mit Feta – einfach und schnell',
        description: 'Bunt, schnell und ohne viel Abwasch.',
        siteName: 'Chefkoch',
        image: { id: 'a'.repeat(32), kind: 'photo', width: 960, height: 540 },
      },
    });
  });
  await page.route('**/v1/link-preview/images/*', (route) =>
    route.fulfill({ contentType: 'image/png', body: png }),
  );
  return {
    posts,
    replaceEntries: (next: MockEntry[]) => {
      entries = next;
      version++;
    },
  };
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['SHOTS_DIR'];
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` });
}

const NBSP = '\u00a0';
const row = (page: Page, id: string) =>
  page.locator(`li[data-entry-id="${id}"]`);
const box = async (locator: Locator) => (await locator.boundingBox())!;
const overlaps = (
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) =>
  a.x < b.x + b.width - 0.5 &&
  b.x < a.x + a.width - 0.5 &&
  a.y < b.y + b.height - 0.5 &&
  b.y < a.y + a.height - 0.5;

type Box = { x: number; y: number; width: number; height: number };
/** One box per word (and per line of a wrapped word) of the entry text. */
const wordBoxes = (text: Locator): Promise<Box[]> =>
  text.evaluate((element) => {
    const boxes: Box[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.textContent ?? '';
      // Short URLs end in „…“: only the visible part of a clipped word counts.
      let clip: DOMRect | null = null;
      for (let p = node.parentElement; p && p !== element; p = p.parentElement)
        if (getComputedStyle(p).overflowX !== 'visible') {
          clip = p.getBoundingClientRect();
          break;
        }
      for (const match of value.matchAll(/\S+/gu)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        for (const rect of range.getClientRects()) {
          const left = Math.max(rect.left, clip?.left ?? -Infinity);
          const right = Math.min(rect.right, clip?.right ?? Infinity);
          if (right - left > 0)
            boxes.push({
              x: left,
              y: rect.y,
              width: right - left,
              height: rect.height,
            });
        }
      }
    }
    return boxes;
  });

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() =>
    [
      document.documentElement,
      document.body,
      document.querySelector('main')!,
      document.querySelector('.stream-scroll')!,
    ].map((element) => element.scrollWidth - element.clientWidth),
  );
  expect(overflow).toEqual([0, 0, 0, 0]);
}

/** Open the inline editor of an entry via its row menu (mouse) or selection. */
async function openEditor(page: Page, id: string): Promise<void> {
  await row(page, id).hover();
  await row(page, id).locator('.menu-trigger').click();
  await page.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
}

// #340: this used to also test a "reload" path (the removed
// „Aktuellen Stand laden“ button forced an unconditional reload even with
// the edit dialog open). `refreshInBackground()` (background poll) is
// gated by `refreshBlocked()` and only defers while a dialog is open, so
// that forced-conflict path is no longer reachable by any user action;
// only an explicit concurrent write via „Speichern“ still applies.
test('explicit price clear survives concurrent removal and conflict/review', async ({
  page,
}) => {
  const text = 'Milch 2,00 € Rabatt';
  const { posts, replaceEntries } = await setup(page, 390, [
    item('milk', text, { price: eur(299) }),
  ]);
  await page.goto('/');
  await openOnlyStream(page);
  await openEditor(page, 'milk');
  await expandEditRow(page, 'Preis');
  await page.getByLabel('Preis', { exact: true }).fill('');
  replaceEntries([item('milk', text)]);
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  const review = page.getByRole('button', {
    name: 'Aktuellen Stand geprüft',
    exact: false,
  });
  await expect(review).toBeVisible();
  await expect(
    page.getByText('Einträge werden geladen …', { exact: true }),
  ).toHaveCount(0);
  await expect(page.getByLabel('Preis', { exact: true })).toHaveValue('');
  // #271: the review notice and the draft are inside the edit dialog.
  const editDialog = page.locator('dialog.edit-dialog');
  await expect(editDialog.locator('textarea')).toHaveValue(text);
  await expect(
    editDialog.getByRole('button', { name: /Aktuellen Stand geprüft/ }),
  ).toBeVisible();
  await review.click();
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(editDialog).not.toBeVisible();
  expect(posts).toHaveLength(2);
  expect(posts.at(-1)?.command.content).toEqual({ text, checked: false });
  await expect(row(page, 'milk').getByTestId('price-chip')).toHaveCount(0);
  await expect(row(page, 'milk').locator('.entry-text')).toHaveText(text);
});

for (const width of [320, 390, 1200]) {
  test(`price chip sits right-aligned in the bubble without overlaps at ${width}px`, async ({
    page,
  }) => {
    await setup(page, width);
    await page.goto('/');
    await openOnlyStream(page);
    await expect(row(page, 'milk')).toBeVisible();
    // AC 10: de-DE format, tabular digits, read as part of the entry.
    const milkChip = row(page, 'milk').getByTestId('price-chip');
    await expect(milkChip).toContainText(`1,99${NBSP}€`);
    await expect(milkChip).toHaveCSS('font-variant-numeric', 'tabular-nums');
    await expect(milkChip.locator('.sr-only')).toHaveText('Preis 1,99 Euro');
    await expect(
      row(page, 'long').getByTestId('price-chip').locator('.sr-only'),
    ).toHaveText(/^Preis 1\.299,00 US-Dollar$/);
    await expect(row(page, 'big').getByTestId('price-chip')).toContainText(
      `999.999,99${NBSP}€`,
    );
    await expect(row(page, 'plain').getByTestId('price-chip')).toHaveCount(0);
    await expect(row(page, 'shop').getByTestId('price-chip')).toHaveCount(0);
    // #271 AC 6 deliberately replaces #202's „display only“: the chip is a
    // button that opens the edit dialog at the price; its name says so.
    expect(await milkChip.evaluate((el) => el.tagName)).toBe('BUTTON');
    await expect(milkChip).toHaveAccessibleName(
      'Preis 1,99 Euro – Preis bearbeiten',
    );

    // Geometry for every priced entry, also with hover tools and in
    // selection mode: right-aligned, inside the bubble, no overlap with the
    // check column, ⋮/handle, link preview, or the text.
    const geometry = async () => {
      for (const id of ['milk', 'bread', 'long', 'recipe', 'big']) {
        const li = row(page, id);
        await li.scrollIntoViewIfNeeded();
        const bubble = await box(li.locator('.bubble'));
        const chip = await box(li.getByTestId('price-chip'));
        const content = await box(li.locator('.entry-content'));
        expect(chip.x).toBeGreaterThanOrEqual(bubble.x);
        expect(chip.x + chip.width).toBeLessThanOrEqual(
          bubble.x + bubble.width + 0.5,
        );
        expect(chip.y + chip.height).toBeLessThanOrEqual(
          bubble.y + bubble.height + 0.5,
        );
        // Right-aligned at the end of the content column.
        expect(chip.x + chip.width).toBeCloseTo(content.x + content.width, 0);
        // #211: the chip shares the last text line; no word under/over it.
        for (const word of await wordBoxes(li.locator('.entry-text')))
          expect(overlaps(chip, word), `${id}: chip over a word`).toBe(false);
        for (const selector of [
          '.check-target',
          '.select-toggle',
          '.row-tools > button',
          '.entry-preview',
          '.entry-links',
        ]) {
          for (const control of await li.locator(selector).all()) {
            if (!(await control.isVisible())) continue;
            if (
              (await control.evaluate((e) => getComputedStyle(e).opacity)) ===
              '0'
            )
              continue;
            expect(
              overlaps(chip, await box(control)),
              `${id}: chip overlaps ${selector}`,
            ).toBe(false);
          }
        }
      }
      await expectNoHorizontalOverflow(page);
    };
    await geometry();
    if (width >= 1200) {
      await row(page, 'long').hover();
      await expect(row(page, 'long').locator('.menu-trigger')).toBeVisible();
      await geometry();
      await shot(page, `chip-hover-${width}`);
    }
    await row(page, 'milk').hover();
    await shot(page, `chip-list-${width}`);
    // Selection mode swaps the check for the select toggle and shows the handle.
    const longRow = row(page, 'long');
    await longRow.scrollIntoViewIfNeeded();
    await longRow.locator('.entry-text').hover();
    await longRow.locator('.menu-trigger').click();
    await longRow
      .getByRole('button', { name: 'Auswählen', exact: true })
      .click();
    await expect(row(page, 'long').locator('.select-toggle')).toBeVisible();
    await geometry();
    await shot(page, `chip-selecting-${width}`);
  });
}

/** #211: chip on the text line, never under/over text or controls. */
async function expectChipBesideText(
  li: Locator,
  label: string,
  options: { ownLine?: boolean } = {},
) {
  const chip = await box(li.getByTestId('price-chip'));
  const bubble = await box(li.locator('.bubble'));
  const content = await box(li.locator('.entry-content'));
  const words = await wordBoxes(li.locator('.entry-text'));
  expect(words.length, label).toBeGreaterThan(0);
  expect(chip.x, label).toBeGreaterThanOrEqual(bubble.x);
  expect(chip.y + chip.height, label).toBeLessThanOrEqual(
    bubble.y + bubble.height + 0.5,
  );
  // Right-aligned at the end of the content column.
  expect(chip.x + chip.width, label).toBeCloseTo(content.x + content.width, 0);
  for (const word of words) {
    expect(overlaps(chip, word), `${label}: chip over a word`).toBe(false);
    // Text wraps before the chip, never runs beneath it.
    expect(word.y, `${label}: word below the chip`).toBeLessThan(
      chip.y + chip.height,
    );
  }
  // Vertically on the last text line (centre inside that line's box), or –
  // only when that line is full – on one extra line right below it.
  const last = words.reduce((a, b) => (b.y > a.y ? b : a));
  const centre = chip.y + chip.height / 2;
  const lineHeight = 16 * 1.42;
  const shift =
    centre > last.y + last.height && options.ownLine ? lineHeight : 0;
  expect(centre, label).toBeGreaterThan(last.y + shift);
  expect(centre, label).toBeLessThan(last.y + last.height + shift);
  for (const selector of [
    '.check-target',
    '.select-toggle',
    '.discard-waiting',
    '.row-tools > button',
    '.entry-preview',
    '.entry-links',
    '.pending-tag',
  ]) {
    for (const control of await li.locator(selector).all()) {
      if (!(await control.isVisible())) continue;
      if ((await control.evaluate((e) => getComputedStyle(e).opacity)) === '0')
        continue;
      expect(
        overlaps(chip, await box(control)),
        `${label}: chip overlaps ${selector}`,
      ).toBe(false);
    }
  }
  return { chip, bubble, line: last };
}

function chipLineTest(width: number, touch: boolean): void {
  test(`price chip shares the text line: no extra height and no overlaps at ${width}px${touch ? ' (touch)' : ''}`, async ({
    page,
  }) => {
    await setup(page, width, [
      item('plain', 'Kaffee'),
      item('priced', 'Kaffee', { price: eur(500) }),
      item('plainDone', 'Brot', { checked: true }),
      item('pricedDone', 'Brot', { checked: true, price: eur(349) }),
      item('long', longText, {
        price: { amountMinor: 129_900, currency: 'USD' },
      }),
      item('recipe', `Rezept ausprobieren ${recipe}`, {
        price: { amountMinor: 950, currency: 'CHF' },
      }),
      item('big', 'Wirklich teuer', { price: eur(99_999_999) }),
    ]);
    await page.goto('/');
    await openOnlyStream(page);
    await expect(row(page, 'priced').getByTestId('price-chip')).toBeVisible();
    await expect(row(page, 'recipe').locator('.entry-preview')).toBeVisible();
    // A single-line entry with a price is exactly as tall as one without.
    for (const [withPrice, without] of [
      ['priced', 'plain'],
      ['pricedDone', 'plainDone'],
    ] as const) {
      const a = await box(row(page, withPrice).locator('.bubble'));
      const b = await box(row(page, without).locator('.bubble'));
      expect(Math.abs(a.height - b.height), `${withPrice} height`).toBeLessThan(
        0.5,
      );
    }
    // Done entries keep the muted chip.
    await expect(row(page, 'pricedDone').getByTestId('price-chip')).toHaveCSS(
      'font-weight',
      '500',
    );
    for (const id of ['priced', 'pricedDone', 'long', 'recipe', 'big']) {
      const li = row(page, id);
      await li.scrollIntoViewIfNeeded();
      // Hover devices: ⋮ and handle become visible in the bottom row.
      if (!touch && width >= 1200) {
        await li.locator('.entry-text').hover();
        await expect(li.locator('.menu-trigger')).toBeVisible();
      }
      // Single-line entries keep the chip on their line (heights above);
      // when a last line is full (short URL, big amount at 320 px), the
      // chip may take one extra line, still beside no words.
      await expectChipBesideText(li, `${id}@${width}`, {
        ownLine: !id.startsWith('priced'),
      });
    }
    await expectNoHorizontalOverflow(page);
    await page.mouse.move(0, 0);
    await page.locator('.stream-scroll').evaluate((e) => (e.scrollTop = 0));
    await shot(page, `chip-line-${width}${touch ? '-touch' : ''}`);
    await row(page, 'recipe').evaluate((e) => e.scrollIntoView());
    await shot(page, `chip-line-preview-${width}${touch ? '-touch' : ''}`);
  });
}
for (const width of [320, 390, 1200]) chipLineTest(width, false);
test.describe('chip line on touch devices (emulated)', () => {
  test.use({ hasTouch: true, isMobile: true });
  for (const width of [320, 390]) chipLineTest(width, true);
});

test('a waiting entry places the chip exactly like a saved one (#211)', async ({
  page,
}) => {
  await setup(page, 390, [item('priced', 'Kaffee', { price: eur(500) })]);
  await page.goto('/');
  await openOnlyStream(page);
  await expect(row(page, 'priced').getByTestId('price-chip')).toBeVisible();
  // The request outcome stays unclear: the create moves into the queue.
  await page.route('**/v1/streams/s/mutations', (route) =>
    route.abort('internetdisconnected'),
  );
  const composer = page.getByRole('textbox', { name: 'Neuer Eintrag' });
  await composer.fill('Kaffee 5 €');
  await page.getByRole('button', { name: 'Eintrag hinzufügen' }).click();
  const waiting = page
    .getByRole('list', { name: 'Wartende Einträge' })
    .locator('li');
  await expect(waiting.getByTestId('price-chip')).toContainText(`5,00${NBSP}€`);
  await expect(waiting.locator('.entry-text')).toHaveText('Kaffee');
  const saved = await expectChipBesideText(row(page, 'priced'), 'saved');
  const queued = await expectChipBesideText(waiting, 'waiting');
  // Same place on the text line and same size. (The saved text is a 44 px
  // button that centres one line, the waiting text a plain block: < 1 px.)
  const offset = (r: typeof saved) =>
    r.chip.y + r.chip.height / 2 - (r.line.y + r.line.height / 2);
  expect(Math.abs(offset(queued) - offset(saved))).toBeLessThan(1);
  expect(queued.chip.height).toBeCloseTo(saved.chip.height, 1);
  expect(queued.chip.width).toBeCloseTo(saved.chip.width, 1);
  await shot(page, 'chip-waiting-390');
});

test('done entries show the chip muted and stay readable in every accent colour', async ({
  page,
}) => {
  await setup(page, 390);
  await page.goto('/');
  await openOnlyStream(page);
  const bread = row(page, 'bread');
  const chip = bread.getByTestId('price-chip');
  await expect(chip).toBeVisible();
  const open = row(page, 'milk').getByTestId('price-chip');
  // Muted: lighter weight, outline instead of fill.
  await expect(chip).toHaveCSS('font-weight', '500');
  await expect(open).toHaveCSS('font-weight', '600');
  // Computed colours may be serialised as oklch(): let a canvas turn them into sRGB.
  const luminance = (value: string) =>
    page.evaluate((color) => {
      const context = document.createElement('canvas').getContext('2d')!;
      context.fillStyle = '#000';
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
      const lin = (v: number) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
    }, value);
  for (const accent of ACCENT_COLORS) {
    await page.evaluate(
      (id) => localStorage.setItem('dsl.accent.v1', id),
      accent.id,
    );
    await page.reload();
    await openOnlyStream(page);
    await expect(chip).toBeVisible();
    // The rendered tokens equal the mirrored constants (unit-tested ≥ 4.5:1).
    const doneInk = await chip.evaluate((el) => getComputedStyle(el).color);
    const doneBubble = await bread
      .locator('.bubble')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(
      contrastRatio(await luminance(doneInk), await luminance(doneBubble)),
    ).toBeGreaterThanOrEqual(4.5);
    const openInk = await open.evaluate((el) => getComputedStyle(el).color);
    const openChip = await open.evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    );
    expect(
      contrastRatio(await luminance(openInk), await luminance(openChip)),
    ).toBeGreaterThanOrEqual(4.5);
    const expectedChip = oklchToHex(
      PRICE_CHIP_TONES.chipOpen.lightness,
      PRICE_CHIP_TONES.chipOpen.chroma,
      accent.hue,
    );
    const [er, eg, eb] = oklchToLinearSrgb(
      PRICE_CHIP_TONES.chipOpen.lightness,
      PRICE_CHIP_TONES.chipOpen.chroma,
      accent.hue,
    );
    expect(
      Math.abs((await luminance(openChip)) - relativeLuminance([er, eg, eb])),
    ).toBeLessThan(0.01);
    expect(expectedChip).toMatch(/^#[0-9A-F]{6}$/);
    expect(BUBBLE_TONES.bubbleDone.lightness).toBeGreaterThan(0.9);
    if (accent.id === 'orange' || accent.id === 'lila')
      await shot(page, `chip-accent-${accent.id}`);
  }
});

test('adds an entry with the price lifted out of the text, only on add', async ({
  page,
}) => {
  const { posts } = await setup(page, 390);
  await page.goto('/');
  await openOnlyStream(page);
  const composer = page.getByRole('textbox', { name: 'Neuer Eintrag' });
  // Typed before the stream is ready, text is cleared on purpose (#134);
  // the composer is aria-busy until then.
  await expect(composer).not.toHaveAttribute('aria-busy', 'true');
  await composer.fill('Hafermilch - 1,29 € (Angebot)');
  // Nothing happens while typing or pasting.
  await expect(composer).toHaveValue('Hafermilch - 1,29 € (Angebot)');
  expect(posts).toHaveLength(0);
  await page.getByRole('button', { name: 'Eintrag hinzufügen' }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]!.command).toEqual({
    kind: 'create',
    type: 'item',
    content: { text: 'Hafermilch (Angebot)', checked: false, price: eur(129) },
  });
  const added = page.locator('li', { hasText: 'Hafermilch (Angebot)' });
  await expect(added.getByTestId('price-chip')).toContainText(`1,29${NBSP}€`);

  // Two amounts: ambiguous, everything stays in the text.
  await composer.fill('Brot 2,49 € oder Brötchen 0,49 €');
  await page.getByRole('button', { name: 'Eintrag hinzufügen' }).click();
  await expect.poll(() => posts.length).toBe(2);
  expect(posts[1]!.command.content).toEqual({
    text: 'Brot 2,49 € oder Brötchen 0,49 €',
    checked: false,
  });
});

test('the editor has a price field: set, change, clear, invalid is rejected clearly', async ({
  page,
}) => {
  const { posts } = await setup(page, 1200);
  await page.goto('/');
  await openOnlyStream(page);
  await openEditor(page, 'plain');
  await expandEditRow(page, 'Preis');
  const price = page.getByLabel('Preis', { exact: true });
  await expect(price).toBeVisible();
  await expect(price).toHaveAttribute('inputmode', 'decimal');
  const currency = page.getByLabel('Währung');
  await expect(currency).toHaveValue('EUR');
  await expect(currency.locator('option')).toHaveText([
    'EUR',
    'USD',
    'GBP',
    'CHF',
  ]);
  await shot(page, 'edit-price-empty');

  // Invalid: clear message, nothing saved, editor stays open with focus on the field.
  await price.fill('12,345');
  await expect(page.locator('#price-error')).toContainText(
    'zu viele Nachkommastellen',
  );
  await expect(price).toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(price).toBeFocused();
  expect(posts).toHaveLength(0);
  await expect(page.getByTestId('write-status')).toContainText(
    'Nicht gespeichert',
  );
  await shot(page, 'edit-price-invalid');

  // Valid with a typed currency symbol: the select follows visibly.
  await price.fill('12,99 $');
  await expect(currency).toHaveValue('USD');
  await expect(page.locator('#price-error')).toHaveText('');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]!.command.content).toEqual({
    text: 'Ohne Preis',
    checked: false,
    price: { amountMinor: 1299, currency: 'USD' },
  });
  await expect(row(page, 'plain').getByTestId('price-chip')).toContainText(
    `12,99${NBSP}$`,
  );

  // Change amount and currency through the select, then clear it again.
  await openEditor(page, 'plain');
  await expandEditRow(page, 'Preis');
  await expect(price).toHaveValue('12,99');
  await currency.selectOption('CHF');
  await price.fill('9.5');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect.poll(() => posts.length).toBe(2);
  expect(posts[1]!.command.content?.price).toEqual({
    amountMinor: 950,
    currency: 'CHF',
  });
  await openEditor(page, 'plain');
  await expandEditRow(page, 'Preis');
  await price.fill('');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect.poll(() => posts.length).toBe(3);
  expect(posts[2]!.command.content).toEqual({
    text: 'Ohne Preis',
    checked: false,
  });
  await expect(row(page, 'plain').getByTestId('price-chip')).toHaveCount(0);
  // Focus is never left on the body after the editor closed.
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.tagName !== 'BODY'))
    .toBe(true);
});

test('editing never detects a price: the amount stays text, the price field decides (#250)', async ({
  page,
}) => {
  const { posts } = await setup(page, 1200, [
    item('a', 'Alt'),
    item('b', 'Gesetzt', { price: eur(500) }),
  ]);
  await page.goto('/');
  await openOnlyStream(page);
  await openEditor(page, 'a');
  await page
    .getByRole('textbox', { name: 'Text bearbeiten' })
    .fill('Alt 3,00 €');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]!.command.content).toEqual({
    text: 'Alt 3,00 €',
    checked: false,
  });

  // A set price is never overwritten; the amount stays in the text.
  await openEditor(page, 'b');
  await page
    .getByRole('textbox', { name: 'Text bearbeiten' })
    .fill('Gesetzt 1,99 €');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect.poll(() => posts.length).toBe(2);
  expect(posts[1]!.command.content).toEqual({
    text: 'Gesetzt 1,99 €',
    checked: false,
    price: eur(500),
  });
});

test('ticking an entry keeps its price and never converts text amounts', async ({
  page,
}) => {
  const { posts } = await setup(page, 390, [
    item('a', 'Text 2,00 €'),
    item('b', 'Preis', { price: eur(250) }),
  ]);
  await page.goto('/');
  await openOnlyStream(page);
  await page.getByRole('checkbox', { name: 'Text 2,00 €' }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]!.command.content).toEqual({
    text: 'Text 2,00 €',
    checked: true,
  });
  await page.getByRole('checkbox', { name: 'Preis', exact: true }).click();
  await expect.poll(() => posts.length).toBe(2);
  expect(posts[1]!.command.content).toEqual({
    text: 'Preis',
    checked: true,
    price: eur(250),
  });
});

test('the details dialog shows the price', async ({ page }) => {
  await setup(page, 390);
  await page.goto('/');
  await openOnlyStream(page);
  await row(page, 'milk').locator('.menu-trigger').click({ force: true });
  await page.getByRole('button', { name: 'Details anzeigen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Eintragsdetails' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('dt', { hasText: 'Preis' })).toBeVisible();
  await expect(dialog.locator('dd', { hasText: `1,99${NBSP}€` })).toBeVisible();
  await shot(page, 'details-price');
  await page.getByRole('button', { name: 'Details schließen' }).click();
  // No price: no row.
  await row(page, 'plain').locator('.menu-trigger').click({ force: true });
  await page.getByRole('button', { name: 'Details anzeigen' }).click();
  await expect(dialog.locator('dt', { hasText: 'Preis' })).toHaveCount(0);
});

test('long text at 320px keeps the chip inside the bubble (no overflow)', async ({
  page,
}) => {
  await setup(page, 320, [
    item('x', `${longText} ${longText}`, {
      price: { amountMinor: 99_999_999, currency: 'CHF' },
    }),
    item('y', recipe, { price: eur(1) }),
  ]);
  await page.goto('/');
  await openOnlyStream(page);
  const chip = row(page, 'x').getByTestId('price-chip');
  await expect(chip).toBeVisible();
  const bubble = await box(row(page, 'x').locator('.bubble'));
  const c = await box(chip);
  expect(c.x + c.width).toBeLessThanOrEqual(bubble.x + bubble.width);
  expect(overlaps(c, await box(row(page, 'x').locator('.check-target')))).toBe(
    false,
  );
  await expectNoHorizontalOverflow(page);
  await shot(page, 'chip-long-320');
});

test('the real IndexedDB read cache retains the price across an unreachable-API reload', async ({
  page,
}) => {
  await setup(page, 390, [item('milk', 'Milch', { price: eur(199) })]);
  await page.goto('/');
  await openOnlyStream(page);
  await expect(row(page, 'milk').getByTestId('price-chip')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise((resolve, reject) => {
            const request = indexedDB.open('dream-stream-offline');
            request.onerror = () => reject(new Error('Cannot open read cache'));
            request.onsuccess = () => {
              const db = request.result;
              const tx = db.transaction('entries', 'readonly');
              const read = tx.objectStore('entries').get('a/s');
              read.onsuccess = () => {
                const cached = read.result as
                  { entries?: MockEntry[] } | undefined;
                resolve(cached?.entries?.[0]?.content.price);
              };
              read.onerror = () =>
                reject(new Error('Cannot read cached entries'));
              tx.oncomplete = () => db.close();
            };
          }),
      ),
    )
    .toEqual(eur(199));
  // Only the API becomes unreachable; the built shell still loads normally.
  await page.route('**/v1/**', (route) => route.abort('internetdisconnected'));
  await page.reload();
  await openOnlyStream(page);
  await expect(
    page.getByRole('status').filter({ hasText: 'Offline' }),
  ).toContainText('Stand von');
  await expect(row(page, 'milk').getByTestId('price-chip')).toContainText(
    `1,99${NBSP}€`,
  );
  await shot(page, 'chip-read-cache-390');
});

test.describe('price on touch devices (emulated)', () => {
  test.use({ hasTouch: true, isMobile: true });
  for (const width of [320, 390]) {
    // #271 AC 6 deliberately replaces the #202 rule „the price chip is
    // display only on touch“: a chip tap now opens the edit dialog at the
    // price field.
    test(`touch chip tap opens the dialog at the price field; the selection bar edits too at ${width}px`, async ({
      page,
      context,
    }) => {
      const { posts } = await setup(page, width, [
        item('milk', 'Milch', { price: eur(199) }),
      ]);
      await page.goto('/');
      await openOnlyStream(page);
      const milk = row(page, 'milk');
      const chip = milk.getByTestId('price-chip');
      await expect(chip).toBeVisible();
      expect(
        await page.evaluate(() => matchMedia('(hover: none)').matches),
      ).toBe(true);
      await chip.tap();
      const editDialog = page.locator('dialog.edit-dialog');
      await expect(editDialog).toBeVisible();
      const priceField = editDialog.getByLabel('Preis', { exact: true });
      await expect(priceField).toBeFocused();
      await expect(priceField).toBeInViewport();
      await expect(priceField).toHaveValue('1,99');
      await editDialog
        .getByRole('button', { name: 'Abbrechen', exact: true })
        .tap();
      await expect(editDialog).not.toBeVisible();
      expect(posts).toHaveLength(0);
      // Real touch events, not mouse emulation, start long-press selection.
      const text = await box(milk.locator('.entry-text'));
      const cdp = await context.newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: text.x + 10, y: text.y + text.height / 2 }],
      });
      try {
        await expect(page.locator('.selection-bar')).toBeVisible();
      } finally {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchEnd',
          touchPoints: [],
        });
        await cdp.detach();
      }
      expect(
        overlaps(await box(chip), await box(milk.locator('.select-toggle'))),
      ).toBe(false);
      expect(
        overlaps(await box(chip), await box(milk.locator('.drag-handle'))),
      ).toBe(false);
      await page.getByRole('button', { name: 'Auswahl bearbeiten' }).tap();
      await expandEditRow(page, 'Preis');
      const field = page.getByLabel('Preis', { exact: true });
      await expect(field).toHaveValue('1,99');
      await field.fill('2,49');
      await expectNoHorizontalOverflow(page);
      await shot(page, `edit-price-touch-${width}`);
      await page.getByRole('button', { name: 'Speichern', exact: true }).tap();
      await expect.poll(() => posts.length).toBe(1);
      expect(posts[0]!.command.content?.price).toEqual(eur(249));
      await expect(chip).toContainText(`2,49${NBSP}€`);
      // Suppressing the long-press compatibility click must not eat the
      // next ordinary tap on the entry text.
      await milk.locator('.entry-text').tap();
      await expect(field).toHaveValue('2,49');
    });
  }
});

for (const width of [320, 390]) {
  test(`the price field fits the edit dialog at ${width}px`, async ({
    page,
  }) => {
    await setup(page, width);
    await page.goto('/');
    await openOnlyStream(page);
    await openEditor(page, 'milk');
    await expandEditRow(page, 'Preis');
    const price = page.getByLabel('Preis', { exact: true });
    await expect(price).toHaveValue('1,99');
    const form = await box(page.locator('dialog.edit-dialog .edit-body'));
    const field = await box(price);
    const select = await box(page.getByLabel('Währung'));
    expect(field.x).toBeGreaterThanOrEqual(form.x);
    expect(select.x + select.width).toBeLessThanOrEqual(form.x + form.width);
    expect(overlaps(field, select)).toBe(false);
    expect(field.height).toBeGreaterThanOrEqual(44);
    await expectNoHorizontalOverflow(page);
    await shot(page, `edit-price-${width}`);
  });
}
