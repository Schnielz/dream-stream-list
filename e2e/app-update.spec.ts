import { createHash } from 'node:crypto';
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

// #207: „Aktuellen Stand laden“ also fetches a new app version. The real
// service worker runs against two builds of the app served from one origin.
test.use({ serviceWorkers: 'allow' });

const DIST = fileURLToPath(
  new URL('../apps/web/dist/web/browser', import.meta.url),
);
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

/**
 * Two versions of the same build: version 2 differs by a marker in index.html
 * whose hash is written to ngsw.json, so the service worker sees a new
 * version exactly as after a deployment (a second full build is not needed).
 */
function makeVersion(root: string, name: string, marker: string): string {
  const dir = join(root, name);
  cpSync(DIST, dir, { recursive: true });
  const index = readFileSync(join(dir, 'index.html'), 'utf8').replace(
    '</head>',
    `<meta name="app-build" content="${marker}"></head>`,
  );
  writeFileSync(join(dir, 'index.html'), index);
  const manifest = JSON.parse(readFileSync(join(dir, 'ngsw.json'), 'utf8')) as {
    hashTable: Record<string, string>;
    timestamp: number;
  };
  manifest.hashTable['/index.html'] = createHash('sha1')
    .update(index)
    .digest('hex');
  manifest.timestamp += marker === 'v2' ? 1 : 0;
  writeFileSync(join(dir, 'ngsw.json'), JSON.stringify(manifest));
  return dir;
}

let root = '';
let server: Server;
let current = '';
let versions: Record<string, string> = {};
let origin = '';
let ngswRequests = 0;
let ngswMode: 'ok' | 'status503' | 'drop' = 'ok';
let emptyStream = false;

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'dsl-update-'));
  versions = {
    v1: makeVersion(root, 'v1', 'v1'),
    v2: makeVersion(root, 'v2', 'v2'),
  };
  current = versions['v1']!;
  server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://x').pathname;
    if (path === '/ngsw.json') {
      ngswRequests++;
      if (ngswMode === 'drop') {
        request.socket.destroy();
        return;
      }
      if (ngswMode === 'status503') {
        response.statusCode = 503;
        response.end();
        return;
      }
    }
    const file = normalize(join(current, path === '/' ? 'index.html' : path));
    let body: Buffer;
    try {
      if (!file.startsWith(current)) throw new Error('outside');
      body = readFileSync(file);
    } catch {
      // SPA fallback like the production server
      body = readFileSync(join(current, 'index.html'));
      response.setHeader('content-type', 'text/html');
      response.setHeader('cache-control', 'no-cache');
      response.end(body);
      return;
    }
    response.setHeader('content-type', TYPES[extname(file)] ?? 'text/plain');
    response.setHeader('cache-control', 'no-cache');
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  origin = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(root, { recursive: true, force: true });
});

const stream = (streamId: string, name: string) => ({
  streamId,
  name,
  createdAt: '2030-01-01T00:00:00Z',
  role: 'owner',
  revision: '0',
  orderRevision: '0',
});

async function mockApi(page: Page): Promise<{ entryReads: () => number }> {
  let reads = 0;
  await page.route('**/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/v1/auth/session')
      return route.fulfill({
        json: {
          accountId: 'a',
          username: 'nils',
          defaultStreamId: 'home',
          authenticationGeneration: '1',
          sessionExpiresAt: '2030-01-01T00:00:00Z',
        },
      });
    if (path === '/v1/streams')
      return route.fulfill({ json: { streams: [stream('home', 'Einkauf')] } });
    if (path === '/v1/streams/home/entries') {
      reads++;
      return route.fulfill({
        json: {
          precondition: 'p',
          revision: '1',
          orderRevision: '1',
          order: emptyStream ? [] : ['home-0'],
          entries: emptyStream
            ? []
            : [
                {
                  entryId: 'home-0',
                  streamId: 'home',
                  type: 'item',
                  createdAt: '2030-01-01T00:00:00Z',
                  content: { text: 'Milch', checked: false },
                },
              ],
        },
      });
    }
    return route.fulfill({ status: 404, json: { code: 'NOT_FOUND' } });
  });
  return { entryReads: () => reads };
}

const build = (page: Page) =>
  page.evaluate(() =>
    document.querySelector('meta[name="app-build"]')?.getAttribute('content'),
  );

/** Opens the app on version 1 with an active, controlling service worker. */
async function openOnV1(page: Page) {
  current = versions['v1']!;
  ngswMode = 'ok';
  emptyStream = false;
  const api = await mockApi(page);
  await page.goto(origin + '/');
  await expect(page.getByText('Milch', { exact: true })).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), {
      timeout: 40_000,
    })
    .toBe(true);
  await expect.poll(() => build(page)).toBe('v1');
  await expect(page.getByText('Milch', { exact: true })).toBeVisible();
  return api;
}

