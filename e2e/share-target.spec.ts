import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

// #216 Web Share Target, phase 1 (links/text). The static test server has no
// app-shell fallback for client URLs; the document request of /share is
// answered with index.html here, like nginx `try_files … /index.html` does.
const INDEX = 'apps/web/dist/web/browser/index.html';
const SHARE =
  '/share?title=Kuchenrezept&text=https%3A%2F%2Fexample.com%2Fkuchen&url=';

const stream = (streamId: string, name: string) => ({
  streamId,
  name,
  createdAt: '2030-01-01T00:00:00Z',
  role: 'owner',
  revision: '0',
  orderRevision: '0',
});
const session = {
  accountId: 'a',
  username: 'nils',
  defaultStreamId: 'home',
  authenticationGeneration: '1',
  sessionExpiresAt: '2030-01-01T00:00:00Z',
};

interface Posted {
  streamId: string;
  operationId: string;
  command: { kind: string; content?: { text: string } };
}

async function mockServer(
  page: Page,
  options: {
    loggedIn?: boolean;
    streams?: string[];
    shellFallback?: boolean;
  } = {},
): Promise<{ posted: Posted[]; login: { done: boolean } }> {
  const posted: Posted[] = [];
  const login = { done: options.loggedIn !== false };
  const names: Record<string, string> = { home: 'Einkauf', work: 'Arbeit' };
  const ids = options.streams ?? ['home', 'work'];
  const texts: Record<string, string[]> = { home: ['Milch'], work: [] };
  if (options.shellFallback !== false)
    await page.route(
      (url) => url.pathname === '/share',
      async (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: await readFile(INDEX, 'utf8'),
        }),
    );
  await page.route('**/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/v1/auth/session')
      return login.done
        ? route.fulfill({ json: session })
        : route.fulfill({
            status: 401,
            json: { error: { code: 'UNAUTHENTICATED', message: 'x' } },
          });
    if (path === '/v1/auth/login') {
      login.done = true;
      return route.fulfill({ json: session });
    }
    if (path === '/v1/streams')
      return route.fulfill({
        json: { streams: ids.map((id) => stream(id, names[id] ?? id)) },
      });
    const entries = /^\/v1\/streams\/([^/]+)\/entries$/.exec(path);
    if (entries) {
      const id = entries[1] as string;
      const list = texts[id] ?? [];
      return route.fulfill({
        json: {
          precondition: `p-${id}-${list.length}`,
          revision: '1',
          orderRevision: '1',
          order: list.map((_, i) => `${id}-${i}`),
          entries: list.map((text, i) => ({
            entryId: `${id}-${i}`,
            streamId: id,
            type: 'item',
            createdAt: '2030-01-01T00:00:00Z',
            content: { text, checked: false },
          })),
        },
      });
    }
    const mutation = /^\/v1\/streams\/([^/]+)\/mutations$/.exec(path);
    if (mutation) {
      const id = mutation[1] as string;
      const body = route.request().postDataJSON() as Omit<Posted, 'streamId'>;
      posted.push({ ...body, streamId: id });
      texts[id]?.push(body.command.content?.text ?? '');
      return route.fulfill({
        json: {
          operationId: body.operationId,
          outcome: 'applied',
          precondition: 'p-next',
          undo: null,
        },
      });
    }
    return route.fulfill({ status: 404, json: { code: 'NOT_FOUND' } });
  });
  return { posted, login };
}

test('shared link: pick the stream, confirm, entry exists, parameters gone', async ({
  page,
}) => {
  const { posted } = await mockServer(page);
  await page.goto(SHARE);
  const heading = page.getByRole('heading', { name: 'Geteilter Inhalt' });
  await expect(heading).toBeFocused();
  await expect(page.getByRole('textbox', { name: 'Eintragstext' })).toHaveValue(
    'Kuchenrezept\nhttps://example.com/kuchen',
  );
  // Parameters are taken over and removed from the address bar at once.
  await expect.poll(() => new URL(page.url()).search).toBe('');
  expect(new URL(page.url()).pathname).toBe('/');
  // Nothing preselected, nothing sent before the confirmation.
  const save = page.getByRole('button', { name: 'Speichern' });
  await expect(save).toBeDisabled();
  await expect(page.getByRole('radio', { name: /Arbeit/ })).not.toBeChecked();
  expect(posted).toHaveLength(0);
  await page.getByRole('radio', { name: /Arbeit/ }).check();
  await page
    .getByRole('textbox', { name: 'Eintragstext' })
    .fill('Kuchen\nhttps://example.com/kuchen');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByRole('status').first()).toContainText(
    'Gespeichert in „Arbeit“',
  );
  await expect(
    page.getByRole('button', { name: 'Stream öffnen' }),
  ).toBeFocused();
  expect(posted).toHaveLength(1);
  expect(posted[0]).toMatchObject({
    streamId: 'work',
    command: {
      kind: 'create',
      content: { text: 'Kuchen\nhttps://example.com/kuchen' },
    },
  });
  await page.getByRole('button', { name: 'Stream öffnen' }).click();
  await expect(
    page.getByText('example.com/…').or(page.getByText('example.com/kuchen')),
  ).toBeVisible();
  // Reload never creates a second entry.
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Geteilter Inhalt' }),
  ).toHaveCount(0);
  expect(posted).toHaveLength(1);
});

