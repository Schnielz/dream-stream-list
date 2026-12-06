import { expect, test, type Locator, type Page } from '@playwright/test';
import { ACCENT_COLORS } from '../apps/web/src/app/accent.js';
import { longPress } from './followup-mock.js';
import { tokenColor } from './theme.js';

/**
 * #237, mocked API: own name bottom right in shared streams, the check
 * always top right, foreign bubbles in their own lighter tone. #239: the
 * own name is the bottom line, right-aligned under the check. #245: the
 * tail has the colour of its bubble again. A shared
 * stream „Einkauf“ (own, shared with Anna) and a private stream „Privat“.
 * The real two-account proof is `e2e-real/sharing.spec.ts`.
 * With SHOTS_DIR set, the tests also save screenshots there (not committed).
 */

type Price = { amountMinor: number; currency: 'EUR' };
interface MockEntry {
  entryId: string;
  streamId: string;
  type: 'item' | 'heading';
  createdAt: string;
  content: { text: string; checked?: boolean; price?: Price };
}

const LONG_NAME = 'BenMitEinemSehrLangenNamen123456';
/** 32 wide glyphs (contract maximum): overflows the name line. */
const WIDE_NAME = 'W'.repeat(32);
const recipe = 'https://www.chefkoch.de/rezepte/123/Ofengemuese.html';
const shop = 'https://example.org/angebote/woche';
const longText =
  'Ein langer eigener Eintrag, der über mehrere Zeilen umbricht und weder unter den Haken oben rechts noch unter den Namen unten rechts laufen darf';
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

const item = (
  streamId: string,
  entryId: string,
  text: string,
  options: { checked?: boolean; price?: number } = {},
): MockEntry => ({
  entryId,
  streamId,
  type: 'item',
  createdAt: '2026-11-10T08:00:00Z',
  content: {
    text,
    checked: options.checked ?? false,
    ...(options.price === undefined
      ? {}
      : { price: { amountMinor: options.price, currency: 'EUR' } }),
  },
});

/** Shared stream: own and foreign items, open and done, price, link chips. */
const sharedEntries: MockEntry[] = [
  {
    entryId: 'head',
    streamId: 's',
    type: 'heading',
    createdAt: '2026-11-10T08:00:00Z',
    content: { text: 'Wochenende' },
  },
  item('s', 'mine', 'Milch'),
  item('s', 'theirs', 'Brot vom Bäcker'),
  item('s', 'mineDone', 'Eier', { checked: true }),
  item('s', 'theirsDone', 'Käse', { checked: true }),
  item('s', 'long', longText, { price: 1299 }),
  item('s', 'ben', 'Butter', { price: 249 }),
  item('s', 'benDone', 'Äpfel', { checked: true, price: 349 }),
  item('s', 'links', `Rezept ${recipe} und Angebote ${shop}`),
  item('s', 'theirLinks', `Angebote ${shop} und ${recipe}`),
];
const creators: Record<string, { self: boolean; name: string }> = {
  head: { self: true, name: 'nils' },
  mine: { self: true, name: 'nils' },
  theirs: { self: false, name: 'Anna' },
  mineDone: { self: true, name: 'nils' },
  theirsDone: { self: false, name: 'Anna' },
  long: { self: true, name: 'nils' },
  ben: { self: false, name: LONG_NAME },
  benDone: { self: false, name: LONG_NAME },
  links: { self: true, name: 'nils' },
  theirLinks: { self: false, name: 'Anna' },
};
const privateEntries: MockEntry[] = [
  item('p', 'pOpen', 'Steuererklärung'),
  item('p', 'pDone', 'Zahnarzt', { checked: true }),
  item('p', 'pLong', longText, { price: 4999 }),
  item('p', 'pLinks', `Rezept ${recipe} und Angebote ${shop}`),
];

