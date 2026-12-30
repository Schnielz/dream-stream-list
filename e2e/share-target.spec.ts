import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import type {
  Entry,
  ImageIndexEntry,
  ImageMutationRequest,
  OnlineCommand,
} from '@dream-stream/contracts';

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

interface AndroidFile {
  readonly name: string;
  readonly type: string;
  readonly data: readonly number[];
}

/** API fixture for the real service-worker POST path (see image-dialog.spec). */
async function mockPhotoServer(page: Page): Promise<{
  uploads: string[];
  creates: ImageMutationRequest[];
}> {
  const entries: Record<string, Entry[]> = { home: [], work: [] };
  const index: Record<string, ImageIndexEntry[]> = { home: [], work: [] };
  const bytes = new Map<string, Buffer>();
  const uploads: string[] = [];
  const creates: ImageMutationRequest[] = [];
  const versions: Record<string, number> = { home: 1, work: 1 };
  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/v1/auth/session') return route.fulfill({ json: session });
    if (path === '/v1/streams')
      return route.fulfill({
        json: {
          streams: ['home', 'work'].map((streamId) =>
            stream(streamId, streamId === 'home' ? 'Einkauf' : 'Arbeit'),
          ),
        },
      });
    const match = /^\/v1\/streams\/([^/]+)\/(.*)$/.exec(path);
    if (!match) return route.fulfill({ status: 404, json: {} });
    const streamId = match[1]!;
    const suffix = match[2]!;
    if (suffix === 'entries' || suffix === 'scoped-entries')
      return route.fulfill({
        json: {
          precondition: `p${versions[streamId]}`,
          revision: String(versions[streamId]),
          orderRevision: String(versions[streamId]),
          epoch: 'epoch1',
          orderPrecondition: 'o1',
          entryPreconditions: Object.fromEntries(
            entries[streamId]!.map((entry) => [entry.entryId, 'e1']),
          ),
          order: entries[streamId]!.map((entry) => entry.entryId),
          entries: entries[streamId],
        },
      });
    if (suffix === 'images')
      return route.fulfill({
        json: { revision: String(versions[streamId]), images: index[streamId] },
      });
    const image = /^images\/([^/]+)$/.exec(suffix);
    if (image && request.method() === 'GET') {
      const content = bytes.get(image[1]!);
      return content
        ? route.fulfill({ contentType: 'image/png', body: content })
        : route.fulfill({ status: 404, json: {} });
    }
    if (image && request.method() === 'PUT') {
      const imageId = image[1]!;
      bytes.set(imageId, request.postDataBuffer() ?? Buffer.from(''));
      uploads.push(imageId);
      return route.fulfill({
        json: { imageId, width: 80, height: 40 },
      });
    }
    if (
      (suffix === 'image-mutations' ||
        suffix === 'scoped-mutations' ||
        suffix === 'mutations') &&
      request.method() === 'POST'
    ) {
      const input = request.postDataJSON() as ImageMutationRequest;
      if (suffix === 'image-mutations') creates.push(input);
      const command = input.command as
        OnlineCommand | ImageMutationRequest['command'];
      if (command.kind === 'createWithImages' || command.kind === 'create') {
        const entryId = randomUUID();
        entries[streamId]!.push({
          entryId,
          streamId,
          type: command.type,
          createdAt: '2030-01-01T00:00:00Z',
          content: command.content,
        } as Entry);
        if (command.kind === 'createWithImages')
          command.imageIds.forEach((imageId, position) =>
            index[streamId]!.push({
              entryId,
              imageId,
              position,
              width: 80,
              height: 40,
            }),
          );
      }
      versions[streamId]!++;
      return route.fulfill({
        json: {
          operationId: input.operationId,
          outcome: 'applied',
          precondition: `p${versions[streamId]}`,
          undo: null,
        },
      });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  return { uploads, creates };
}

async function photoPng(background: string): Promise<AndroidFile> {
  const data = await sharp({
    create: { width: 32, height: 24, channels: 3, background },
  })
    .png()
    .toBuffer();
  return { name: 'photo.png', type: 'image/png', data: [...data] };
}

async function openPhotoApp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('list', { name: 'Streams' })).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() =>
      page.evaluate(() => navigator.serviceWorker.controller?.scriptURL),
    )
    .toMatch(/\/sw\.js$/);
  await page.waitForLoadState('networkidle');
}

