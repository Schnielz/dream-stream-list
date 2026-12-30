import { expect, test, type Locator, type Page } from '@playwright/test';
import { ACCENT_COLORS } from '../apps/web/src/app/accent.js';
import { tokenColor } from './theme.js';

/**
 * #237/#420, mocked API: in shared streams own entries sit right in the
 * tinted tone and foreign ones left as cards, the author's name once above
 * each foreign run; the check is always top right, bubbles have no tail and
 * the own name is not shown. A shared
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
    add('author', li.querySelector('.run-author'));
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
    return {
      list: rect(li.parentElement)!,
      bubble: rect(bubble)!,
      content: rect(li.querySelector('.entry-content'))!,
      check: find('check'),
      tail: getComputedStyle(bubble, '::after').content,
      words,
      hits,
      background: getComputedStyle(bubble).backgroundColor,
    };
  });
}

/** #237/#420: the check sits 44 × 44, 2 px inside the top right corner. */
function expectCheckTopRight(
  id: string,
  geometry: Awaited<ReturnType<typeof layout>>,
) {
  const { check, bubble } = geometry;
  expect(check, id).toBeTruthy();
  expect(check!.right - check!.x, id).toBeGreaterThanOrEqual(44);
  expect(check!.bottom - check!.y, id).toBeGreaterThanOrEqual(44);
  expect(Math.abs(check!.y - bubble.y - 2), `${id}: check top`).toBeLessThan(1);
  expect(
    Math.abs(bubble.right - check!.right - 2),
    `${id}: check right`,
  ).toBeLessThan(1);
}

const SHARED_ITEMS = sharedEntries
  .filter((entry) => entry.type === 'item')
  .map((entry) => entry.entryId);
const OWN = ['mine', 'mineDone', 'long', 'links'];
/** First entry of each foreign run: the name stands above these only. */
const RUN_STARTS: Record<string, string> = {
  theirs: 'Anna',
  theirsDone: 'Anna',
  ben: LONG_NAME,
  theirLinks: 'Anna',
};

for (const touch of [false, true])
  test.describe(touch ? 'touch' : 'mouse', () => {
    test.use(touch ? { hasTouch: true, isMobile: true } : {});
    for (const width of touch ? [320, 390] : [320, 390, 1200]) {
      const tag = `${width}${touch ? '-touch' : ''}`;

      test(`shared stream: own right and tinted, foreign left with the author once per run, no overlap at ${tag}`, async ({
        page,
      }) => {
        await setup(page, width);
        await open(page, 'Einkauf');
        await expect(row(page, 'theirs')).toHaveClass(/\bforeign\b/u);
        const open_ = await tokenColor(page, '--bubble-open');
        const done = await tokenColor(page, '--bubble-done');
        const own = await tokenColor(page, '--bubble-own');
        const ownDone = await tokenColor(page, '--bubble-own-done');
        expect(new Set([open_, done, own, ownDone]).size).toBe(4);
        await expect(page.locator('.own-name')).toHaveCount(0);
        const share = width > 600 ? 0.74 : 0.88;
        for (const id of SHARED_ITEMS) {
          const item = row(page, id);
          await item.scrollIntoViewIfNeeded();
          const geometry = await layout(item);
          expect(geometry.hits, `${id} at ${tag}`).toEqual([]);
          expect(geometry.words, id).toBeGreaterThan(0);
          expectCheckTopRight(id, geometry);
          const { bubble, list } = geometry;
          expect(geometry.tail, id).toBe('none');
          expect(
            (bubble.right - bubble.x) / (list.right - list.x),
            `${id}: width`,
          ).toBeCloseTo(share, 1);
          const isDone = id.toLowerCase().includes('done');
          if (OWN.includes(id)) {
            await expect(item).toHaveClass(/\bown-named\b/u);
            expect(Math.abs(list.right - bubble.right), id).toBeLessThan(1);
            expect(geometry.background, id).toBe(isDone ? ownDone : own);
            await expect(item.locator('.run-author')).toHaveCount(0);
          } else {
            await expect(item).toHaveClass(/\bforeign\b/u);
            await expect(item).not.toHaveClass(/\bown-named\b/u);
            expect(Math.abs(bubble.x - list.x), id).toBeLessThan(1);
            expect(geometry.background, id).toBe(isDone ? done : open_);
            await expect(item.locator('.run-author')).toHaveCount(
              RUN_STARTS[id] ? 1 : 0,
            );
            if (RUN_STARTS[id])
              await expect(item.locator('.run-author')).toHaveText(
                RUN_STARTS[id]!,
              );
          }
        }
        // Screen readers: each foreign entry names its creator itself.
        await expect(
          row(page, 'mine').getByRole('checkbox'),
        ).toHaveAccessibleName('Milch');
        await expect(
          row(page, 'mine').getByRole('checkbox'),
        ).toHaveAccessibleDescription('');
        await expect(
          row(page, 'theirs').getByRole('checkbox'),
        ).toHaveAccessibleDescription('von Anna');
        await expect(
          row(page, 'benDone').getByRole('checkbox'),
        ).toHaveAccessibleDescription(`von ${LONG_NAME}`);
        // Headings stay centred chips without side.
        await expect(row(page, 'head')).not.toHaveClass(/own-named|foreign/u);
        await shot(page, `shared-${tag}`);
      });

      test(`private stream: full width cards, no names, check top right at ${tag}`, async ({
        page,
      }) => {
        await setup(page, width);
        await open(page, 'Privat');
        await expect(page.locator('.run-author, .creator-name')).toHaveCount(0);
        await expect(page.locator('li.foreign, li.own-named')).toHaveCount(0);
        const open_ = await tokenColor(page, '--bubble-open');
        const done = await tokenColor(page, '--bubble-done');
        for (const entry of privateEntries) {
          const item = row(page, entry.entryId);
          await item.scrollIntoViewIfNeeded();
          const geometry = await layout(item);
          expect(geometry.hits, `${entry.entryId} at ${tag}`).toEqual([]);
          expectCheckTopRight(entry.entryId, geometry);
          expect(geometry.bubble.right - geometry.bubble.x).toBeCloseTo(
            geometry.list.right - geometry.list.x,
            0,
          );
          expect(geometry.background).toBe(
            entry.content.checked ? done : open_,
          );
        }
        await shot(page, `private-${tag}`);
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
      await tokenColor(page, '--bubble-open'),
    );
    await expect(row(page, 'mine').locator('.bubble')).toHaveCSS(
      'background-color',
      await tokenColor(page, '--bubble-own'),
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
