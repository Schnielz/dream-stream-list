import { expect, test, type Page } from '@playwright/test';

// ADR-24 phase 1: installable shell and visibly stale read cache.
test.use({ serviceWorkers: 'allow' });

const stream = (streamId: string, name: string) => ({
  streamId,
  name,
  createdAt: '2030-01-01T00:00:00Z',
  role: 'owner',
  revision: '0',
  orderRevision: '0',
});
const entries = (streamId: string, texts: string[]) => ({
  precondition: `p-${streamId}`,
  revision: '1',
  orderRevision: '1',
  order: texts.map((_, index) => `${streamId}-${index}`),
  entries: texts.map((text, index) => ({
    entryId: `${streamId}-${index}`,
    streamId,
    type: 'item',
    createdAt: '2030-01-01T00:00:00Z',
    content: { text, checked: false },
  })),
});

/** Mock API; `network.down` makes it behave like an unreachable server. */
async function mockServer(page: Page): Promise<{
  requested: string[];
  network: { down: boolean };
  archive: { streamIds: string[] };
  posted: Array<{ command: { kind: string; content?: { text: string } } }>;
}> {
  const requested: string[] = [];
  const network = { down: false };
  const archive = { streamIds: [] as string[] };
  const posted: Array<{
    operationId: string;
    command: { kind: string; content?: { text: string } };
  }> = [];
  const home = ['Milch', 'Brot'];
  await page.route('**/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    requested.push(path);
    // Routed requests bypass Chromium's offline emulation; fail them here.
    if (network.down) return route.abort('internetdisconnected');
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
    if (path === '/v1/stream-previews')
      return route.fulfill({ json: { previews: [] } });
    if (path === '/v1/hidden-open-counts')
      return route.fulfill({ json: { streamIds: [] } });
    if (path === '/v1/pinned-streams')
      return route.fulfill({ json: { streamIds: [] } });
    if (path === '/v1/archived-streams')
      return route.fulfill({ json: archive });
    if (path === '/v1/streams')
      return route.fulfill({
        json: {
          streams: [stream('home', 'Einkauf'), stream('work', 'Arbeit')],
        },
      });
    if (path === '/v1/streams/home/entries')
      return route.fulfill({ json: entries('home', home) });
    if (path === '/v1/streams/home/mutations') {
      const body = route.request().postDataJSON() as (typeof posted)[number];
      posted.push(body);
      if (body.command.content) home.push(body.command.content.text);
      return route.fulfill({
        json: {
          operationId: body.operationId,
          outcome: 'applied',
          precondition: 'p-home-next',
          undo: null,
        },
      });
    }
    if (path === '/v1/streams/work/entries')
      return route.fulfill({ json: entries('work', ['Bericht']) });
    return route.fulfill({ status: 404, json: { code: 'NOT_FOUND' } });
  });
  return { requested, network, archive, posted };
}