async function submitAndroidShare(
  page: Page,
  files: readonly AndroidFile[],
  text: string,
): Promise<void> {
  await page.evaluate(
    ({ files, text }) => {
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = '/share';
      form.enctype = 'multipart/form-data';
      const textInput = document.createElement('input');
      textInput.name = 'text';
      textInput.value = text;
      form.append(textInput);
      const input = document.createElement('input');
      input.type = 'file';
      input.name = 'images';
      input.multiple = true;
      const transfer = new DataTransfer();
      for (const file of files)
        transfer.items.add(
          new File([new Uint8Array(file.data)], file.name, { type: file.type }),
        );
      input.files = transfer.files;
      form.append(input);
      form.style.display = 'none';
      document.body.append(form);
      setTimeout(() => form.submit(), 0);
    },
    { files, text },
  );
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
  await expect(
    page.getByRole('checkbox', { name: /Arbeit/ }),
  ).not.toBeChecked();
  expect(posted).toHaveLength(0);
  await page.getByRole('checkbox', { name: /Arbeit/ }).check();
  await page
    .getByRole('textbox', { name: 'Eintragstext' })
    .fill('Kuchen\nhttps://example.com/kuchen');
  await expect(save).toBeEnabled();
  await save.click();
  // One target: straight into that stream, no result view.
  await expect(
    page.getByRole('button', { name: 'Zurück zur Streamliste' }),
  ).toBeVisible();
  await expect(
    page.getByText('example.com/…').or(page.getByText('example.com/kuchen')),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Geteilter Inhalt' }),
  ).toHaveCount(0);
  expect(posted).toHaveLength(1);
  expect(posted[0]).toMatchObject({
    streamId: 'work',
    command: {
      kind: 'create',
      content: { text: 'Kuchen\nhttps://example.com/kuchen' },
    },
  });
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
  await page.getByRole('checkbox', { name: /Einkauf/ }).check();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(
    page.getByRole('button', { name: 'Zurück zur Streamliste' }),
  ).toBeVisible();
  expect(posted).toHaveLength(1);
  expect(
    await page.evaluate(() => sessionStorage.getItem('dream-stream-share')),
  ).toBeNull();
});

test('manifest declares the POST multipart share target with photos', async ({
  request,
}) => {
  const manifest = (await (
    await request.get('/manifest.webmanifest')
  ).json()) as Record<string, unknown>;
  // ADR-31 §9, phase 3b: files need POST multipart; text and links follow.
  expect(manifest['share_target']).toEqual({
    action: '/share',
    method: 'POST',
    enctype: 'multipart/form-data',
    params: {
      title: 'title',
      text: 'text',
      url: 'url',
      files: [
        {
          name: 'images',
          accept: [
            'image/jpeg',
            'image/png',
            'image/webp',
            '.jpg',
            '.jpeg',
            '.png',
            '.webp',
          ],
        },
      ],
    },
  });
  expect(manifest['start_url']).toBe('/');
  expect(manifest['scope']).toBe('/');
});

test('a single stream is preselected', async ({ page }) => {
  await mockServer(page, { streams: ['home'] });
  await page.goto(SHARE);
  await expect(page.getByRole('checkbox', { name: /Einkauf/ })).toBeChecked();
  await expect(page.getByRole('button', { name: 'Speichern' })).toBeEnabled();
});

test('two targets get one entry each, then the stream overview', async ({
  page,
}) => {
  const { posted } = await mockServer(page);
  await page.goto(SHARE);
  await page.getByRole('checkbox', { name: /Einkauf/ }).check();
  await page.getByRole('checkbox', { name: /Arbeit/ }).check();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('list', { name: 'Streams' })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Geteilter Inhalt' }),
  ).toHaveCount(0);
  expect(posted.map((each) => each.streamId).sort()).toEqual(['home', 'work']);
});