async function setup(
  page: Page,
  width: number,
  accent?: string,
  ownName = 'nils',
) {
  await page.setViewportSize({ width, height: 900 });
  if (accent)
    await page.addInitScript(
      (id) => localStorage.setItem('dsl.accent.v1', id),
      accent,
    );
  const pageOf = (id: string) => {
    const entries = id === 's' ? sharedEntries : privateEntries;
    const order = entries.map((entry) => entry.entryId);
    return {
      precondition: 'p1',
      revision: '1',
      orderRevision: '1',
      order,
      entries,
      epoch: 'E1',
      orderPrecondition: 'O1',
      entryPreconditions: Object.fromEntries(order.map((e) => [e, `T-${e}`])),
      creators: Object.fromEntries(
        order.map((e) => {
          const creator = creators[e] ?? { self: true, name: 'nils' };
          return [e, creator.self ? { self: true, name: ownName } : creator];
        }),
      ),
    };
  };
  await page.route('**/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/v1/auth/session')
      return route.fulfill({
        json: {
          accountId: 'a',
          defaultStreamId: 'p',
          authenticationGeneration: '1',
          sessionExpiresAt: '2030-01-01T00:00:00Z',
          username: ownName,
        },
      });
    if (path === '/v1/streams')
      return route.fulfill({
        json: {
          streams: [
            ['p', 'Privat'],
            ['s', 'Einkauf'],
          ].map(([streamId, name]) => ({
            streamId,
            name,
            createdAt: '2026-11-01T00:00:00Z',
            role: 'owner',
            revision: '1',
            orderRevision: '1',
          })),
        },
      });
    if (path === '/v1/sharing')
      return route.fulfill({
        json: {
          streams: [{ streamId: 's', ownerName: 'nils', members: ['Anna'] }],
        },
      });
    const read = /^\/v1\/streams\/([ps])\/scoped-entries$/u.exec(path);
    if (read) return route.fulfill({ json: pageOf(read[1]!) });
    if (path === '/v1/link-preview') {
      const { url } = route.request().postDataJSON() as { url: string };
      return route.fulfill({
        json: {
          url,
          title: 'Ofengemüse mit Feta – einfach und schnell',
          description: 'Bunt, schnell und ohne viel Abwasch.',
          siteName: 'Chefkoch',
          image: { id: 'a'.repeat(32), kind: 'photo', width: 960, height: 540 },
        },
      });
    }
    if (path.startsWith('/v1/link-preview/images/'))
      return route.fulfill({ contentType: 'image/png', body: png });
    return route.fulfill({
      status: 404,
      json: { error: { code: 'NOT_FOUND', message: 'Not found.' } },
    });
  });
}

async function open(page: Page, name: 'Einkauf' | 'Privat') {
  await page.goto('/');
  await page
    .getByRole('list', { name: 'Streams' })
    .getByRole('button', { name: new RegExp(`^${name}`, 'u') })
    .click();
  await expect(page.locator('.stream-title')).toHaveText(name);
  await expect(page.locator('li[data-entry-id] .bubble').first()).toBeVisible();
}

/** Screenshots of the top and the end of the list (SHOTS_DIR only). */
async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['SHOTS_DIR'];
  if (!dir) return;
  const scroll = (top: boolean) =>
    page.evaluate((toTop) => {
      for (const element of [
        document.scrollingElement!,
        ...document.querySelectorAll('.stream-scroll'),
      ])
        element.scrollTop = toTop ? 0 : element.scrollHeight;
    }, top);
  await scroll(true);
  await page.screenshot({ path: `${dir}/${name}-top.png` });
  await scroll(false);
  await page.screenshot({ path: `${dir}/${name}-end.png` });
}

const row = (page: Page, id: string) =>
  page.locator(`li[data-entry-id="${id}"]`);

/**
 * Geometry of one item bubble: the check, the name, the price chip, link
 * chips and every word, with the pairs that overlap (none allowed).
 */
