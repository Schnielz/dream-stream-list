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
import { openOnlyStream } from './helpers/open-only-stream.js';

// #207/#341: returning to the app checks for a new app version, which the
// header banner offers („Neue Version verfügbar“ → „Neu laden“). The real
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
  await openOnlyStream(page);
  await expect(page.getByText('Milch', { exact: true })).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await openOnlyStream(page);
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), {
      timeout: 40_000,
    })
    .toBe(true);
  await expect.poll(() => build(page)).toBe('v1');
  await expect(page.getByText('Milch', { exact: true })).toBeVisible();
  return api;
}

/**
 * Simulates the user coming back to the (visible) tab. Note: in this test
 * setup the service worker may also find a new version on its own after
 * start-up; the trigger itself is covered by app-update.spec.ts (unit).
 */
const returnToApp = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

const banner = (page: Page) =>
  page.locator('.update-banner', { hasText: 'Neue Version verfügbar' });

test('without a new version returning to the app stays silent', async ({
  page,
}) => {
  await openOnV1(page);
  const before = ngswRequests;
  await returnToApp(page);
  await expect.poll(() => ngswRequests).toBeGreaterThan(before);
  await expect(banner(page)).toHaveCount(0);
  await expect(page.locator('app-snackbar .snackbar')).toHaveCount(0);
  expect(await build(page)).toBe('v1');
});

test('a new version shows the banner on return; „Neu laden“ activates it', async ({
  page,
}) => {
  await openOnV1(page);
  current = versions['v2']!;
  await returnToApp(page);
  await expect(banner(page)).toBeVisible({ timeout: 30_000 });
  // No automatic reload: the user decides.
  expect(await build(page)).toBe('v1');
  await expect(page.getByText('Milch', { exact: true })).toBeVisible();
  await banner(page).getByRole('button', { name: 'Neu laden' }).click();
  await expect.poll(() => build(page), { timeout: 30_000 }).toBe('v2');
});

for (const mode of ['status503', 'drop'] as const) {
  test(`a failed check (${mode}) stays silent`, async ({ page }) => {
    await openOnV1(page);
    ngswMode = mode;
    const before = ngswRequests;
    await returnToApp(page);
    await expect.poll(() => ngswRequests).toBeGreaterThan(before);
    await expect(banner(page)).toHaveCount(0);
    await expect(page.locator('app-snackbar .snackbar')).toHaveCount(0);
    await expect(page.getByText('Milch', { exact: true })).toBeVisible();
    ngswMode = 'ok';
  });
}

test('returning twice within a minute checks only once', async ({ page }) => {
  await openOnV1(page);
  const before = ngswRequests;
  await returnToApp(page);
  await expect.poll(() => ngswRequests).toBeGreaterThan(before);
  const after = ngswRequests;
  await returnToApp(page);
  await page.waitForTimeout(1_000);
  expect(ngswRequests).toBe(after);
});
