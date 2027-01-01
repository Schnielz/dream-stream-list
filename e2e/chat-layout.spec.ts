import { expect, test, type Page } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';
import { composerAction } from './helpers/composer.js';

/** #420 (ADR-45): the chat layout and the backgrounds per stream. */
test.use({ serviceWorkers: 'allow', actionTimeout: 10_000 });

const MOTIFS = [
  'Ruhig',
  'Verlauf',
  'Punkte',
  'Wellen',
  'Linien',
  'Blätter',
  'Sterne',
] as const;

/** „Einkauf“ is shared and owned; „Garten“ is someone else's, read only. */
async function mockServer(page: Page, only?: 'home') {
  const network = { down: false };
  const stream = (streamId: string, name: string, role: string) => ({
    streamId,
    name,
    createdAt: '2026-11-01T00:00:00Z',
    lastActivityAt:
      streamId === 'home' ? '2026-11-12T08:00:00Z' : '2026-11-11T08:00:00Z',
    role,
    revision: '1',
    orderRevision: '1',
  });
  const streams = [
    stream('home', 'Einkauf', 'owner'),
    stream('work', 'Garten', 'viewer'),
    stream('old', 'Alt', 'owner'),
  ].slice(0, only ? 1 : 3);
  const entry = (
    streamId: string,
    entryId: string,
    text: string,
    checked = false,
  ) => ({
    entryId,
    streamId,
    type: 'item',
    createdAt: '2026-11-10T08:00:00Z',
    content: { text, checked },
  });
  const pageOf = (id: string) => {
    const entries = [
      entry(id, `${id}-mine`, 'Milch'),
      entry(id, `${id}-theirs`, 'Brot vom Bäcker'),
      entry(id, `${id}-done`, 'Eier', true),
    ];
    const order = entries.map((e) => e.entryId);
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
        order.map((e) => [
          e,
          e.endsWith('theirs')
            ? { self: false, name: 'Anna' }
            : { self: true, name: 'kim' },
        ]),
      ),
    };
  };
  await page.route('**/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    // Routed requests bypass Chromium's offline emulation; fail them here.
    if (network.down) return route.abort('internetdisconnected');
    if (path === '/v1/auth/session')
      return route.fulfill({
        json: {
          accountId: 'a',
          username: 'kim',
          defaultStreamId: 'home',
          authenticationGeneration: '1',
          sessionExpiresAt: '2030-01-01T00:00:00Z',
        },
      });
    if (path === '/v1/streams') return route.fulfill({ json: { streams } });
    if (path === '/v1/archived-streams')
      return route.fulfill({ json: { streamIds: only ? [] : ['old'] } });
    if (path === '/v1/hidden-open-counts')
      return route.fulfill({ json: { streamIds: [] } });
    if (path === '/v1/pinned-streams')
      return route.fulfill({ json: { streamIds: [] } });
    if (path === '/v1/sharing')
      return route.fulfill({
        json: {
          streams: [
            { streamId: 'home', ownerName: 'kim', members: ['Anna'] },
            { streamId: 'work', ownerName: 'Anna', members: ['kim'] },
          ],
        },
      });
    const read = /^\/v1\/streams\/(\w+)\/(?:scoped-)?entries$/u.exec(path);
    if (read) return route.fulfill({ json: pageOf(read[1]!) });
    return route.fulfill({
      status: 404,
      json: { error: { code: 'NOT_FOUND', message: 'Not found.' } },
    });
  });
  return network;
}

async function openStream(page: Page, name: string) {
  await page
    .getByRole('list', { name: 'Streams' })
    .getByRole('button', { name: new RegExp(`^${name}`, 'u') })
    .click();
  await expect(page.locator('.stream-title')).toHaveText(name);
  await expect(page.locator('li[data-entry-id]').first()).toBeVisible();
}

const back = (page: Page) =>
  page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
const motif = (page: Page) => page.locator('.chat-background');

async function chooseBackground(page: Page, stream: string, name: string) {
  await page
    .getByRole('button', { name: `Stream bearbeiten: ${stream}` })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Stream bearbeiten' });
  const group = dialog.getByRole('group', { name: 'Hintergrund' });
  await group.getByRole('radio', { name, exact: true }).check();
  await expect(group.getByRole('radio', { name, exact: true })).toBeChecked();
  await dialog.getByRole('button', { name: 'Schließen' }).click();
  await expect(dialog).toBeHidden();
}