async function layout(item: Locator) {
  return item.evaluate((li) => {
    const rect = (element: Element | null) => {
      if (!element) return null;
      const r = element.getBoundingClientRect();
      return { x: r.x, y: r.y, right: r.right, bottom: r.bottom };
    };
    const bubble = li.querySelector('.bubble')!;
    const parts: { name: string; r: NonNullable<ReturnType<typeof rect>> }[] =
      [];
    const add = (name: string, element: Element | null) => {
      const r = rect(element);
      if (r && r.right > r.x) parts.push({ name, r });
    };
    add('check', li.querySelector('.check-target'));
    // ⋮ and the handle (hover devices; selection mode on touch): only where
    // they are shown, i.e. take taps.
    li.querySelectorAll('.bubble > .row-tools > button').forEach((button) => {
      if (getComputedStyle(button).pointerEvents !== 'none')
        add(
          button.classList.contains('menu-trigger') ? 'menu' : 'handle',
          button,
        );
    });
    add('toggle', li.querySelector('.bubble > .select-toggle'));
    // The visible name text (its box has 8 px bottom padding; the
    // screen-reader prefix „von “ is a separate, clipped span).
    const nameText = li.querySelector('.creator-name, .own-name')?.lastChild;
    if (nameText) {
      const range = document.createRange();
      range.selectNodeContents(nameText);
      const r = range.getBoundingClientRect();
      const clip = nameText.parentElement!.getBoundingClientRect();
      parts.push({
        name: 'name',
        r: {
          x: Math.max(r.left, clip.left),
          y: r.top,
          right: Math.min(r.right, clip.right),
          bottom: r.bottom,
        },
      });
    }
    add('price', li.querySelector('.price-chip'));
    add('preview', li.querySelector('.entry-preview'));
    li.querySelectorAll('.entry-link').forEach((link, i) =>
      add(`link${i}`, link),
    );
    const walker = document.createTreeWalker(
      li.querySelector('.entry-text')!,
      NodeFilter.SHOW_TEXT,
    );
    let words = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      for (const word of node.textContent!.matchAll(/\S+/gu)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        // Compact URLs are clipped with an ellipsis: only the visible part.
        const clip = node.parentElement?.closest('.link-text');
        const bounds = clip?.getBoundingClientRect();
        for (const r of range.getClientRects()) {
          const x = bounds ? Math.max(r.left, bounds.left) : r.left;
          const right = bounds ? Math.min(r.right, bounds.right) : r.right;
          if (right > x)
            parts.push({
              name: `word${words++}`,
              r: { x, y: r.top, right, bottom: r.bottom },
            });
        }
      }
    const hits: string[] = [];
    for (let i = 0; i < parts.length; i++)
      for (let j = i + 1; j < parts.length; j++) {
        const a = parts[i]!;
        const b = parts[j]!;
        if (a.name.startsWith('word') && b.name.startsWith('word')) continue;
        if (
          a.r.x < b.r.right - 0.5 &&
          b.r.x < a.r.right - 0.5 &&
          a.r.y < b.r.bottom - 0.5 &&
          b.r.y < a.r.bottom - 0.5
        )
          hits.push(`${a.name}×${b.name}`);
      }
    const find = (name: string) => parts.find((p) => p.name === name)?.r;
    const tail = getComputedStyle(bubble, '::after');
    return {
      bubble: rect(bubble)!,
      content: rect(li.querySelector('.entry-content'))!,
      check: find('check'),
      // The visible check glyph: ring (open) or tick (done).
      glyph: rect(
        [...li.querySelectorAll('.check-ring, .check-tick')].find(
          (element) => getComputedStyle(element).display !== 'none',
        ) ?? null,
      ),
      tail: {
        side:
          tail.right === '-7px'
            ? 'right'
            : tail.left === '-7px'
              ? 'left'
              : null,
        color: tail.backgroundColor,
      },
      name: find('name'),
      words,
      hits,
      background: getComputedStyle(bubble).backgroundColor,
    };
  });
}

