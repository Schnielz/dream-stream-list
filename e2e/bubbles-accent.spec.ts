import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  ACCENT_COLORS,
  BUBBLE_TONES,
  oklchToHex,
} from '../apps/web/src/app/accent.js';
import { closeSettings, openSettings } from './settings.js';
import { tokenColor } from './theme.js';
import { openOnlyStream } from './helpers/open-only-stream.js';

/**
 * #195: bubble rows, heading chips, hover/touch row controls, selection bar
 * „Bearbeiten“/„Details“ and the selectable accent colour.
 * With SHOTS_DIR set, the tests also save screenshots there (not committed).
 */

interface MockEntry {
  entryId: string;
  streamId: 's';
  type: 'item' | 'heading';
  createdAt: string;
  content: { text: string; checked?: boolean };
}

const recipe = 'https://www.chefkoch.de/rezepte/123/Ofengemuese.html';
const longText =
  'Ein langer Eintrag, der über mehrere Zeilen umbricht und trotzdem nie unter das Abhakfeld rechts unten laufen darf, auch nicht ganz knapp vor dem Rand';
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
const item = (entryId: string, text: string, checked = false): MockEntry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2026-10-20T08:00:00Z',
  content: { text, checked },
});
const heading = (
  entryId: string,
  text: string,
  createdAt: string,
): MockEntry => ({
  entryId,
  streamId: 's',
  type: 'heading',
  createdAt,
  content: { text },
});