test('many streams on a phone keep „Speichern“ in the viewport', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 700 });
  const ids = Array.from({ length: 25 }, (_, index) => `s${index + 10}`);
  await mockServer(page, { streams: ids });
  await page.goto(SHARE);
  const save = page.getByRole('button', { name: 'Speichern' });
  const boxes = page.getByRole('checkbox');
  await expect(boxes).toHaveCount(25);
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('Wähle einen Stream aus')).toBeInViewport();
  // The whole row toggles; the bar names the selection.
  await page.locator('.choice').first().click();
  await expect(boxes.first()).toBeChecked();
  await expect(save).toBeEnabled();
  await expect(save).toBeInViewport({ ratio: 1 });
  // Scrolled to the end, the bar never covers the last row.
  await page
    .locator('app-share-view')
    .evaluate((host) => host.scrollTo(0, host.scrollHeight));
  const last = await page.locator('.choice').last().boundingBox();
  const bar = await page.locator('.bar').boundingBox();
  expect(last!.y + last!.height).toBeLessThanOrEqual(bar!.y + 0.5);
  await expect(save).toBeInViewport({ ratio: 1 });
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

  test('Android link share as POST without photos works like before', async ({
    page,
  }) => {
    // Phase 3b: with the POST manifest, text and link shares arrive as
    // multipart too – Android may send an empty `images` part.
    test.setTimeout(120_000);
    const { posted } = await mockServer(page);
    await openPhotoApp(page);
    await page.evaluate(() => {
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = '/share';
      form.enctype = 'multipart/form-data';
      for (const [name, value] of [
        ['title', 'Kuchenrezept'],
        ['text', 'https://example.com/kuchen'],
        ['url', ''],
      ] as const) {
        const input = document.createElement('input');
        input.name = name;
        input.value = value;
        form.append(input);
      }
      const files = document.createElement('input');
      files.type = 'file';
      files.name = 'images';
      form.append(files);
      form.style.display = 'none';
      document.body.append(form);
      setTimeout(() => form.submit(), 0);
    });
    await expect(
      page.getByRole('heading', { name: 'Geteilter Inhalt' }),
    ).toBeVisible();
    await expect(
      page.getByRole('textbox', { name: 'Eintragstext' }),
    ).toHaveValue('Kuchenrezept\nhttps://example.com/kuchen');
    await expect(page.locator('.shared-photos img')).toHaveCount(0);
    await expect(page.locator('p.hint')).toHaveCount(0);
    await expect.poll(() => new URL(page.url()).search).toBe('');
    await page.getByRole('checkbox', { name: /Arbeit/ }).check();
    await page.getByRole('button', { name: 'Speichern' }).click();
    await expect(
      page.getByRole('button', { name: 'Zurück zur Streamliste' }),
    ).toBeVisible();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({
      streamId: 'work',
      command: {
        kind: 'create',
        content: { text: 'Kuchenrezept\nhttps://example.com/kuchen' },
      },
    });
  });

  test('Android photo POST shows two photos and saves one createWithImages', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.emulateMedia({ colorScheme: 'light' });
    await mockServer(page);
    const { uploads, creates } = await mockPhotoServer(page);
    await openPhotoApp(page);
    await submitAndroidShare(
      page,
      [await photoPng('#967c5a'), await photoPng('#5a7c96')],
      'Foto aus Android',
    );
    await expect(
      page.getByRole('heading', { name: 'Geteilter Inhalt' }),
    ).toBeVisible();
    await expect(page.locator('.shared-photos img')).toHaveCount(2);
    await expect(
      page.getByRole('textbox', { name: 'Eintragstext' }),
    ).toHaveValue('Foto aus Android');
    expect(new URL(page.url()).pathname).toBe('/');
    expect(new URL(page.url()).search).toBe('');
    await page.getByRole('checkbox', { name: /Arbeit/ }).check();
    await page.getByRole('button', { name: 'Speichern' }).click();
    await expect.poll(() => creates.length, { timeout: 30_000 }).toBe(1);
    expect(uploads).toHaveLength(2);
    expect(creates[0]?.command.kind).toBe('createWithImages');
    expect(
      creates[0]?.command.kind === 'createWithImages'
        ? creates[0].command.imageIds
        : [],
    ).toHaveLength(2);
  });

  test('Android photos to two streams are confirmed in both', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await mockServer(page);
    const { uploads, creates } = await mockPhotoServer(page);
    await openPhotoApp(page);
    await submitAndroidShare(
      page,
      [await photoPng('#967c5a'), await photoPng('#5a7c96')],
      'Zwei Ziele',
    );
    await page.getByRole('checkbox', { name: /Einkauf/ }).check();
    await page.getByRole('checkbox', { name: /Arbeit/ }).check();
    await page.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByRole('list', { name: 'Streams' })).toBeVisible({
      timeout: 30_000,
    });
    // Confirmed before the overview appears, not still uploading.
    expect(creates).toHaveLength(2);
    expect(uploads).toHaveLength(4);
    await expect(
      page.getByRole('heading', { name: 'Geteilter Inhalt' }),
    ).toHaveCount(0);
  });

  test('five Android photos keep four and fit narrow and wide layouts', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await mockServer(page);
    await mockPhotoServer(page);
    await openPhotoApp(page);
    await submitAndroidShare(
      page,
      await Promise.all(
        Array.from({ length: 5 }, (_, index) =>
          photoPng(index % 2 ? '#5a7c96' : '#967c5a'),
        ),
      ),
      '',
    );
    await expect(page.locator('.shared-photos img')).toHaveCount(4);
    await expect(
      page.locator('.hint').filter({ hasText: 'Nur die ersten vier' }),
    ).toBeVisible();
    await expect(
      page.getByRole('textbox', { name: 'Eintragstext' }),
    ).toHaveValue(/Bild vom /);
    for (const width of [320, 390, 1200]) {
      await page.setViewportSize({ width, height: 800 });
      const overflow = await page.evaluate(() => {
        const main = document.querySelector('main') as HTMLElement;
        return [
          document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
          main.scrollWidth - main.clientWidth,
        ];
      });
      expect(overflow).toEqual([0, 0]);
    }
  });

  test('a text file only Android share shows an error and creates nothing', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await mockServer(page);
    const { uploads, creates } = await mockPhotoServer(page);
    await openPhotoApp(page);
    await submitAndroidShare(
      page,
      [{ name: 'notes.txt', type: 'text/plain', data: [...Buffer.from('no')] }],
      '',
    );
    await expect(page.getByRole('button', { name: 'Zur App' })).toBeVisible();
    await expect(
      page.locator('.hint').filter({ hasText: 'Diese Datei kann' }),
    ).toBeVisible();
    expect(uploads).toHaveLength(0);
    expect(creates).toHaveLength(0);
  });
});