/** The check: 44 × 44 at the top right corner of the bubble. */
function expectCheckTopRight(
  id: string,
  geometry: Awaited<ReturnType<typeof layout>>,
) {
  const { check, bubble } = geometry;
  expect(check, id).toBeTruthy();
  expect(check!.right - check!.x, id).toBeGreaterThanOrEqual(44);
  expect(check!.bottom - check!.y, id).toBeGreaterThanOrEqual(44);
  expect(Math.abs(check!.y - bubble.y), `${id}: check top`).toBeLessThan(1);
  expect(
    Math.abs(check!.right - bubble.right),
    `${id}: check right`,
  ).toBeLessThan(1);
}

/**
 * #239: the own name is the bottom line of the bubble, its text ends at the
 * right edge of the check glyph (ring or tick, 14 px in from the bubble
 * edge) and lies entirely below the 44 × 44 check.
 */
function expectOwnNameUnderCheck(
  id: string,
  geometry: Awaited<ReturnType<typeof layout>>,
) {
  const { name, check, glyph, bubble } = geometry;
  expect(name && check && glyph, id).toBeTruthy();
  expect(Math.abs(name!.right - glyph!.right), `${id}: name end`).toBeLessThan(
    2,
  );
  expect(Math.abs(name!.right - (bubble.right - 14)), id).toBeLessThan(1);
  expect(name!.x, `${id}: never left of the text`).toBeGreaterThanOrEqual(
    bubble.x + 14 - 0.5,
  );
  expect(name!.y, `${id}: below the check`).toBeGreaterThanOrEqual(
    check!.bottom - 0.5,
  );
  // The last line of the bubble.
  expect(bubble.bottom - name!.bottom, id).toBeLessThan(10);
}

const SHARED_ITEMS = sharedEntries
  .filter((entry) => entry.type === 'item')
  .map((entry) => entry.entryId);
const OWN = ['mine', 'mineDone', 'long', 'links'];
const FOREIGN = ['theirs', 'theirsDone', 'ben', 'benDone', 'theirLinks'];

