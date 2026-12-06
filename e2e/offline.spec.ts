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
  posted: Array<{ command: { kind: string; content?: { text: string } } }>;
}> {
  const requested: string[] = [];
  const network = { down: false };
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
  return { requested, network, posted };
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
  await expect(page.locator('h1 img')).toHaveJSProperty('naturalWidth', 940);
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
    bytes: 2142821,
    sha256: 'a3eb63d0de6f10f400cd0fc9730793b44e3124446178e10a0d76f4091c2c454d',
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