const noSidewaysScroll = async (page: Page) =>
  expect(
    await page.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll('main, .chat *')]
        .filter((e) => e === document.documentElement || e.tagName === 'MAIN')
        .every((e) => e.scrollWidth <= e.clientWidth),
    ),
  ).toBe(true);

test('archive toggle stays beside the search field and works', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await mockServer(page);
  await page.goto('/');
  const toggle = page.getByRole('button', { name: 'Archiv', exact: true });
  await expect(toggle).toBeVisible();
  const search = page.getByRole('searchbox');
  const [a, b] = [(await search.boundingBox())!, (await toggle.boundingBox())!];
  expect(Math.abs(a.y - b.y)).toBeLessThan(2);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByRole('button', { name: /^Alt/u }).first(),
  ).toBeVisible();
  await toggle.click();
  await expect(
    page.getByRole('button', { name: /^Einkauf/u }).first(),
  ).toBeVisible();
});

test('rows show the last entry and the open count, also offline', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const network = await mockServer(page);
  await page.route('**/v1/stream-previews', (route) =>
    network.down
      ? route.abort('internetdisconnected')
      : route.fulfill({
          json: {
            previews: [
              {
                streamId: 'home',
                openCount: 128,
                last: {
                  text: 'Kartoffeln, festkochend, und noch vieles mehr vom Markt',
                  by: 'Anna',
                },
              },
              { streamId: 'work', openCount: 0, last: null },
            ],
          },
        }),
  );
  await page.goto('/');
  const row = page
    .getByRole('list', { name: 'Streams' })
    .getByRole('button', { name: /^Einkauf/u });
  await expect(row).toContainText('Anna: Kartoffeln');
  await expect(row).toContainText('128 offen');
  await expect(page.locator('app-stream-list .count')).toHaveCount(1);
  await noSidewaysScroll(page);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  network.down = true;
  await page.reload();
  await expect(row).toContainText('Anna: Kartoffeln');
  await expect(row).toContainText('128 offen');
});

test('search fields are flat and show their focus', async ({ page }) => {
  await mockServer(page);
  await page.goto('/');
  const look = (selector: string) =>
    page.locator(selector).evaluate((element) => {
      const style = getComputedStyle(element);
      return { border: style.borderTopColor, fill: style.backgroundColor };
    });
  const clear = 'rgba(0, 0, 0, 0)';
  const field = page.locator('app-stream-list .search input');
  await expect(field).toBeVisible();
  const overview = await look('app-stream-list .search input');
  expect(overview.border).toBe(clear);
  expect(overview.fill).not.toBe(clear);
  expect(await look('.archive-toggle')).toEqual(overview);
  await field.focus();
  await expect(field).not.toHaveCSS('border-top-color', clear);

  await openStream(page, 'Einkauf');
  await page.getByRole('button', { name: 'Suche öffnen' }).click();
  const inStream = page.locator('.search-bar');
  await expect(inStream.getByRole('searchbox')).toBeFocused();
  await expect(inStream).not.toHaveCSS('border-top-color', clear);
  await inStream.getByRole('searchbox').blur();
  await expect(inStream).toHaveCSS('border-top-color', clear);
  expect(await look('.search-bar')).toEqual(overview);
});

test('the pin of a shared stream sits beside the shared icon', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await mockServer(page);
  await page.route('**/v1/pinned-streams', (route) =>
    route.fulfill({ json: { streamIds: ['home'] } }),
  );
  await page.goto('/');
  const icon = page.locator(
    'app-stream-list [data-testid="shared-marker"] svg',
  );
  const pin = page.locator('.pin-marker svg');
  const [a, b] = [
    (await icon.first().boundingBox())!,
    (await pin.boundingBox())!,
  ];
  expect(b.x).toBeGreaterThanOrEqual(a.x + a.width);
});