for (const touch of [false, true])
  test.describe(touch ? 'touch' : 'mouse', () => {
    test.use(touch ? { hasTouch: true, isMobile: true } : {});
    for (const width of touch ? [320, 390] : [320, 390, 1200]) {
      const tag = `${width}${touch ? '-touch' : ''}`;

      test(`shared stream: own name bottom right, foreign bottom left, check top right, no overlap at ${tag}`, async ({
        page,
      }) => {
        await setup(page, width);
        await open(page, 'Einkauf');
        await expect(row(page, 'theirs')).toHaveClass(/\bforeign\b/u);
        const own = await tokenColor(page, '--bubble-own');
        const done = await tokenColor(page, '--bubble-done');
        const foreign = await tokenColor(page, '--bubble-foreign');
        const foreignDone = await tokenColor(page, '--bubble-foreign-done');
        expect(new Set([own, done, foreign, foreignDone]).size).toBe(4);
        for (const id of SHARED_ITEMS) {
          const item = row(page, id);
          await item.scrollIntoViewIfNeeded();
          const geometry = await layout(item);
          expect(geometry.hits, `${id} at ${tag}`).toEqual([]);
          expect(geometry.words, id).toBeGreaterThan(0);
          expectCheckTopRight(id, geometry);
          const { name, bubble, content } = geometry;
          expect(name, `${id}: name`).toBeTruthy();
          expect(bubble.bottom - name!.bottom, id).toBeGreaterThanOrEqual(0);
          const isDone = id.toLowerCase().includes('done');
          if (OWN.includes(id)) {
            await expect(item).toHaveClass(/\bown-named\b/u);
            await expect(item.locator('.own-name')).toHaveText('nils');
            expectOwnNameUnderCheck(id, geometry);
            expect(geometry.background, id).toBe(isDone ? done : own);
            // #245: the tail has the colour of its bubble.
            expect(geometry.tail, id).toEqual({
              side: 'right',
              color: geometry.background,
            });
          } else {
            expect(FOREIGN).toContain(id);
            await expect(item).toHaveClass(/\bforeign\b/u);
            await expect(item).not.toHaveClass(/\bown-named\b/u);
            // Bottom row of the text (above link chips, if any).
            if (!['links', 'theirLinks'].includes(id))
              expect(bubble.bottom - name!.bottom, id).toBeLessThan(10);
            expect(Math.abs(name!.x - content.x), id).toBeLessThan(1);
            expect(geometry.background, id).toBe(
              isDone ? foreignDone : foreign,
            );
            expect(geometry.tail, id).toEqual({
              side: 'left',
              color: geometry.background,
            });
          }
        }
        // Screen readers: the own name is hidden and describes nothing.
        const mine = row(page, 'mine');
        await expect(mine.locator('.own-name')).toHaveAttribute(
          'aria-hidden',
          'true',
        );
        await expect(mine.getByRole('checkbox')).toHaveAccessibleName('Milch');
        await expect(mine.getByRole('checkbox')).toHaveAccessibleDescription(
          '',
        );
        await expect(
          row(page, 'theirs').getByRole('checkbox'),
        ).toHaveAccessibleDescription('von Anna');
        // The long name ends with an ellipsis and stays in its column (cut
        // at 320 px with the hover reserve of mouse devices).
        const cut = await row(page, 'ben')
          .locator('.creator-name')
          .evaluate(
            (element) =>
              element.scrollWidth > element.clientWidth &&
              getComputedStyle(element).textOverflow === 'ellipsis',
          );
        if (width === 320 && !touch) expect(cut).toBe(true);
        // Headings stay chips without names.
        await expect(row(page, 'head').locator('.own-name')).toHaveCount(0);
        await shot(page, `shared-${tag}`);
      });

      test(`private stream: no names, own colours, check top right at ${tag}`, async ({
        page,
      }) => {
        await setup(page, width);
        await open(page, 'Privat');
        await expect(page.locator('.own-name, .creator-name')).toHaveCount(0);
        await expect(page.locator('li.foreign, li.own-named')).toHaveCount(0);
        const own = await tokenColor(page, '--bubble-own');
        const done = await tokenColor(page, '--bubble-done');
        for (const entry of privateEntries) {
          const item = row(page, entry.entryId);
          await item.scrollIntoViewIfNeeded();
          const geometry = await layout(item);
          expect(geometry.hits, `${entry.entryId} at ${tag}`).toEqual([]);
          expectCheckTopRight(entry.entryId, geometry);
          expect(geometry.background).toBe(entry.content.checked ? done : own);
        }
        await shot(page, `private-${tag}`);
      });

      test(`long own name: ellipsis to the left, never under text, chips, ⋮, handle or toggle at ${tag}`, async ({
        page,
      }) => {
        await setup(page, width, undefined, WIDE_NAME);
        await open(page, 'Einkauf');
        const check = async (mode: string) => {
          for (const id of OWN) {
            const item = row(page, id);
            await item.scrollIntoViewIfNeeded();
            const geometry = await layout(item);
            expect(geometry.hits, `${id} ${mode} at ${tag}`).toEqual([]);
            if (mode === 'selecting') expect(geometry.check, id).toBeFalsy();
            else expectOwnNameUnderCheck(id, geometry);
            await expect(item.locator('.own-name')).toHaveText(WIDE_NAME);
            // 32 wide glyphs overflow the phone bubbles (320/390 px): cut
            // with an ellipsis, the visible text starts at the content edge
            // (14 px), never further left. 1200 px has room for all of it.
            const cut = await item.locator('.own-name').evaluate((element) => ({
              overflows: element.scrollWidth > element.clientWidth,
              ellipsis: getComputedStyle(element).textOverflow === 'ellipsis',
            }));
            expect(cut, `${id}: name cut`).toEqual({
              overflows: width < 1200,
              ellipsis: true,
            });
            expect(geometry.name!.x, id).toBeGreaterThanOrEqual(
              geometry.bubble.x + 14 - 0.5,
            );
            // Every visible control lies above the name line.
            const controls = await item.evaluate((li) =>
              [
                ...li.querySelectorAll(
                  '.bubble > .row-tools > button, .bubble > .select-toggle, .bubble > .check-target',
                ),
              ]
                .filter((e) => getComputedStyle(e).pointerEvents !== 'none')
                .map((e) => e.getBoundingClientRect().bottom),
            );
            expect(controls.length, id).toBeGreaterThan(0);
            for (const bottom of controls)
              expect(
                bottom,
                `${id}: control above the name`,
              ).toBeLessThanOrEqual(geometry.name!.y + 0.5);
          }
        };
        await check('normal');
        // One line: no wrapping.
        await expect(row(page, 'mine').locator('.own-name')).toHaveCSS(
          'white-space',
          'nowrap',
        );
        await shot(page, `long-own-${tag}`);
        // Selection mode (long press): toggle and handle above the name.
        await longPress(page, 'mine');
        await expect(page.locator('ul.selecting')).toHaveCount(1);
        await check('selecting');
        await shot(page, `long-own-selecting-${tag}`);
      });
    }
  });