test('cancel returns to the normal app and creates nothing', async ({
  page,
}) => {
  const { posted } = await mockServer(page);
  await page.goto(SHARE);
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(page.getByRole('list', { name: 'Streams' })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Geteilter Inhalt' }),
  ).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe(
    'BODY',
  );
  expect(posted).toHaveLength(0);
});

test('not logged in: login first, then the shared content is still there', async ({
  page,
}) => {
  const { posted } = await mockServer(page, { loggedIn: false });
  await page.goto(SHARE);
  await expect(page.getByText('Geteilter Inhalt wartet')).toBeVisible();
  await expect.poll(() => new URL(page.url()).search).toBe('');
  await page.getByLabel('Benutzername').fill('nils');
  await page.getByLabel('Passwort').fill('geheim-geheim');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(page.getByRole('textbox', { name: 'Eintragstext' })).toHaveValue(
    'Kuchenrezept\nhttps://example.com/kuchen',
  );
  // The login secret never lands in session storage, only the share.
  const stored = await page.evaluate(() =>
    JSON.stringify({ ...sessionStorage }),
  );
  expect(stored).not.toContain('geheim');
  await page.getByRole('radio', { name: /Einkauf/ }).check();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status').first()).toContainText(
    'Gespeichert in „Einkauf“',
  );
  expect(posted).toHaveLength(1);
  expect(
    await page.evaluate(() => sessionStorage.getItem('dream-stream-share')),
  ).toBeNull();
});

test('manifest declares the GET share target for title, text and url', async ({
  request,
}) => {
  const manifest = (await (
    await request.get('/manifest.webmanifest')
  ).json()) as Record<string, unknown>;
  expect(manifest['share_target']).toEqual({
    action: '/share',
    method: 'GET',
    params: { title: 'title', text: 'text', url: 'url' },
  });
  expect(manifest['start_url']).toBe('/');
  expect(manifest['scope']).toBe('/');
});

test('a single stream is preselected', async ({ page }) => {
  await mockServer(page, { streams: ['home'] });
  await page.goto(SHARE);
  await expect(page.getByRole('radio', { name: /Einkauf/ })).toBeChecked();
  await expect(page.getByRole('button', { name: 'Speichern' })).toBeEnabled();
});

test('nothing usable shared: friendly message, nothing created', async ({
  page,
}) => {
  const { posted } = await mockServer(page);
  await page.goto('/share?title=&text=&url=javascript%3Aalert(1)');
  await expect(page.getByText('kein Link und kein Text')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zur App' })).toBeFocused();
  await page.getByRole('button', { name: 'Zur App' }).click();
  await expect(page.getByRole('list', { name: 'Streams' })).toBeVisible();
  expect(posted).toHaveLength(0);
});

test('markup in the parameters is shown as text, never rendered', async ({
  page,
}) => {
  await mockServer(page);
  await page.goto(
    '/share?title=%3Cimg%20src%3Dx%20onerror%3Ddocument.title%3D%27pwned%27%3E&url=https%3A%2F%2Fexample.com%2F',
  );
  await expect(page.getByRole('textbox', { name: 'Eintragstext' })).toHaveValue(
    "<img src=x onerror=document.title='pwned'>\nhttps://example.com/",
  );
  expect(await page.title()).not.toBe('pwned');
  await expect(
    page.locator('section.share img, app-share-view img'),
  ).toHaveCount(0);
});

for (const width of [320, 390, 1200]) {
  test(`share view fits ${width} px without horizontal scrolling`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 });
    await mockServer(page);
    await page.goto(
      `/share?title=${'Sehr langer Titel '.repeat(8)}&url=https%3A%2F%2Fexample.com%2F${'lang'.repeat(30)}`,
    );
    await expect(page.getByRole('button', { name: 'Speichern' })).toBeVisible();
    await page
      .getByRole('button', { name: 'Speichern' })
      .scrollIntoViewIfNeeded();
    const overflow = await page.evaluate(() => {
      const main = document.querySelector('main') as HTMLElement;
      return [
        document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
        main.scrollWidth - main.clientWidth,
      ];
    });
    expect(overflow).toEqual([0, 0]);
  });
}

test.describe('service worker', () => {
  test.use({ serviceWorkers: 'allow' });

  test('/share with parameters is app navigation, also offline', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    await mockServer(page, { shellFallback: false });
    await page.goto('/');
    await expect(page.getByRole('list', { name: 'Streams' })).toBeVisible();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), {
        timeout: 40_000,
      })
      .toBe(true);
    await page.waitForLoadState('networkidle');
    // No route answers /share here: the service worker must (the static
    // server 404s, and offline there is no network at all).
    await context.setOffline(true);
    await page.goto(SHARE);
    await expect(
      page.getByRole('heading', { name: 'Geteilter Inhalt' }),
    ).toBeVisible();
    await expect(
      page.getByRole('textbox', { name: 'Eintragstext' }),
    ).toHaveValue('Kuchenrezept\nhttps://example.com/kuchen');
    await expect(
      page.getByRole('button', { name: 'Speichern' }),
    ).toBeDisabled();
    await expect(page.getByText('Offline').first()).toBeVisible();
  });
});