test('the eye hides and shows checked entries', async ({ page }) => {
  await mockServer(page);
  await page.goto('/');
  await openStream(page, 'Einkauf');
  const eye = page.getByRole('checkbox', { name: 'Abgehakte anzeigen' });
  await expect(page.getByText('Eier')).toBeVisible();
  await eye.uncheck();
  await expect(page.getByText('Eier')).toHaveCount(0);
  await eye.check();
  await expect(page.getByText('Eier')).toBeVisible();
});

test('the + menu offers heading and images, closes and gives the focus back', async ({
  page,
}) => {
  await mockServer(page);
  await page.goto('/');
  await openStream(page, 'Einkauf');
  const more = page.getByRole('button', { name: 'Mehr hinzufügen' });
  const menu = page.locator('.composer-menu');
  const input = page.getByRole('textbox', { name: 'Neuer Eintrag' });
  await expect(menu).toBeHidden();
  // A tap keeps the field focused (the phone keyboard stays open).
  await input.focus();
  await more.click();
  await expect(menu).toBeVisible();
  await expect(input).toBeFocused();
  await page.mouse.click(2, 2);
  await expect(menu).toBeHidden();
  // Keyboard: focus moves in and returns on Escape.
  await more.press('Enter');
  await expect(
    menu.getByRole('button', { name: 'Überschrift hinzufügen' }),
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
  await (await composerAction(page, 'Überschrift hinzufügen')).click();
  await expect(menu).toBeHidden();
  await expect(
    page.getByRole('textbox', { name: 'Neue Überschrift' }),
  ).toBeFocused();
  await page.getByRole('button', { name: 'Zurück zum Listeneintrag' }).click();
  await expect(input).toBeVisible();
  await (await composerAction(page, 'Bilder auswählen')).click();
  await expect(
    page.getByRole('dialog', { name: 'Bilder auswählen' }),
  ).toBeVisible();
});

for (const width of [390, 1280]) {
  test(`shared stream: own right, foreign left at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await mockServer(page);
    await page.goto('/');
    await openStream(page, 'Einkauf');
    const box = async (selector: string) =>
      (await page.locator(selector).boundingBox())!;
    const list = await box('ul.shared');
    const mine = await box('li[data-entry-id="home-mine"] .bubble');
    const theirs = await box('li[data-entry-id="home-theirs"] .bubble');
    expect(mine.x + mine.width).toBeCloseTo(list.x + list.width, 0);
    expect(theirs.x).toBeCloseTo(list.x, 0);
    expect(mine.width / list.width).toBeCloseTo(width > 600 ? 0.74 : 0.88, 1);
  });
}

for (const width of [320, 390, 768, 1280]) {
  test(`no sideways scrolling in overview and stream at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await mockServer(page);
    await page.goto('/');
    await expect(
      page.getByRole('button', { name: /^Einkauf/u }).first(),
    ).toBeVisible();
    await noSidewaysScroll(page);
    await openStream(page, 'Einkauf');
    await noSidewaysScroll(page);
    await page
      .getByRole('button', { name: 'Stream bearbeiten: Einkauf' })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Stream bearbeiten' });
    const tiles = dialog.locator('app-background-picker label');
    await expect(tiles).toHaveCount(MOTIFS.length);
    for (const tile of await tiles.all())
      expect((await tile.boundingBox())!.height).toBeGreaterThanOrEqual(64);
    expect(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(
      true,
    );
  });
}

test('each stream keeps its own background, also for a viewer, after reload and offline', async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 800 });
  const network = await mockServer(page);
  await page.goto('/');
  await openStream(page, 'Einkauf');
  await expect(motif(page)).toHaveClass(/motif-ruhig/u);
  await chooseBackground(page, 'Einkauf', 'Punkte');
  await expect(motif(page)).toHaveClass(/motif-punkte/u);
  await expect(motif(page)).toHaveCSS('pointer-events', 'none');
  await expect(motif(page)).toHaveAttribute('aria-hidden', 'true');
  await back(page);
  await expect(motif(page)).toHaveCount(0);
  await openStream(page, 'Garten');
  await expect(motif(page)).toHaveClass(/motif-ruhig/u);
  await chooseBackground(page, 'Garten', 'Wellen');
  await expect(motif(page)).toHaveClass(/motif-wellen/u);
  await back(page);
  await openStream(page, 'Einkauf');
  await expect(motif(page)).toHaveClass(/motif-punkte/u);
  expect(
    await page.evaluate(() => localStorage.getItem('dsl.background.v1')),
  ).toBe('{"home":"punkte","work":"wellen"}');

  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), {
      timeout: 40_000,
    })
    .toBe(true);
  await openStream(page, 'Garten');
  await expect(motif(page)).toHaveClass(/motif-wellen/u);
  await page.waitForLoadState('networkidle');

  await context.setOffline(true);
  network.down = true;
  await page.reload();
  await openStream(page, 'Garten');
  await expect(motif(page)).toHaveClass(/motif-wellen/u);
  // The motif files come from the service worker.
  expect(
    await page.evaluate(async () => {
      const response = await fetch('/backgrounds/sterne.svg');
      return response.ok && (await response.text()).startsWith('<svg');
    }),
  ).toBe(true);
  // Choosing works offline as well.
  await chooseBackground(page, 'Garten', 'Sterne');
  await expect(motif(page)).toHaveClass(/motif-sterne/u);
});