/**
 * Points on the own name line of a bubble: left of the name and on the name
 * itself (vertical centre of the name text).
 */
async function nameLine(item: Locator) {
  await item.scrollIntoViewIfNeeded();
  const { name, bubble } = await layout(item);
  expect(name).toBeTruthy();
  const y = (name!.y + name!.bottom) / 2;
  return { left: { x: bubble.x + 20, y }, onName: { x: name!.x + 4, y } };
}

for (const touch of [true, false])
  test.describe(touch ? 'touch' : 'mouse', () => {
    test.use(touch ? { hasTouch: true, isMobile: true } : {});
    for (const width of touch ? [320, 390] : [1200]) {
      const tag = `${width}${touch ? '-touch' : ''}`;

      test(`own name line: tap and long press act like the text, no dead band at ${tag}`, async ({
        page,
      }) => {
        await setup(page, width);
        await open(page, 'Einkauf');
        const tap = async (point: { x: number; y: number }) => {
          if (touch) await page.touchscreen.tap(point.x, point.y);
          else await page.mouse.click(point.x, point.y);
        };
        // Every point of the name line belongs to the text button, except
        // the link chips (their own targets) and the visible controls.
        for (const id of OWN) {
          const item = row(page, id);
          await item.scrollIntoViewIfNeeded();
          // #252's floating jump intentionally overlays bubbles at the bottom.
          // Test the name's own hit surface away from that separate control,
          // rather than requiring click-through through the jump button.
          await item.evaluate((li) =>
            li.scrollIntoView({ block: 'center', behavior: 'instant' }),
          );
          const misses = await item.evaluate((li) => {
            const bubble = li.querySelector('.bubble')!.getBoundingClientRect();
            const text = li.querySelector('.own-name')!.lastChild!;
            const range = document.createRange();
            range.selectNodeContents(text);
            const name = range.getBoundingClientRect();
            const found: string[] = [];
            for (const y of [name.top + 1, (name.top + name.bottom) / 2])
              for (let x = bubble.left + 2; x < bubble.right - 2; x += 4) {
                const hit = document.elementFromPoint(x, y);
                const ok =
                  hit?.closest('.text-action') ===
                    li.querySelector('.text-action') ||
                  hit?.closest(
                    '.entry-link, .row-tools > button, .select-toggle, .check-target',
                  );
                if (!ok) found.push(`${Math.round(x)},${Math.round(y)}`);
              }
            // Bottom band of the bubble below the last content.
            for (let x = bubble.left + 2; x < bubble.right - 2; x += 4) {
              const hit = document.elementFromPoint(x, bubble.bottom - 3);
              if (
                hit?.closest('.text-action') !==
                li.querySelector('.text-action')
              )
                found.push(`${Math.round(x)},bottom`);
            }
            return found;
          });
          expect(misses, `${id}: dead points on the name line`).toEqual([]);
        }
        // Link chips stay their own targets on the line above the name.
        const chip = row(page, 'links').locator('.entry-link').first();
        await chip.scrollIntoViewIfNeeded();
        expect(
          await chip.evaluate((a) => {
            const r = a.getBoundingClientRect();
            return (
              document
                .elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
                ?.closest('.entry-link') === a
            );
          }),
        ).toBe(true);

        // A tap on the name line opens the editor like a tap on the text.
        for (const where of ['left', 'onName'] as const) {
          const point = (await nameLine(row(page, 'mine')))[where];
          await tap(point);
          await expect(page.locator('dialog.edit-dialog textarea')).toHaveValue(
            'Milch',
          );
          await page.keyboard.press('Escape');
          await expect(page.locator('dialog.edit-dialog')).not.toBeVisible();
        }

        // A long press on the name line starts the selection with that item.
        const point = (await nameLine(row(page, 'mine'))).left;
        if (touch) {
          const cdp = await page.context().newCDPSession(page);
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [point],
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
        } else {
          await page.mouse.move(point.x, point.y);
          await page.mouse.down();
          await expect(page.locator('.selection-bar')).toBeVisible();
          await page.mouse.up();
        }
        await expect(row(page, 'mine')).toHaveClass(/\bselected\b/u);
        await expect(page.locator('dialog.edit-dialog')).not.toBeVisible();
        // In selection mode a tap on the name line toggles like on the text.
        const done = row(page, 'mineDone');
        await tap((await nameLine(done)).left);
        await expect(done).toHaveClass(/\bselected\b/u);
        await tap((await nameLine(done)).onName);
        await expect(done).not.toHaveClass(/\bselected\b/u);
        await expect(row(page, 'mine')).toHaveClass(/\bselected\b/u);
      });
    }
  });