test('installable shell starts offline and shows the cached streams as stale', async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  const { requested, network, posted } = await mockServer(page);
  await page.goto('/');
  const list = page.getByRole('list', { name: 'Streams' });
  await expect(list.getByRole('button', { name: /^Einkauf/ })).toBeVisible();
  // Manifest is linked and served with the expected type.
  const manifest = await page.request.get('/manifest.webmanifest');
  expect(manifest.ok()).toBe(true);
  expect((await manifest.json()) as { display: string }).toMatchObject({
    display: 'standalone',
  });
  // The prefetch also cached the stream that was never opened.
  await expect
    .poll(() => requested.includes('/v1/streams/work/entries'))
    .toBe(true);
  // Wait until the service worker controls the page (shell cached).
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), {
      timeout: 40_000,
    })
    .toBe(true);
  // Let the second online page load finish (session, list, entries and the
  // prefetch) so none of its requests is counted as an offline request.
  await expect
    .poll(
      () => requested.filter((p) => p === '/v1/streams/work/entries').length,
    )
    .toBe(2);
  await page.waitForLoadState('networkidle');

  await context.setOffline(true);
  network.down = true;
  const before = requested.length;
  await page.reload();
  await expect(
    page.getByRole('status').filter({ hasText: 'Offline' }),
  ).toContainText('Offline – Anmeldung nicht geprüft – Stand von');
  // Branding belongs to the prefetched app shell, not the private read cache.
  // #420: the logo shows on the sign-in screen only; it stays prefetched.
  expect(
    await page.evaluate(async () => {
      const logo = new Image();
      logo.src = '/icons/dream-stream-list-logo-purple-v2.svg';
      await logo.decode();
      return logo.naturalWidth;
    }),
  ).toBe(940);
  // First ever opening, after installation and an offline reload: no warm image cache.
  await expect(page.locator('.santa-art')).toHaveCount(0);
  for (let tap = 0; tap < 5; tap++)
    await page.locator('button.account').click();
  const santa = page.getByRole('dialog', {
    name: 'Ein Blick in die Weihnachtswerkstatt',
  });
  await expect(santa).toBeVisible();
  await expect(santa.getByRole('img')).toHaveJSProperty('complete', true);
  await expect(santa.getByRole('img')).toHaveJSProperty('naturalWidth', 941);
  await expect(santa.getByRole('img')).toHaveJSProperty('naturalHeight', 1672);
  const offlineImage = await page.evaluate(async () => {
    const response = await fetch('/illustrations/santa-workshop.png');
    const bytes = await response.arrayBuffer();
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return {
      ok: response.ok,
      type: response.headers.get('content-type'),
      bytes: bytes.byteLength,
      sha256: Array.from(new Uint8Array(hash), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join(''),
    };
  });
  expect(offlineImage).toEqual({
    ok: true,
    type: 'image/png',
    bytes: 2132910,
    sha256: 'b137f01fb6a83c2cc5a4c32c8da878e571dce9b37a4538ea5ba959c024127610',
  });
  await page.keyboard.press('Escape');
  await expect(page.locator('button.account')).toBeFocused();
  const offlineBranding = await page.evaluate(async () => {
    const manifestResponse = await fetch('/manifest.webmanifest');
    const manifest = (await manifestResponse.json()) as {
      icons: Array<{ src: string }>;
    };
    const paths = [
      ...manifest.icons.map((icon) => '/' + icon.src),
      '/icons/dream-stream-list-logo-purple-v2.svg',
      '/icons/dream-stream-list-icon-purple-v2.svg',
      '/icons/apple-touch-icon-purple-v2.png',
      '/icons/favicon-purple-v2.png',
    ];
    return Promise.all(
      paths.map(async (path) => {
        const response = await fetch(path);
        return {
          path,
          ok: response.ok,
          type: response.headers.get('content-type'),
          bytes: (await response.arrayBuffer()).byteLength,
        };
      }),
    );
  });
  expect(offlineBranding).toHaveLength(8);
  for (const asset of offlineBranding) {
    expect(asset.ok, asset.path).toBe(true);
    expect(asset.type, asset.path).toMatch(/^image\/(png|svg\+xml)/);
    expect(asset.bytes, asset.path).toBeGreaterThan(100);
  }
  await list.getByRole('button', { name: /^Einkauf/ }).click();
  await expect(page.getByText('Milch', { exact: true })).toBeVisible();
  await expect(page.getByText('Brot', { exact: true })).toBeVisible();
  // Phase 2: a new entry is queued offline and marked as waiting.
  const composer = page
    .getByRole('region', { name: 'Composer' })
    .getByRole('textbox', { name: 'Neuer Eintrag' });
  await expect(composer).toHaveJSProperty('readOnly', false);
  await composer.fill('Eier');
  await composer.press('Enter');
  const waiting = page.getByRole('list', { name: 'Wartende Einträge' });
  await expect(waiting.getByText('Eier', { exact: true })).toBeVisible();
  await expect(waiting.getByText('wartet')).toBeVisible();
  await expect(
    page.getByRole('status').filter({ hasText: 'Offline' }),
  ).toContainText('1 Änderung wartet');
  // First back blurs the still-focused composer; queued entries stay intact.
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await expect(composer).not.toBeFocused();
  await expect(waiting.getByText('Eier', { exact: true })).toBeVisible();
  // Switching to the prefetched stream works without the network.
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await list.getByRole('button', { name: /^Arbeit/ }).click();
  await expect(page.getByText('Bericht', { exact: true })).toBeVisible();
  // Offline start reads only the cache: the app sent no API request at all.
  expect(requested.length).toBe(before);

  // Back online: the "online" event confirms the session and leaves the
  // offline view without a click ("Erneut verbinden" is the manual fallback).
  const sessionChecks = requested.filter(
    (p) => p === '/v1/auth/session',
  ).length;
  network.down = false;
  await context.setOffline(false);
  await expect(
    page.getByRole('status').filter({ hasText: 'Offline' }),
  ).toHaveCount(0);
  await expect
    .poll(() => requested.filter((p) => p === '/v1/auth/session').length)
    .toBe(sessionChecks + 1);
  // The queued entry is sent exactly once, after a fresh read.
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0]?.command).toMatchObject({
    kind: 'create',
    content: { text: 'Eier' },
  });
  // The reconnect keeps the stream that was open offline.
  await expect(page.getByText('Bericht', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await list.getByRole('button', { name: /^Einkauf/ }).click();
  await expect(page.getByText('Eier', { exact: true })).toBeVisible();
  await expect(waiting).toHaveCount(0);
});

test('logout removes the offline copy', async ({ page, context }) => {
  const { network } = await mockServer(page);
  await page.route('**/v1/auth/logout', (route) =>
    route.fulfill({ json: { loggedOut: true } }),
  );
  await page.goto('/');
  await expect(
    page.getByRole('list', { name: 'Streams' }).getByRole('button', {
      name: /^Einkauf/,
    }),
  ).toBeVisible();
  const countStored = () =>
    page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const open = indexedDB.open('dream-stream-offline');
          open.onsuccess = () => {
            const tx = open.result.transaction(
              ['meta', 'streams', 'entries'],
              'readonly',
            );
            let count = 0;
            for (const name of ['meta', 'streams', 'entries']) {
              const request = tx.objectStore(name).count();
              request.onsuccess = () => (count += request.result);
            }
            tx.oncomplete = () => resolve(count);
          };
        }),
    );
  // The copy exists before logout (owner, list and entries).
  await expect.poll(countStored).toBeGreaterThanOrEqual(3);
  await page.getByRole('button', { name: 'Konto öffnen' }).click();
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.getByRole('button', { name: 'Anmelden' })).toBeVisible();
  await expect(
    page.locator('section[aria-label="Konto"] [role="status"]'),
  ).toHaveText('');
  await expect.poll(countStored).toBe(0);
  await context.setOffline(true);
  network.down = true;
  await page.reload().catch(() => undefined);
  await expect(page.getByText('Einkauf')).toHaveCount(0);
});