async function setup(page: Page, width: number, initial?: MockEntry[]) {
  await page.setViewportSize({ width, height: 800 });
  let entries: MockEntry[] = initial ?? [
    heading('home', 'Für zu Hause', '2026-10-20T08:00:00Z'),
    item('plants', 'Pflanzen gießen', true),
    item('bike', 'Fahrradlicht aufladen'),
    item('recipe', `Rezept fürs Wochenende ausprobieren ${recipe}`),
    item('long', longText),
    heading('shop', 'Einkaufen', '2026-10-22T08:00:00Z'),
    item('milk', 'Milch'),
    item('bananas', 'Bananen', true),
  ];
  const orders: string[][] = [];
  let version = 1;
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
    const body = route.request().postDataJSON() as {
      operationId: string;
      command: { kind: string; order?: string[] };
    };
    if (body.command.kind === 'reorder' && body.command.order) {
      const order = body.command.order;
      orders.push(order);
      entries = order.map((id) => entries.find((e) => e.entryId === id)!);
    }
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
  return { orders };
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['SHOTS_DIR'];
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` });
}

const box = async (locator: Locator) => (await locator.boundingBox())!;
const opacity = (locator: Locator) =>
  locator.evaluate((element) => getComputedStyle(element).opacity);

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

/**
 * Visible bottom-row controls of a bubble (⋮, handle, check, select toggle)
 * that overlap a word of its text, its link chips or its link preview card.
 */
async function controlsOverText(row: Locator) {
  return row.evaluate((li) => {
    const bubble = li.querySelector<HTMLElement>('.bubble')!;
    const covered: DOMRect[] = [];
    const walker = document.createTreeWalker(
      bubble.querySelector('.entry-content')!,
      NodeFilter.SHOW_TEXT,
    );
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      for (const word of node.textContent!.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        // Compact URLs are clipped with an ellipsis: only the visible part.
        const clip = node.parentElement?.closest('.link-text');
        for (const rect of range.getClientRects()) {
          if (!clip) {
            covered.push(rect);
            continue;
          }
          const bounds = clip.getBoundingClientRect();
          const left = Math.max(rect.left, bounds.left);
          const right = Math.min(rect.right, bounds.right);
          covered.push(new DOMRect(left, rect.top, right - left, rect.height));
        }
      }
    const preview = bubble.querySelector('.entry-preview');
    if (preview) covered.push(preview.getBoundingClientRect());
    const controls = [
      ...bubble.querySelectorAll<HTMLElement>(
        ':scope > .row-tools > button, :scope > .select-toggle, :scope > .check-target',
      ),
    ].filter((control) => getComputedStyle(control).opacity !== '0');
    const hits: string[] = [];
    for (const control of controls) {
      const c = control.getBoundingClientRect();
      for (const t of covered)
        if (
          c.left < t.right - 0.5 &&
          t.left < c.right - 0.5 &&
          c.top < t.bottom - 0.5 &&
          t.top < c.bottom - 0.5
        )
          hits.push(
            `${control.className} [${Math.round(c.top)}–${Math.round(c.bottom)}] over ${Math.round(t.left)},${Math.round(t.top)}–${Math.round(t.bottom)}`,
          );
    }
    return {
      visible: controls.map((control) => control.className.split(' ')[0]),
      words: covered.length,
      hits,
    };
  });
}

/** Long multi-line entry, one with a link preview, and a long heading. */
const geometryEntries = (): MockEntry[] => [
  heading(
    'trip',
    'Urlaubsvorbereitung für den Sommer am Meer',
    '2026-10-20T08:00:00Z',
  ),
  item('bike', 'Fahrradlicht aufladen'),
  item('recipe', `Rezept fürs Wochenende ausprobieren ${recipe}`),
  item('long', `${longText} ${longText}`),
  item('milk', 'Milch'),
];

/** Width of the heading title (h3) of the „trip“ heading. */
const titleWidth = async (page: Page) =>
  (await box(page.locator('li[data-entry-id="trip"] h3'))).width;

for (const width of [320, 390, 1200]) {
  test(`entries are bubbles and headings centred chips at ${width}px`, async ({
    page,
  }) => {
    await setup(page, width);
    await page.goto('/');
    await openOnlyStream(page);
    const scroll = page.locator('.stream-scroll');
    const bike = page.locator('li[data-entry-id="bike"]');
    const bikeBubble = bike.locator('.bubble');
    await expect(bikeBubble).toBeVisible();
    // AC 1: tinted area, no divider lines, about 7 px between bubbles.
    await expect(scroll).toHaveCSS(
      'background-color',
      await tokenColor(page, '--chat-bg'),
    );
    await expect(bike).toHaveCSS('border-bottom-width', '0px');
    const plantsBox = await box(page.locator('li[data-entry-id="plants"]'));
    const bikeBox = await box(bike);
    expect(bikeBox.y - (plantsBox.y + plantsBox.height)).toBeCloseTo(7, 0);
    // AC 2: own colour, 16 px corners, 3 px top right and a tail.
    await expect(bikeBubble).toHaveCSS(
      'background-color',
      await tokenColor(page, '--bubble-own'),
    );
    await expect(bikeBubble).toHaveCSS('border-top-left-radius', '16px');
    await expect(bikeBubble).toHaveCSS('border-top-right-radius', '3px');
    const tail = await bikeBubble.evaluate((element) => {
      const after = getComputedStyle(element, '::after');
      return {
        content: after.content,
        right: after.right,
        background: after.backgroundColor,
      };
    });
    // #245: the tail has the colour of its bubble again.
    expect(tail).toEqual({
      content: '""',
      right: '-7px',
      background: await tokenColor(page, '--bubble-own'),
    });
    // Full list width (inside the tinted area's padding).
    const scrollBox = await box(scroll);
    expect((await box(bikeBubble)).width).toBeGreaterThan(scrollBox.width - 40);
    // AC 3 + 4: 16 px text that never runs under the 44 × 44 check.
    const long = page.locator('li[data-entry-id="long"]');
    const text = long.locator('.entry-text');
    await expect(text).toHaveCSS('font-size', '16px');
    const check = long.locator('.check-target');
    const checkBox = await box(check);
    expect(checkBox.width).toBeGreaterThanOrEqual(44);
    expect(checkBox.height).toBeGreaterThanOrEqual(44);
    const longBubble = await box(long.locator('.bubble'));
    expect(checkBox.x + checkBox.width).toBeCloseTo(
      longBubble.x + longBubble.width,
      0,
    );
    // #237: the check sits top right (was bottom right in #195).
    expect(checkBox.y).toBeCloseTo(longBubble.y, 0);
    expect(longBubble.height).toBeGreaterThan(checkBox.height + 20);
    // Right edge of the visible glyphs (hanging spaces of pre-wrap excluded).
    const textRight = await text.evaluate((element) => {
      const rights: number[] = [];
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode())
        for (const word of node.textContent!.matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          for (const rect of range.getClientRects()) rights.push(rect.right);
        }
      return Math.max(...rights);
    });
    expect(textRight).toBeLessThanOrEqual(checkBox.x);
    expect((await box(text)).height).toBeGreaterThan(40);
    // A real checkbox named by the entry text: ring open, tick done.
    const bikeCheck = page.getByRole('checkbox', {
      name: 'Fahrradlicht aufladen',
    });
    await expect(bikeCheck).not.toBeChecked();
    await expect(bike.locator('.check-ring')).toBeVisible();
    await expect(bike.locator('.check-tick')).toBeHidden();
    // AC 5: checked entries are pale with a fine border, muted, struck.
    const plants = page.locator('li[data-entry-id="plants"]');
    await expect(
      page.getByRole('checkbox', { name: 'Pflanzen gießen' }),
    ).toBeChecked();
    await expect(plants.locator('.check-tick')).toBeVisible();
    await expect(plants.locator('.check-ring')).toBeHidden();
    await expect(plants.locator('.bubble')).toHaveCSS(
      'background-color',
      await tokenColor(page, '--bubble-done'),
    );
    await expect(plants.locator('.bubble')).toHaveCSS(
      'box-shadow',
      `${await tokenColor(page, '--line')} 0px 0px 0px 1px inset`,
    );
    await expect(plants.locator('.entry-text')).toHaveCSS(
      'color',
      await tokenColor(page, '--muted'),
    );
    await expect(plants.locator('.entry-text')).toHaveCSS(
      'text-decoration-line',
      'line-through',
    );
    // AC 6: centred chip on paper, no „#“, title semi-bold, date muted.
    const home = page.locator('li[data-entry-id="home"]');
    const chip = home.locator('.heading-content');
    await expect(chip).toHaveCSS(
      'background-color',
      await tokenColor(page, '--paper'),
    );
    expect(
      await chip.evaluate(
        (element) => getComputedStyle(element, '::before').content,
      ),
    ).toBe('none');
    await expect(home.locator('h3')).toHaveText('Für zu Hause');
    await expect(home.locator('h3')).toHaveCSS('font-weight', '650');
    await expect(home.locator('time')).toHaveCSS('font-weight', '400');
    await expect(home.locator('time')).toHaveCSS(
      'color',
      await tokenColor(page, '--muted'),
    );
    await expect(home.locator('time')).toHaveAttribute(
      'aria-label',
      'Angelegt am 20.10.2026',
    );
    const chipBox = await box(chip);
    const lineBox = await box(home.locator('.entry-line'));
    if (width >= 390) {
      expect(chipBox.x + chipBox.width / 2).toBeCloseTo(
        lineBox.x + lineBox.width / 2,
        0,
      );
    } else {
      // 320 px: the title keeps its width; the chip may sit left of centre,
      // clear of the 88 px reserved for ⋮ and the handle on the right.
      expect(chipBox.x).toBeGreaterThanOrEqual(lineBox.x);
      expect(chipBox.x + chipBox.width).toBeLessThanOrEqual(
        lineBox.x + lineBox.width - 88 + 0.5,
      );
    }
    // AC 7: link preview inside the bubble above the text.
    const recipeRow = page.locator('li[data-entry-id="recipe"]');
    const preview = recipeRow.locator('.bubble > app-link-preview-card');
    await expect(preview.locator('.preview-card')).toBeVisible();
    const previewBox = await box(preview);
    const recipeBubble = await box(recipeRow.locator('.bubble'));
    expect(previewBox.y + previewBox.height).toBeLessThanOrEqual(
      (await box(recipeRow.locator('.entry-text'))).y + 1,
    );
    // #237: the card ends at the check column (top right), not 8 px from
    // the edge: nearly full width, never under the check.
    expect(previewBox.width).toBeGreaterThan(recipeBubble.width - 60);
    const recipeCheck = await box(recipeRow.locator('.check-target'));
    expect(previewBox.x + previewBox.width).toBeLessThanOrEqual(
      recipeCheck.x + 0.5,
    );
    // AC 11: nothing overflows sideways.
    await expectNoHorizontalOverflow(page);
    await shot(page, `list-${width}`);
  });
}

test('checking an entry keeps it a bubble and shows the tick', async ({
  page,
}) => {
  await setup(page, 390);
  await page.goto('/');
  await openOnlyStream(page);
  const bike = page.locator('li[data-entry-id="bike"]');
  await page.route('**/v1/streams/s/entries', (route) =>
    route.fulfill({
      json: {
        precondition: 'p9',
        revision: '9',
        orderRevision: '9',
        order: ['bike'],
        entries: [item('bike', 'Fahrradlicht aufladen', true)],
      },
    }),
  );
  // click, not check(): the box is disabled and re-rendered while saving.
  await page.getByRole('checkbox', { name: 'Fahrradlicht aufladen' }).click();
  await expect(bike).toHaveClass(/done/);
  await expect(bike.locator('.check-tick')).toBeVisible();
  // #187: no editor appears for a check (#271: no edit dialog).
  await expect(page.locator('dialog.edit-dialog')).not.toBeVisible();
});

test('„Zum neuesten Eintrag“ reaches the last bubble of a long, varied list', async ({
  page,
}) => {
  // Bubbles of different heights (one and several lines) and heading chips.
  const many = Array.from({ length: 40 }, (_, i) =>
    i % 5 === 0
      ? heading(`h${i}`, `Abschnitt ${i}`, '2026-10-20T08:00:00Z')
      : item(`e${i}`, i % 3 ? `Eintrag ${i}` : `${longText} (${i})`),
  );
  await setup(page, 390, many);
  await page.goto('/');
  await openOnlyStream(page);
  const scroll = page.locator('.stream-scroll');
  await expect(page.locator('li[data-entry-id="e39"]')).toBeAttached();
  await scroll.evaluate((element) => {
    element.scrollTop = 0;
  });
  const jump = page.getByRole('button', { name: 'Zum neuesten Eintrag' });
  await expect(jump).toBeVisible();
  await jump.click();
  await expect(jump).toHaveCount(0);
  const frame = await box(scroll);
  const last = await box(page.locator('li[data-entry-id="e39"]'));
  expect(last.y).toBeGreaterThanOrEqual(frame.y);
  expect(last.y + last.height).toBeLessThanOrEqual(frame.y + frame.height + 1);
  expect(
    await scroll.evaluate(
      (element) =>
        element.scrollHeight - element.scrollTop - element.clientHeight,
    ),
  ).toBeLessThan(2);
});

test.describe('desktop (hover)', () => {
  test('⋮ and the handle appear on hover and keyboard focus only', async ({
    page,
  }) => {
    await setup(page, 1200);
    await page.goto('/');
    await openOnlyStream(page);
    const bike = page.locator('li[data-entry-id="bike"]');
    const menu = bike.locator('.menu-trigger');
    const handle = bike.locator('.drag-handle');
    await expect(handle).toBeEnabled();
    expect(
      await page.evaluate(() => matchMedia('(hover: hover)').matches),
    ).toBe(true);
    await page.mouse.move(1, 1);
    await expect.poll(() => opacity(menu)).toBe('0');
    await expect.poll(() => opacity(handle)).toBe('0');
    await bike.locator('.entry-text').hover();
    await expect.poll(() => opacity(menu)).toBe('1');
    await expect.poll(() => opacity(handle)).toBe('1');
    await page.mouse.move(1, 1);
    await expect.poll(() => opacity(menu)).toBe('0');
    // Keyboard: Tab from the entry text reaches the menu (focus-within).
    await page
      .getByRole('button', { name: 'Fahrradlicht aufladen', exact: true })
      .focus();
    await expect.poll(() => opacity(menu)).toBe('1');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(menu).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(
      bike.getByRole('button', { name: 'Bearbeiten', exact: true }),
    ).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(handle).toBeFocused();
    await expect.poll(() => opacity(handle)).toBe('1');
  });

  test('a heading keeps its chip clear of the hover controls', async ({
    page,
  }) => {
    await setup(page, 390);
    await page.goto('/');
    await openOnlyStream(page);
    const home = page.locator('li[data-entry-id="home"]');
    await home.locator('h3').hover();
    const chip = await box(home.locator('.heading-content'));
    const menu = await box(home.locator('.menu-trigger'));
    expect(chip.x + chip.width).toBeLessThanOrEqual(menu.x);
    // Tap on the title still opens the editor (#271: a dialog, its title
    // focused, no field).
    await home.locator('h3').click();
    await expect(page.locator('#edit-title')).toBeFocused();
    await expect(page.getByLabel('Text bearbeiten')).toHaveValue(
      'Für zu Hause',
    );
  });

  for (const width of [1200, 390]) {
    test(`hover controls never cover text or the link preview at ${width}px`, async ({
      page,
    }) => {
      await setup(page, width, geometryEntries());
      await page.goto('/');
      await openOnlyStream(page);
      for (const id of ['long', 'recipe']) {
        const row = page.locator(`li[data-entry-id="${id}"]`);
        await expect(row.locator('.drag-handle')).toBeEnabled();
        if (id === 'recipe')
          await expect(row.locator('.preview-card')).toBeVisible();
        await row.locator('.entry-text').hover();
        await expect
          .poll(() => opacity(row.locator('.menu-trigger')))
          .toBe('1');
        await expect.poll(() => opacity(row.locator('.drag-handle'))).toBe('1');
        const result = await controlsOverText(row);
        expect(result.visible).toEqual([
          'check-target',
          'menu-trigger',
          'drag-handle',
        ]);
        expect(result.words).toBeGreaterThan(3);
        expect(result.hits).toEqual([]);
        if (id === 'long' && width === 1200) await shot(page, 'hover-1200');
      }
      // Selection mode on a mouse device: toggle, handle and ⋮ on hover.
      const bike = page.locator('li[data-entry-id="bike"]');
      await bike.locator('.entry-text').hover();
      await bike.locator('.menu-trigger').click();
      await bike
        .getByRole('button', { name: 'Auswählen', exact: true })
        .click();
      await expect(page.locator('.selection-bar')).toBeVisible();
      for (const id of ['long', 'recipe']) {
        const row = page.locator(`li[data-entry-id="${id}"]`);
        await row.locator('.entry-text').hover();
        await expect
          .poll(() => opacity(row.locator('.menu-trigger')))
          .toBe('1');
        const result = await controlsOverText(row);
        expect(result.visible).toEqual([
          'select-toggle',
          'menu-trigger',
          'drag-handle',
        ]);
        expect(result.hits).toEqual([]);
      }
    });
  }

  test('a long heading title keeps at least 120 px at 320 px', async ({
    page,
  }) => {
    await setup(page, 320, geometryEntries());
    await page.goto('/');
    await openOnlyStream(page);
    const trip = page.locator('li[data-entry-id="trip"]');
    await trip.locator('h3').hover();
    expect(await titleWidth(page)).toBeGreaterThanOrEqual(120);
    const chip = await box(trip.locator('.heading-content'));
    const menu = await box(trip.locator('.menu-trigger'));
    expect(chip.x + chip.width).toBeLessThanOrEqual(menu.x);
    await shot(page, 'heading-long-320');
    // Selection mode: the toggle takes the left side.
    const bike = page.locator('li[data-entry-id="bike"]');
    await bike.locator('.entry-text').hover();
    await bike.locator('.menu-trigger').click();
    await bike.getByRole('button', { name: 'Auswählen', exact: true }).click();
    await expect(page.locator('.selection-bar')).toBeVisible();
    await trip.locator('h3').hover();
    expect(await titleWidth(page)).toBeGreaterThanOrEqual(120);
    const toggle = await box(trip.locator('.select-toggle'));
    const selectingChip = await box(trip.locator('.heading-content'));
    expect(toggle.x + toggle.width).toBeLessThanOrEqual(selectingChip.x);
    expect(selectingChip.x + selectingChip.width).toBeLessThanOrEqual(
      (await box(trip.locator('.menu-trigger'))).x,
    );
    await expectNoHorizontalOverflow(page);
  });
});

test.describe('touch (no hover)', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('long press selects; the handle shows and drags in selection mode', async ({
    page,
  }) => {
    const { orders } = await setup(page, 390);
    await page.goto('/');
    await openOnlyStream(page);
    expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(
      true,
    );
    const bike = page.locator('li[data-entry-id="bike"]');
    const handle = bike.locator('.drag-handle');
    await expect(handle).toBeEnabled();
    expect(await opacity(bike.locator('.menu-trigger'))).toBe('0');
    expect(await opacity(handle)).toBe('0');
    await expect(handle).toHaveCSS('pointer-events', 'none');
    // Long press on the text starts the selection.
    const text = await box(bike.locator('.entry-text'));
    await page.mouse.move(text.x + 20, text.y + text.height / 2);
    await page.mouse.down();
    await expect(page.locator('.selection-bar')).toBeVisible();
    await page.mouse.up();
    await expect(page.getByText('1 ausgewählt')).toBeVisible();
    for (const id of ['plants', 'bike', 'milk', 'home']) {
      const rowHandle = page.locator(`li[data-entry-id="${id}"] .drag-handle`);
      await expect.poll(() => opacity(rowHandle)).toBe('1');
      await expect(rowHandle).toHaveCSS('pointer-events', 'auto');
    }
    // ⋮ stays hidden on touch; edit and details live in the bar.
    expect(await opacity(bike.locator('.menu-trigger'))).toBe('0');
    await expect(bike.locator('.bubble')).toHaveCSS('outline-style', 'solid');
    await expect(bike.locator('.bubble')).toHaveCSS(
      'outline-color',
      await tokenColor(page, '--accent'),
    );
    // Drag the selected entry below the recipe with its handle.
    const from = await box(handle);
    const target = await box(page.locator('li[data-entry-id="recipe"]'));
    const x = from.x + from.width / 2;
    await page.mouse.move(x, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, from.y + from.height / 2 + 10);
    await page.mouse.move(x, target.y + target.height - 4);
    await expect(page.locator('li.drop-after')).toHaveAttribute(
      'data-entry-id',
      'recipe',
    );
    await expect(page.locator('li.dragging')).toHaveAttribute(
      'data-entry-id',
      'bike',
    );
    await page.mouse.up();
    await expect.poll(() => orders.length).toBe(1);
    expect(orders[0]).toEqual([
      'home',
      'plants',
      'recipe',
      'bike',
      'long',
      'shop',
      'milk',
      'bananas',
    ]);
  });

  for (const width of [390, 320]) {
    test(`in selection mode the handle and toggle never cover text, and headings keep their title, at ${width}px`, async ({
      page,
    }) => {
      await setup(page, width, geometryEntries());
      await page.goto('/');
      await openOnlyStream(page);
      const recipeRow = page.locator('li[data-entry-id="recipe"]');
      await expect(recipeRow.locator('.preview-card')).toBeVisible();
      expect(await titleWidth(page)).toBeGreaterThanOrEqual(120);
      // Title and date share one line while the title keeps 120 px.
      const trip = page.locator('li[data-entry-id="trip"]');
      expect((await box(trip.locator('time'))).y).toBeLessThan(
        (await box(trip.locator('h3'))).y + 10,
      );
      if (width === 390) await shot(page, 'list-390-touch');
      const text = await box(
        page.locator('li[data-entry-id="bike"] .entry-text'),
      );
      await page.mouse.move(text.x + 20, text.y + text.height / 2);
      await page.mouse.down();
      await expect(page.locator('.selection-bar')).toBeVisible();
      await page.mouse.up();
      for (const id of ['long', 'recipe']) {
        const row = page.locator(`li[data-entry-id="${id}"]`);
        await expect.poll(() => opacity(row.locator('.drag-handle'))).toBe('1');
        const result = await controlsOverText(row);
        expect(result.visible).toEqual(['select-toggle', 'drag-handle']);
        expect(result.hits).toEqual([]);
      }
      expect(await titleWidth(page)).toBeGreaterThanOrEqual(120);
      const chip = await box(trip.locator('.heading-content'));
      expect(
        (await box(trip.locator('.select-toggle'))).x + 44,
      ).toBeLessThanOrEqual(chip.x + 0.5);
      expect(chip.x + chip.width).toBeLessThanOrEqual(
        (await box(trip.locator('.drag-handle'))).x + 0.5,
      );
      await expectNoHorizontalOverflow(page);
      if (width === 390) await shot(page, 'selection-390');
    });
  }
});

for (const width of [320, 390, 1200]) {
  test(`the selection bar edits and shows details of one entry at ${width}px`, async ({
    page,
  }) => {
    await setup(page, width);
    await page.goto('/');
    await openOnlyStream(page);
    const bike = page.locator('li[data-entry-id="bike"]');
    await bike.locator('.menu-trigger').click();
    await bike.getByRole('button', { name: 'Auswählen', exact: true }).click();
    const bar = page.locator('.selection-bar');
    const edit = bar.getByRole('button', { name: 'Auswahl bearbeiten' });
    const details = bar.getByRole('button', {
      name: 'Details zur Auswahl anzeigen',
    });
    await expect(edit).toHaveText('Bearbeiten');
    await expect(details).toHaveText('Details');
    await expect(edit).toBeEnabled();
    await expect(details).toBeEnabled();
    for (const action of [edit, details]) {
      await expect(action.locator('svg')).toHaveAttribute(
        'aria-hidden',
        'true',
      );
      const actionBox = await box(action);
      expect(actionBox.height).toBeGreaterThanOrEqual(44);
    }
    await expectNoHorizontalOverflow(page);
    // Two selected: neither applies.
    await page.getByRole('button', { name: 'Milch auswählen' }).click();
    await expect(bar.getByText('2 ausgewählt')).toBeVisible();
    await expect(edit).toBeDisabled();
    await expect(details).toBeDisabled();
    await page.getByRole('button', { name: 'Milch auswählen' }).click();
    await expect(edit).toBeEnabled();
    // Details opens the dialog; closing returns focus to the bar.
    await details.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.details-text')).toHaveText(
      'Fahrradlicht aufladen',
    );
    await page.getByRole('button', { name: 'Details schließen' }).click();
    await expect(details).toBeFocused();
    // Bearbeiten opens the edit dialog (#271) and ends the selection; no
    // field is focused, so the phone keyboard stays closed.
    await edit.click();
    await expect(bar).toHaveCount(0);
    const editor = page.getByLabel('Text bearbeiten');
    await expect(page.locator('#edit-title')).toBeFocused();
    await expect(editor).not.toBeFocused();
    await expect(editor).toHaveValue('Fahrradlicht aufladen');
    await expectNoHorizontalOverflow(page);
    if (width === 390) await shot(page, 'edit-dialog-390');
  });
}

test.describe('accent colour (#195)', () => {
  test('the settings dialog offers six colours as a radio group', async ({
    page,
  }) => {
    await setup(page, 390);
    await page.goto('/');
    await openOnlyStream(page);
    await openSettings(page);
    const group = page.getByRole('radiogroup', { name: 'Akzentfarbe' });
    await expect(group).toBeVisible();
    const names = ['Lila', 'Blau', 'Petrol', 'Grün', 'Orange', 'Beere'];
    for (const name of names) {
      const radio = group.getByRole('radio', { name, exact: true });
      await expect(radio).toHaveAttribute('title', name);
      const radioBox = await box(radio);
      expect(radioBox.width).toBeGreaterThanOrEqual(44);
    }
    await expect(group.getByRole('radio', { name: 'Lila' })).toBeChecked();
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
      'content',
      '#6E4FC1',
    );
    await shot(page, 'accent-panel-390');
    const violet = await tokenColor(page, '--accent');
    // Keyboard: arrow keys move and select.
    await group.getByRole('radio', { name: 'Lila' }).focus();
    await page.keyboard.press('ArrowRight');
    const blue = group.getByRole('radio', { name: 'Blau' });
    await expect(blue).toBeChecked();
    await expect(blue).toBeFocused();
    await expect
      .poll(() =>
        page.evaluate(() =>
          document.documentElement.style.getPropertyValue('--accent-hue'),
        ),
      )
      .toBe('255');
    expect(await tokenColor(page, '--accent')).not.toBe(violet);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
      'content',
      '#1F68BC',
    );
    // Derived tokens follow everywhere, e.g. the bubbles.
    await expect(page.locator('li[data-entry-id="bike"] .bubble')).toHaveCSS(
      'background-color',
      await tokenColor(page, '--bubble-own'),
    );
    // Click selects too; the choice survives a reload.
    await group.getByRole('radio', { name: 'Grün' }).click();
    await expect(group.getByRole('radio', { name: 'Grün' })).toBeChecked();
    expect(
      await page.evaluate(() => localStorage.getItem('dsl.accent.v1')),
    ).toBe('gruen');
    await page.reload();
    await openOnlyStream(page);
    await expect(page.locator('li[data-entry-id="bike"]')).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.dataset['accent'] ?? '',
      ),
    ).toBe('gruen');
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
      'content',
      '#1D7D3E',
    );
    await shot(page, 'list-gruen-390');
    await openSettings(page);
    await expect(
      page
        .getByRole('radiogroup', { name: 'Akzentfarbe' })
        .getByRole('radio', { name: 'Grün' }),
    ).toBeChecked();
  });

  test('bubble links, ring and tick use the contrast-tested tokens for every colour', async ({
    page,
  }) => {
    await setup(page, 390);
    await page.goto('/');
    await openOnlyStream(page);
    const recipeRow = page.locator('li[data-entry-id="recipe"]');
    await expect(recipeRow.locator('.preview-site')).toBeVisible();
    /** sRGB hex of a token as the browser paints it (canvas, no rounding of oklch strings). */
    const paintedHex = (token: string) =>
      page.evaluate((name) => {
        const probe = document.createElement('div');
        probe.style.color = `var(${name})`;
        document.body.append(probe);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const context = canvas.getContext('2d')!;
        context.fillStyle = getComputedStyle(probe).color;
        probe.remove();
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
      }, token);
    const channels = (hex: string) =>
      [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    await openSettings(page);
    const group = page.getByRole('radiogroup', { name: 'Akzentfarbe' });
    for (const color of ACCENT_COLORS) {
      await group
        .getByRole('radio', { name: color.label, exact: true })
        .click();
      await expect
        .poll(() =>
          page.evaluate(() => document.documentElement.dataset['accent']),
        )
        .toBe(color.id);
      // The rendered tokens are the ones the unit test checks (BUBBLE_TONES).
      for (const [token, tone] of [
        ['--bubble-own', BUBBLE_TONES.bubbleOwn],
        ['--bubble-done', BUBBLE_TONES.bubbleDone],
        ['--bubble-foreign', BUBBLE_TONES.bubbleForeign],
        ['--bubble-foreign-done', BUBBLE_TONES.bubbleForeignDone],
        ['--check-ring', BUBBLE_TONES.checkRing],
        ['--muted', BUBBLE_TONES.muted],
      ] as const) {
        const expected = channels(
          oklchToHex(tone.lightness, tone.chroma, color.hue),
        );
        const painted = await paintedHex(token);
        painted.forEach((channel, i) =>
          expect(Math.abs(channel - expected[i]!)).toBeLessThanOrEqual(1),
        );
      }
      const strong = await tokenColor(page, '--accent-strong');
      await expect(recipeRow.locator('.link-text')).toHaveCSS('color', strong);
      await expect(recipeRow.locator('.preview-site')).toHaveCSS(
        'color',
        strong,
      );
      await expect(
        page.locator('li[data-entry-id="bike"] .check-ring'),
      ).toHaveCSS('border-top-color', await tokenColor(page, '--check-ring'));
      await expect(
        page.locator('li[data-entry-id="plants"] .check-tick'),
      ).toHaveCSS('stroke', await tokenColor(page, '--accent'));
    }
    await group.getByRole('radio', { name: 'Orange', exact: true }).click();
    await closeSettings(page);
    await expect(group).not.toBeVisible();
    await page.mouse.move(1, 1);
    await shot(page, 'list-orange-390');
  });

  test('the stored colour applies before the app renders, also on the login screen', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('dsl.accent.v1', 'orange');
      // Records the colour of the first rendered app content.
      new MutationObserver((_, observer) => {
        const root = document.querySelector('app-root');
        if (root?.childElementCount) {
          (window as unknown as { firstHue: string }).firstHue =
            document.documentElement.style.getPropertyValue('--accent-hue');
          observer.disconnect();
        }
      }).observe(document, { childList: true, subtree: true });
    });
    await page.route('**/v1/auth/session', (route) =>
      route.fulfill({ status: 401, json: {} }),
    );
    await page.goto('/');
    await expect(
      page.getByRole('button', { name: 'Anmelden', exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => (window as unknown as { firstHue: string }).firstHue,
      ),
    ).toBe('50');
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
      'content',
      '#B35713',
    );
    await shot(page, 'login-orange-390');
  });

  test('an unknown stored value falls back to Lila', async ({ page }) => {
    await page.addInitScript(() =>
      localStorage.setItem('dsl.accent.v1', '{"hue":10}'),
    );
    await setup(page, 390);
    await page.goto('/');
    await openOnlyStream(page);
    await expect(page.locator('li[data-entry-id="bike"]')).toBeVisible();
    expect(
      await page.evaluate(() =>
        document.documentElement.style.getPropertyValue('--accent-hue'),
      ),
    ).toBe('292');
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
      'content',
      '#6E4FC1',
    );
  });
});