test('a malformed stored value falls back to the plain background', async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem('dsl.background.v1', '{"home":'),
  );
  await mockServer(page, 'home');
  await page.goto('/');
  await openOnlyStream(page);
  await expect(motif(page)).toHaveClass(/motif-ruhig/u);
});

test('a choice made in another tab applies here', async ({ page }) => {
  await mockServer(page, 'home');
  await page.goto('/');
  await openOnlyStream(page);
  const other = await page.context().newPage();
  await mockServer(other, 'home');
  await other.goto('/');
  await other.evaluate(() =>
    localStorage.setItem('dsl.background.v1', '{"home":"linien"}'),
  );
  await expect(motif(page)).toHaveClass(/motif-linien/u);
});

for (const mode of ['light', 'dark'] as const) {
  test(`entry text stays readable and the motif quiet on every background, ${mode}`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.emulateMedia({ colorScheme: mode });
    await mockServer(page, 'home');
    await page.goto('/');
    await openOnlyStream(page);
    for (const name of MOTIFS) {
      await chooseBackground(page, 'Einkauf', name);
      const result = await page.evaluate(() => {
        const context = document
          .createElement('canvas')
          .getContext('2d', { willReadFrequently: true })!;
        const rgba = (color: string) => {
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = color;
          context.fillRect(0, 0, 1, 1);
          return [...context.getImageData(0, 0, 1, 1).data];
        };
        const luminance = (color: string) =>
          rgba(color)
            .slice(0, 3)
            .map((c) => {
              const v = c / 255;
              return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
            })
            .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
        const ratio = (a: string, b: string) => {
          const [x, y] = [luminance(a), luminance(b)];
          return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
        };
        const texts = [...document.querySelectorAll('li .bubble')].map(
          (bubble) => {
            const behind = getComputedStyle(bubble).backgroundColor;
            const text = bubble.querySelector('.entry-text')!;
            return {
              opaque: rgba(behind)[3] === 255,
              ratio: ratio(getComputedStyle(text).color, behind),
            };
          },
        );
        const author = document.querySelector('.run-author')!;
        const chat = getComputedStyle(
          document.querySelector('.chat')!,
        ).backgroundColor;
        const layer = document.querySelector('.chat-background')!;
        const ink = getComputedStyle(layer, '::before');
        return {
          texts,
          author: ratio(
            getComputedStyle(author).color,
            getComputedStyle(author).backgroundColor,
          ),
          mask: ink.maskImage,
          motif:
            ink.content === 'none' ? null : ratio(ink.backgroundColor, chat),
        };
      });
      expect(result.texts.length, name).toBe(3);
      for (const text of result.texts) {
        expect(text.opaque, name).toBe(true);
        expect(text.ratio, name).toBeGreaterThanOrEqual(4.5);
      }
      expect(result.author, name).toBeGreaterThanOrEqual(4.5);
      if (name === 'Ruhig' || name === 'Verlauf') {
        expect(result.motif, name).toBeNull();
      } else {
        expect(result.mask, name).toContain('/backgrounds/');
        expect(result.motif, name).toBeGreaterThanOrEqual(1.05);
        expect(result.motif, name).toBeLessThanOrEqual(1.12);
      }
    }
  });
}