/** Reads one record of the read cache and the database version. */
const cacheRecord = (page: Page, store: string, key: string) =>
  page.evaluate(
    ([storeName, recordKey]) =>
      new Promise<{ version: number; value: unknown }>((resolve) => {
        const open = indexedDB.open('dream-stream-offline');
        open.onsuccess = () => {
          const db = open.result;
          const version = db.version;
          const read = db
            .transaction(storeName!, 'readonly')
            .objectStore(storeName!)
            .get(recordKey!);
          read.onsuccess = () => {
            db.close();
            resolve({ version, value: read.result });
          };
        };
      }),
    [store, key],
  );

test('the offline search leaves out streams from the cached archive', async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  const { network, archive } = await mockServer(page);
  archive.streamIds = ['work'];
  await page.goto('/');
  // Wait until the service worker controls the page (shell cached).
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), {
      timeout: 40_000,
    })
    .toBe(true);
  const list = page.getByRole('list', { name: 'Streams' });
  // The archived stream is only reachable through the archive.
  const toggle = page.getByRole('button', { name: 'Archiv', exact: true });
  await toggle.click();
  await list.getByRole('button', { name: /^Arbeit/ }).click();
  await expect(page.getByText('Bericht', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await toggle.click();
  await list.getByRole('button', { name: /^Einkauf/ }).click();
  await expect(page.getByText('Milch', { exact: true })).toBeVisible();
  await expect
    .poll(async () => (await cacheRecord(page, 'archivedStreams', 'a')).value)
    .toMatchObject({ streamIds: ['work'] });
  await page.waitForLoadState('networkidle');
  await context.setOffline(true);
  network.down = true;
  await page.reload();
  const search = page.getByRole('searchbox');
  const status = page.locator('.content-search [role="status"]');
  const hits = page.getByRole('list', { name: 'Treffer in Einträgen' });
  // The cached entry of the archived stream is not searched.
  await search.fill('Bericht');
  await expect(status).toContainText('Offline');
  await expect(hits).toHaveCount(0);
  await search.fill('Milch');
  await expect(status).toContainText('1 Treffer');
  await expect(hits.getByRole('button')).toHaveCount(1);
});

test('upgrading the version 7 cache keeps its data and adds the archive', async ({
  page,
}) => {
  const { archive } = await mockServer(page);
  archive.streamIds = ['work'];
  await page.route('**/seed', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>seed</title>' }),
  );
  await page.goto('/seed');
  const folders = {
    state: { revision: '7', folders: [], assignments: [] },
    savedAt: '2030-01-01T00:00:00Z',
  };
  await page.evaluate(
    (value) =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('dream-stream-offline', 7);
        open.onupgradeneeded = () => {
          for (const name of [
            'meta',
            'streams',
            'entries',
            'imageIndexes',
            'thumbnails',
            'folders',
            'streamIcons',
            'transferClock',
            'transferFences',
          ])
            open.result.createObjectStore(name);
          open.result.createObjectStore('outbox', {
            keyPath: 'seq',
            autoIncrement: true,
          });
          open.result.createObjectStore('notices', {
            keyPath: 'id',
            autoIncrement: true,
          });
        };
        open.onsuccess = () => {
          const tx = open.result.transaction(
            ['meta', 'folders', 'transferClock'],
            'readwrite',
          );
          tx.objectStore('meta').put(
            {
              accountId: 'a',
              username: 'nils',
              defaultStreamId: 'home',
              authenticationGeneration: '1',
              sessionExpiresAt: '2030-01-01T00:00:00Z',
            },
            'owner',
          );
          tx.objectStore('folders').put(value, 'a');
          tx.objectStore('transferClock').put(
            { incarnation: 'seed', epoch: 0 },
            'clock',
          );
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
    folders,
  );
  await page.goto('/');
  await expect(
    page.getByRole('list', { name: 'Streams' }).getByRole('button', {
      name: /^Einkauf/,
    }),
  ).toBeVisible();
  await expect
    .poll(async () => (await cacheRecord(page, 'archivedStreams', 'a')).value)
    .toMatchObject({ streamIds: ['work'] });
  // ADR-45: the version 10 store holds the previews.
  await expect
    .poll(async () => (await cacheRecord(page, 'streamPreviews', 'a')).value)
    .toMatchObject({ previews: [] });
  // The mock answers 404 for folders, so the seeded record must survive.
  expect(await cacheRecord(page, 'folders', 'a')).toEqual({
    version: 11,
    value: folders,
  });
});