/** The visible snackbar text (the status region repeats it for screen readers). */
const snack = (page: Page, text: string) =>
  page.locator('app-snackbar .snackbar .text', { hasText: text });

const reloadButton = (page: Page) =>
  page.getByRole('button', { name: 'Aktuellen Stand laden' });

test('without a new version the click reloads and says the app is current', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const api = await openOnV1(page);
  const reads = api.entryReads();
  const checks = ngswRequests;
  await reloadButton(page).click();
  await expect(snack(page, 'App ist aktuell')).toBeVisible();
  await expect.poll(() => api.entryReads()).toBeGreaterThan(reads);
  expect(ngswRequests).toBeGreaterThan(checks);
  expect(await build(page)).toBe('v1');
  // Disappears by itself, focus stays on the button.
  await expect(reloadButton(page)).toBeFocused();
  await expect(snack(page, 'App ist aktuell')).toBeHidden({
    timeout: 10_000,
  });
});

test('a new version is loaded by the click and the page reloads when idle', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await openOnV1(page);
  current = versions['v2']!;
  await Promise.all([
    page.waitForEvent('framenavigated'),
    reloadButton(page).click(),
  ]);
  await expect.poll(() => build(page)).toBe('v2');
  await expect(page.getByText('Neue Version verfügbar')).toHaveCount(0);
});

test('an open draft keeps the page: hint and banner, reload only on demand', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await openOnV1(page);
  const composer = page
    .getByRole('region', { name: 'Composer' })
    .getByRole('textbox', { name: 'Neuer Eintrag' });
  await composer.fill('Nicht verlieren');
  current = versions['v2']!;
  await reloadButton(page).click();
  await expect(snack(page, 'Neue Version geladen')).toBeVisible();
  await expect(page.getByText('Neue Version verfügbar')).toBeVisible();
  expect(await build(page)).toBe('v1');
  await expect(composer).toHaveValue('Nicht verlieren');
  await page.getByRole('button', { name: 'Neu laden' }).click();
  await expect.poll(() => build(page)).toBe('v2');
});

/** Status text a user or screen reader gets (snackbar and live region). */
const statusText = (page: Page) =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll(
        'app-snackbar .snackbar .text, .sr-only[aria-live]',
      ),
    ]
      .map((node) => node.textContent?.trim() ?? '')
      .join('')
      .trim(),
  );

for (const mode of ['status503', 'drop'] as const)
  test(`a failed check (${mode}) stays silent while the entries load`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const api = await openOnV1(page);
    const reads = api.entryReads();
    ngswMode = mode;
    const checks = ngswRequests;
    await reloadButton(page).click();
    // Deterministic signals: the entries were read and the manifest was
    // requested by the service worker check and by our own probe.
    await expect.poll(() => api.entryReads()).toBeGreaterThan(reads);
    await expect.poll(() => ngswRequests).toBeGreaterThanOrEqual(checks + 2);
    // Stable window: ten consecutive empty samples, bounded by the timeout.
    let quiet = 0;
    await expect
      .poll(
        async () => {
          quiet = (await statusText(page)) === '' ? quiet + 1 : 0;
          return quiet;
        },
        { timeout: 10_000, intervals: [200] },
      )
      .toBeGreaterThanOrEqual(10);
    await expect(snack(page, 'App ist aktuell')).toHaveCount(0);
    await expect(snack(page, 'Neue Version geladen')).toHaveCount(0);
    await expect(page.getByText('Milch', { exact: true })).toBeVisible();
  });

test('the hint leaves no status text behind and the empty stream text returns', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await openOnV1(page);
  emptyStream = true;
  await reloadButton(page).click();
  await expect(snack(page, 'App ist aktuell')).toBeVisible();
  await expect(snack(page, 'App ist aktuell')).toBeHidden({ timeout: 10_000 });
  await expect.poll(() => statusText(page)).toBe('');
  await expect(page.getByText('Keine Einträge.')).toBeVisible();
});

for (const width of [320, 390, 1200]) {
  test(`hint does not change the layout at ${width} px`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 800 });
    await openOnV1(page);
    const button = reloadButton(page);
    const before = await button.boundingBox();
    await button.click();
    const hint = snack(page, 'App ist aktuell');
    await expect(hint).toBeVisible();
    const after = await button.boundingBox();
    expect(after).toEqual(before);
    const box = await hint.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe(
      'BODY',
    );
    // A live region exists next to the (already shown) text.
    expect(
      await page.locator('app-snackbar [aria-live="polite"]').count(),
    ).toBeGreaterThan(0);
  });
}