test('shared stream in every accent colour at 390px', async ({ page }) => {
  for (const color of ACCENT_COLORS) {
    await setup(page, 390, color.id);
    await open(page, 'Einkauf');
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.dataset['accent']),
      )
      .toBe(color.id);
    await expect(row(page, 'theirs').locator('.bubble')).toHaveCSS(
      'background-color',
      await tokenColor(page, '--bubble-foreign'),
    );
    await expect(row(page, 'theirsDone').locator('.bubble')).toHaveCSS(
      'background-color',
      await tokenColor(page, '--bubble-foreign-done'),
    );
    await shot(page, `accent-${color.id}-390`);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
});

test('selection, focus and hover stay visible on foreign bubbles', async ({
  page,
}) => {
  await setup(page, 1200);
  await open(page, 'Einkauf');
  const theirs = row(page, 'theirs');
  await theirs.locator('.entry-text').hover();
  await theirs.locator('.menu-trigger').click();
  await theirs.getByRole('button', { name: 'Auswählen', exact: true }).click();
  await expect(theirs).toHaveClass(/\bselected\b/u);
  const accent = await tokenColor(page, '--accent');
  await expect(theirs.locator('.bubble')).toHaveCSS('outline-color', accent);
  await expect(theirs.locator('.bubble')).toHaveCSS('outline-width', '2px');
  await shot(page, 'foreign-selected-1200');
  await page.getByRole('button', { name: 'Auswahl beenden' }).click();
  // Keyboard focus on the check of a foreign bubble: the focus ring.
  const check = theirs.getByRole('checkbox');
  await check.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(check).toBeFocused();
  await expect(theirs.locator('.check-target')).toHaveCSS(
    'outline-color',
    accent,
  );
});
