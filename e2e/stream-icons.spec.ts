import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { openStreamEditor } from './helpers/stream-editor.js';
import { openOnlyStream } from './helpers/open-only-stream.js';

interface MockStream {
  streamId: string;
  name: string;
  createdAt: string;
  lastActivityAt: string;
  role: 'owner' | 'editor' | 'viewer';
  revision: string;
  orderRevision: string;
}
const stream = (
  streamId: string,
  name: string,
  role: MockStream['role'] = 'owner',
  lastActivityAt = '2030-01-01T00:00:00.000Z',
): MockStream => ({
  streamId,
  name,
  createdAt: '2030-01-01T00:00:00Z',
  lastActivityAt,
  role,
  revision: '0',
  orderRevision: '0',
});

interface MockIcon {
  streamId: string;
  emoji: string | null;
  color: string;
  imageId: string | null;
}

/** 1×1 transparent PNG, used as a fixture for `?variant=thumb`. */
const THUMB_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

/**
 * #282 (ADR-38): a minimal in-memory `/v1/stream-icons` backend behind
 * `page.route`, the same pattern as `e2e/folder-management.spec.ts`.
 * ADR-38 §7 (#282 PR 2): also serves the stream's icon-image upload and
 * thumb routes; `missingThumb` simulates a thumb that 404s (e.g. purged).
 */
function setupIconBackend(
  page: Page,
  streams: MockStream[],
  initialIcons: MockIcon[] = [],
  options: { missingThumb?: boolean } = {},
) {
  const icons: MockIcon[] = initialIcons.map((icon) => ({ ...icon }));
  const network = { down: false };
  const uploaded = new Set<string>();

  void page.route('**/v1/auth/session', (route) =>
    route.fulfill({
      json: {
        accountId: 'a',
        defaultStreamId: streams[0]!.streamId,
        authenticationGeneration: '1',
        sessionExpiresAt: '2030-01-01T00:00:00Z',
      },
    }),
  );
  void page.route('**/v1/streams', (route) => {
    // #282: routed requests bypass Chromium's offline emulation
    // (e2e/offline.spec.ts); fail them here so the app falls back to its
    // read cache, the same path a real disconnect takes.
    if (network.down) return route.abort('internetdisconnected');
    return route.fulfill({ json: { streams } });
  });
  void page.route('**/v1/streams/*/entries', (route) => {
    if (network.down) return route.abort('internetdisconnected');
    return route.fulfill({
      json: {
        precondition: 'p',
        revision: '0',
        orderRevision: '0',
        order: [],
        entries: [],
      },
    });
  });
  // ADR-38 §7: upload (PUT) then serve (GET ?variant=thumb) an icon image.
  void page.route('**/v1/streams/*/images/*', (route) => {
    const url = new URL(route.request().url());
    const imageId = url.pathname.split('/').pop()!;
    if (route.request().method() === 'PUT') {
      if (network.down) return route.abort('internetdisconnected');
      uploaded.add(imageId);
      return route.fulfill({ json: { imageId, width: 1, height: 1 } });
    }
    // GET ?variant=thumb|full
    if (network.down) return route.abort('internetdisconnected');
    if (options.missingThumb || !uploaded.has(imageId))
      return route.fulfill({ status: 404, json: { error: 'not_found' } });
    return route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: Buffer.from(THUMB_PNG_BASE64, 'base64'),
    });
  });
  void page.route('**/v1/stream-icons', (route) => {
    if (network.down) return route.abort('internetdisconnected');
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({ json: { icons } });
  });
  void page.route('**/v1/stream-icons/*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()!;
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as {
        emoji: string | null;
        color: string;
        imageId?: string | null;
      };
      const index = icons.findIndex((i) => i.streamId === id);
      const next: MockIcon = {
        streamId: id,
        emoji: body.emoji,
        color: body.color,
        imageId: body.imageId ?? null,
      };
      if (index >= 0) icons[index] = next;
      else icons.push(next);
      return route.fulfill({ json: next });
    }
    // DELETE
    const index = icons.findIndex((i) => i.streamId === id);
    if (index >= 0) icons.splice(index, 1);
    return route.fulfill({ status: 204, body: '' });
  });
  return { icons, network, uploaded };
}

/** Opens the icon dialog for the currently open stream (owner only). */
async function openIconDialog(page: Page) {
  // #340: „Stream bearbeiten“ opens via a tap on the stream header now.
  await openStreamEditor(page);
  const manager = page.getByRole('dialog', { name: 'Stream bearbeiten' });
  await manager.getByRole('button', { name: 'Icon ändern' }).click();
  const iconDialog = page.getByRole('dialog', { name: 'Icon' });
  await expect(iconDialog).toBeVisible();
  return { manager, iconDialog };
}

/**
 * #339: the emoji picker is closed behind „Emoji wählen“; every spec that
 * interacts with `emoji-picker` directly must open it first.
 */
async function openEmojiPicker(
  iconDialog: ReturnType<Page['getByRole']>,
): Promise<void> {
  const button = iconDialog.getByRole('button', { name: 'Emoji wählen' });
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
}

test('owner sets an emoji + colour via the picker; row and header show it', async ({
  page,
}) => {
  const streams = [stream('home', 'Einkauf'), stream('garden', 'Garten')];
  setupIconBackend(page, streams);
  await page.goto('/');

  const list = page.getByRole('list', { name: 'Streams' });
  await expect(list.getByText('Einkauf')).toBeVisible();
  await page.getByRole('button', { name: /^Einkauf/u }).click();
  const { manager, iconDialog } = await openIconDialog(page);

  const picker = iconDialog.locator('emoji-picker');
  await openEmojiPicker(iconDialog);
  await expect(picker).toBeVisible();
  await picker.getByRole('combobox', { name: 'Suchen' }).fill('Einkauf');
  await picker
    .getByRole('option', { name: /🛒|Einkaufswagen/ })
    .first()
    .click();
  await iconDialog.getByRole('radio', { name: 'Grün' }).click();
  await iconDialog.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(iconDialog).toBeHidden();
  await manager.getByRole('button', { name: 'Schließen', exact: true }).click();

  await expect(page.locator('.stream-title-row').getByText('🛒')).toBeVisible();
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await expect(
    list.getByRole('button', { name: /^Einkauf/u }).getByText('🛒'),
  ).toBeVisible();
});

test('the round remove button clears a chosen emoji back to colour-only (#339)', async ({
  page,
}) => {
  const streams = [stream('home', 'Einkauf')];
  setupIconBackend(page, streams, [
    { streamId: 'home', emoji: '🛒', color: 'green', imageId: null },
  ]);
  await page.goto('/');
  await openOnlyStream(page);
  const { iconDialog } = await openIconDialog(page);

  const remove = iconDialog.getByRole('button', { name: 'Emoji entfernen' });
  await expect(remove).toBeVisible();
  await remove.click();
  await expect(
    iconDialog.getByRole('button', { name: 'Emoji entfernen' }),
  ).toHaveCount(0);
  await iconDialog.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(iconDialog).toBeHidden();
});

test('colour only shows the initial letter on the colour; Entfernen falls back to the id-derived colour', async ({
  page,
}) => {
  const streams = [stream('home', 'Einkauf'), stream('garden', 'Garten')];
  const { icons } = setupIconBackend(page, streams);
  await page.goto('/');
  const list = page.getByRole('list', { name: 'Streams' });
  await expect(list.getByText('Einkauf')).toBeVisible();
  await page.getByRole('button', { name: /^Einkauf/u }).click();
  const { manager, iconDialog } = await openIconDialog(page);
  await expect(
    iconDialog.getByRole('button', { name: 'Entfernen' }),
  ).toHaveCount(0);
  await iconDialog.getByRole('radio', { name: 'Türkis' }).click();
  await iconDialog.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(iconDialog).toBeHidden();
  await manager.getByRole('button', { name: 'Schließen', exact: true }).click();
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await expect(
    list.getByRole('button', { name: /^Einkauf/u }).getByText('E', {
      exact: true,
    }),
  ).toBeVisible();

  await page.getByRole('button', { name: /^Einkauf/u }).click();
  // #340: „Stream bearbeiten“ opens via a tap on the stream header now.
  await openStreamEditor(page);
  await manager.getByRole('button', { name: 'Icon ändern' }).click();
  await expect(
    iconDialog.getByRole('button', { name: 'Entfernen' }),
  ).toBeVisible();
  await iconDialog.getByRole('button', { name: 'Entfernen' }).click();
  await expect(iconDialog).toBeHidden();
  expect(icons).toHaveLength(0);
  await manager.getByRole('button', { name: 'Schließen', exact: true }).click();
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  // #327: without a saved icon every avatar still shows A palette colour
  // (fallback via defaultStreamIconColor), just no longer the plain accent.
  await expect(
    list.getByRole('button', { name: /^Einkauf/u }).getByText('E', {
      exact: true,
    }),
  ).toBeVisible();
});

test('a stream without any icon shows a palette colour, not the plain accent (#327)', async ({
  page,
}) => {
  const streams = [stream('home', 'Einkauf'), stream('garden', 'Garten')];
  setupIconBackend(page, streams);
  await page.goto('/');
  const list = page.getByRole('list', { name: 'Streams' });
  const avatar = list
    .getByRole('button', { name: /^Einkauf/u })
    .locator('.avatar');
  await expect(avatar).toBeVisible();
  const colorAttr = await avatar.getAttribute('data-color');
  expect(colorAttr).not.toBeNull();
  const background = await avatar.evaluate(
    (el) => getComputedStyle(el).backgroundColor,
  );
  const accentSoft = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue(
      '--accent-soft',
    ),
  );
  // The old plain-accent look used `--accent-soft` directly as the
  // background; the id-derived palette colour never does.
  expect(background.trim()).not.toBe(accentSoft.trim());
});

test('a member (non-owner) sees the icon but no „Icon ändern“', async ({
  page,
}) => {
  const streams = [stream('home', 'Einkauf', 'editor')];
  setupIconBackend(page, streams, [
    { streamId: 'home', emoji: '🛒', color: 'green', imageId: null },
  ]);
  await page.goto('/');
  await openOnlyStream(page);
  await expect(page.locator('.stream-title')).toHaveText('Einkauf');
  // #340: „Stream bearbeiten“ opens via a tap on the stream header now.
  await openStreamEditor(page);
  const manager = page.getByRole('dialog', { name: 'Stream bearbeiten' });
  await expect(
    manager.getByRole('button', { name: 'Icon ändern' }),
  ).toHaveCount(0);
});

test('offline: „Icon ändern“ is disabled and the cached icon is still shown', async ({
  page,
}) => {
  const streams = [stream('home', 'Einkauf'), stream('garden', 'Garten')];
  const { network } = setupIconBackend(page, streams, [
    { streamId: 'home', emoji: '🛒', color: 'green', imageId: null },
  ]);
  await page.goto('/');
  const list = page.getByRole('list', { name: 'Streams' });
  await expect(
    list.getByRole('button', { name: /^Einkauf/u }).getByText('🛒'),
  ).toBeVisible();
  // #282 found while writing this test, out of this leaf's declared scope
  // (leaf 1's background-sync.ts/session-state.ts): `SessionState` sets
  // `account()` before its own `claimCache()` resolves, so the icon
  // cache write can lose that race on a fresh login and silently no-op
  // (`OfflineCache`'s ownership gate just drops the write, no error).
  // Confirmed by direct IndexedDB inspection; not re-triggered by a later
  // background refresh within this test's timeout (60 s cadence). Seed the
  // record directly here instead of depending on that race, so this test
  // asserts the read/offline/disable path on its own.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const req = indexedDB.open('dream-stream-offline');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['streamIcons'], 'readwrite');
          tx.objectStore('streamIcons').put(
            {
              icons: [
                {
                  streamId: 'home',
                  emoji: '🛒',
                  color: 'green',
                  imageId: null,
                },
              ],
              savedAt: new Date().toISOString(),
            },
            'a',
          );
          tx.oncomplete = () => resolve();
        };
      }),
  );

  // #282: only the `/v1/*` API calls go down (aborted, see
  // e2e/offline.spec.ts); the document itself still loads from the test
  // server, same as a real disconnect behind a cached app shell.
  network.down = true;
  await page.reload();
  await expect(
    list.getByRole('button', { name: /^Einkauf/u }).getByText('🛒'),
  ).toBeVisible();
  await page.getByRole('button', { name: /^Einkauf/u }).click();
  // #340: „Stream bearbeiten“ opens via a tap on the stream header now.
  await openStreamEditor(page);
  const manager = page.getByRole('dialog', { name: 'Stream bearbeiten' });
  await expect(
    manager.getByRole('button', { name: 'Icon ändern' }),
  ).toBeDisabled();
  network.down = false;
});

test(
  'fresh login then offline: icon and folder cache writes are not lost ' +
    'on the very first write after login (#325 Teil 1)',
  async ({ page }) => {
    const streams = [stream('home', 'Einkauf'), stream('garden', 'Garten')];
    const { network } = setupIconBackend(page, streams, [
      { streamId: 'home', emoji: '🛒', color: 'green', imageId: null },
    ]);
    // A folder with the stream already assigned, as the server would
    // answer right after login (ADR-36 §4) — no IndexedDB seeding below,
    // unlike the test above: this reproduces the lost-first-write race
    // from a genuinely fresh session instead of working around it.
    void page.route('**/v1/archived-streams', (route) =>
      route.fulfill({ json: { streamIds: [] } }),
    );
    void page.route('**/v1/folders', (route) => {
      if (network.down) return route.abort('internetdisconnected');
      if (route.request().method() !== 'GET') return route.fallback();
      return route.fulfill({
        json: {
          revision: '0',
          folders: [
            {
              folderId: 'f1',
              name: 'Projekte',
              createdAt: '2030-01-01T00:00:00Z',
            },
          ],
          assignments: [{ streamId: 'home', folderId: 'f1' }],
        },
      });
    });

    await page.goto('/');
    const list = page.getByRole('list', { name: 'Streams' });
    const folderRow = list.locator('li.folder').filter({ hasText: 'Projekte' });
    await expect(folderRow).toBeVisible();
    await expect(folderRow.getByText('🛒')).toBeVisible();

    // #282: only the `/v1/*` API calls go down (aborted, see
    // e2e/offline.spec.ts); the document itself still loads from the test
    // server, same as a real disconnect behind a cached app shell.
    network.down = true;
    await page.reload();
    const folderRowOffline = list
      .locator('li.folder')
      .filter({ hasText: 'Projekte' });
    await expect(folderRowOffline).toBeVisible();
    await expect(folderRowOffline.getByText('🛒')).toBeVisible();
    network.down = false;
  },
);

test('folder front shows the top (most recently active) stream\u2019s avatar (#327)', async ({
  page,
}) => {
  const streams = [
    stream('old', 'Alt', 'owner', '2030-01-01T00:00:00.000Z'),
    stream('new', 'Neu', 'owner', '2030-06-01T00:00:00.000Z'),
  ];
  setupIconBackend(page, streams, [
    { streamId: 'new', emoji: '🛒', color: 'green', imageId: null },
  ]);
  await page.route('**/v1/archived-streams', (route) =>
    route.fulfill({ json: { streamIds: [] } }),
  );
  await page.route('**/v1/folders', (route) =>
    route.fulfill({
      json: {
        revision: '1',
        folders: [
          {
            folderId: 'f1',
            name: 'Projekte',
            createdAt: '2030-01-01T00:00:00Z',
          },
        ],
        assignments: [
          { streamId: 'old', folderId: 'f1' },
          { streamId: 'new', folderId: 'f1' },
        ],
      },
    }),
  );
  await page.goto('/');
  const folderRow = page.getByRole('button', { name: /^Projekte/u });
  await expect(folderRow).toBeVisible();
  await expect(folderRow.locator('.layer-front').getByText('🛒')).toBeVisible();
});

for (const width of [320, 360, 384, 390, 1200]) {
  test(`stream row and icon dialog have no horizontal overflow at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const streams = [stream('home', 'Einkauf'), stream('garden', 'Garten')];
    setupIconBackend(page, streams, [
      { streamId: 'home', emoji: '🛒', color: 'green', imageId: null },
    ]);
    // #388: hold the emoji data back, so the picker is measured while it
    // still loads – the state a slow connection shows.
    let releaseData = () => {};
    const dataReleased = new Promise<void>(
      (resolve) => (releaseData = resolve),
    );
    await page.route('**/emoji/*/data.json', async (route) => {
      await dataReleased;
      await route.continue();
    });
    const foreignRequests: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.protocol.startsWith('http') && url.hostname !== '127.0.0.1')
        foreignRequests.push(url.href);
    });
    await page.goto('/');
    const list = page.getByRole('list', { name: 'Streams' });
    await expect(list.getByText('Einkauf')).toBeVisible();
    const overflowAfterList = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflowAfterList).toBeLessThanOrEqual(1);

    await page.getByRole('button', { name: /^Einkauf/u }).click();
    const { iconDialog } = await openIconDialog(page);
    const overflowWithDialog = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflowWithDialog).toBeLessThanOrEqual(1);
    const box = await iconDialog.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    // #339: with the picker closed the whole dialog fits without
    // vertical scrolling (measured on the dialog itself).
    const fitsClosed = await iconDialog.evaluate(
      (dialog) => dialog.scrollHeight <= dialog.clientHeight,
    );
    expect(fitsClosed).toBe(true);
    await openEmojiPicker(iconDialog);
    // #333: measure the dialog's OWN content (the page itself never scrolled;
    // the dialog did).
    await expect(
      page.locator('emoji-picker').getByRole('combobox'),
    ).toBeVisible();
    const measure = () =>
      iconDialog.evaluate((dialog) => {
        const right = dialog.getBoundingClientRect().right;
        const picker = dialog.querySelector('emoji-picker');
        const nodes = [
          ...dialog.querySelectorAll('*'),
          ...(picker?.shadowRoot?.querySelectorAll('*') ?? []),
        ];
        return {
          scroll: dialog.scrollWidth - dialog.clientWidth,
          sticking: nodes
            .filter((node) => node.getBoundingClientRect().right > right + 1)
            .map((node) => `${node.tagName}.${String(node.className)}`),
        };
      });
    const loading = await measure();
    expect(loading.scroll).toBeLessThanOrEqual(0);
    expect(loading.sticking).toEqual([]);

    releaseData();
    await expect(
      page.locator('emoji-picker').locator('.emoji-menu button').first(),
    ).toBeVisible();
    const loaded = await measure();
    expect(loaded.scroll).toBeLessThanOrEqual(0);
    expect(loaded.sticking).toEqual([]);
    // A second opening creates the element with the module already defined.
    const toggle = iconDialog.getByRole('button', { name: 'Emoji wählen' });
    await toggle.click();
    await expect(page.locator('emoji-picker')).toHaveCount(0);
    await toggle.click();
    await expect(
      page.locator('emoji-picker').locator('.emoji-menu button').first(),
    ).toBeVisible();
    // ADR-38 §5: the picker's data is self-hosted, never fetched elsewhere.
    expect(foreignRequests).toEqual([]);
  });
}

/** A minimal valid PNG (1×1), used as the file `setInputFiles` picks. */
const PHOTO_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

/** Picks `PHOTO_PNG` via the dialog's hidden file input. */
async function choosePhoto(
  page: Page,
  iconDialog: ReturnType<Page['getByRole']>,
) {
  const input = iconDialog.locator('input[type="file"]');
  await input.setInputFiles({
    name: 'photo.png',
    mimeType: 'image/png',
    buffer: PHOTO_PNG,
  });
}

test('owner picks a photo, Übernehmen: avatar in the list and header show an <img>', async ({
  page,
}) => {
  const streams = [stream('home', 'Einkauf'), stream('garden', 'Garten')];
  setupIconBackend(page, streams);
  await page.goto('/');
  const list = page.getByRole('list', { name: 'Streams' });
  await expect(list.getByText('Einkauf')).toBeVisible();
  await page.getByRole('button', { name: /^Einkauf/u }).click();
  const { manager, iconDialog } = await openIconDialog(page);

  await choosePhoto(page, iconDialog);
  await expect(iconDialog.locator('.preview img')).toBeVisible();
  await iconDialog.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(iconDialog).toBeHidden();
  await manager.getByRole('button', { name: 'Schließen', exact: true }).click();

  await expect(page.locator('.stream-title-row img')).toBeVisible();
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await expect(
    list.getByRole('button', { name: /^Einkauf/u }).locator('img'),
  ).toBeVisible();
});

test('a member sees the icon image but no „Icon ändern“ button', async ({
  page,
}) => {
  const streams = [
    stream('home', 'Einkauf', 'editor'),
    stream('garden', 'Garten', 'editor'),
  ];
  const owned = setupIconBackend(page, streams, [
    { streamId: 'home', emoji: null, color: 'green', imageId: 'img-1' },
  ]);
  owned.uploaded.add('img-1');
  await page.goto('/');
  const list = page.getByRole('list', { name: 'Streams' });
  await expect(
    list.getByRole('button', { name: /^Einkauf/u }).locator('img'),
  ).toBeVisible();
  await page.getByRole('button', { name: /^Einkauf/u }).click();
  // #340: „Stream bearbeiten“ opens via a tap on the stream header now.
  await openStreamEditor(page);
  const manager = page.getByRole('dialog', { name: 'Stream bearbeiten' });
  await expect(
    manager.getByRole('button', { name: 'Icon ändern' }),
  ).toHaveCount(0);
});

test('a thumb that 404s falls back to the letter on the colour, no broken image', async ({
  page,
}) => {
  const streams = [stream('home', 'Einkauf'), stream('garden', 'Garten')];
  setupIconBackend(
    page,
    streams,
    [{ streamId: 'home', emoji: null, color: 'green', imageId: 'img-1' }],
    { missingThumb: true },
  );
  await page.goto('/');
  const list = page.getByRole('list', { name: 'Streams' });
  const row = list.getByRole('button', { name: /^Einkauf/u });
  await expect(row.getByText('E', { exact: true })).toBeVisible();
  await expect(row.locator('img')).toHaveCount(0);
});

test('offline after one online load: the icon image is still shown from the blob cache', async ({
  page,
}) => {
  const streams = [stream('home', 'Einkauf'), stream('garden', 'Garten')];
  const { network } = setupIconBackend(page, streams);
  await page.goto('/');
  const list = page.getByRole('list', { name: 'Streams' });
  await expect(list.getByText('Einkauf')).toBeVisible();
  await page.getByRole('button', { name: /^Einkauf/u }).click();
  const { manager, iconDialog } = await openIconDialog(page);
  await choosePhoto(page, iconDialog);
  await iconDialog.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(iconDialog).toBeHidden();
  await manager.getByRole('button', { name: 'Schließen', exact: true }).click();
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await expect(
    list.getByRole('button', { name: /^Einkauf/u }).locator('img'),
  ).toBeVisible();

  // The visible <img> may still be the online route; wait until the thumb
  // blob is really stored (setImage caches it right away) before going
  // offline – otherwise this races the IndexedDB write (CI flake).
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            new Promise<number>((resolve) => {
              const req = indexedDB.open('dream-stream-offline');
              req.onsuccess = () => {
                const read = req.result
                  .transaction(['streamIcons'], 'readonly')
                  .objectStore('streamIcons')
                  .getAll();
                read.onsuccess = () =>
                  resolve(
                    (read.result as { thumbs?: unknown[] }[]).reduce(
                      (sum, record) => sum + (record.thumbs?.length ?? 0),
                      0,
                    ),
                  );
                read.onerror = () => resolve(0);
              };
              req.onerror = () => resolve(0);
            }),
        ),
      { timeout: 10_000 },
    )
    .toBe(1);

  network.down = true;
  await page.reload();
  await expect(
    list.getByRole('button', { name: /^Einkauf/u }).locator('img'),
  ).toBeVisible();
  network.down = false;
});

test('„Bild entfernen“ sets the icon back to the letter on its colour', async ({
  page,
}) => {
  const streams = [stream('home', 'Einkauf'), stream('garden', 'Garten')];
  const owned = setupIconBackend(page, streams, [
    { streamId: 'home', emoji: null, color: 'green', imageId: 'img-1' },
  ]);
  owned.uploaded.add('img-1');
  await page.goto('/');
  const list = page.getByRole('list', { name: 'Streams' });
  await expect(
    list.getByRole('button', { name: /^Einkauf/u }).locator('img'),
  ).toBeVisible();
  await page.getByRole('button', { name: /^Einkauf/u }).click();
  const { manager, iconDialog } = await openIconDialog(page);
  await expect(iconDialog.locator('.preview img')).toBeVisible();
  await iconDialog.getByRole('button', { name: 'Bild entfernen' }).click();
  await expect(iconDialog.locator('.preview img')).toHaveCount(0);
  await iconDialog.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(iconDialog).toBeHidden();
  await manager.getByRole('button', { name: 'Schließen', exact: true }).click();
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await expect(
    list.getByRole('button', { name: /^Einkauf/u }).getByText('E', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    list.getByRole('button', { name: /^Einkauf/u }).locator('img'),
  ).toHaveCount(0);
});

for (const width of [320, 360, 384, 390, 1200]) {
  test(`icon dialog with a picked photo has no horizontal overflow at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const streams = [stream('home', 'Einkauf'), stream('garden', 'Garten')];
    setupIconBackend(page, streams);
    await page.goto('/');
    const list = page.getByRole('list', { name: 'Streams' });
    await expect(list.getByText('Einkauf')).toBeVisible();
    await page.getByRole('button', { name: /^Einkauf/u }).click();
    const { iconDialog } = await openIconDialog(page);
    await choosePhoto(page, iconDialog);
    await expect(iconDialog.locator('.preview img')).toBeVisible();
    const overflowWithDialog = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflowWithDialog).toBeLessThanOrEqual(1);
    const box = await iconDialog.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    const inside = await iconDialog.evaluate((dialog) => {
      const right = dialog.getBoundingClientRect().right;
      return (
        dialog.scrollWidth - dialog.clientWidth <= 0 &&
        [...dialog.querySelectorAll('*')].every(
          (node) => node.getBoundingClientRect().right <= right + 1,
        )
      );
    });
    expect(inside).toBe(true);
  });
}

/**
 * #339 Part 2: with a landscape (600×300) and a portrait (300×600) source
 * image, the preview `<img>` must still fill the 72×72 avatar box exactly
 * (object-fit: cover, no stretching into an oval) and the avatar's own
 * background becomes transparent once it has loaded (no colour fringe
 * behind the photo).
 */
for (const [label, width, height] of [
  ['landscape', 600, 300],
  ['portrait', 300, 600],
] as const) {
  test(`${label} photo (${width}×${height}): preview stays 72×72 round, colour transparent after load (#339)`, async ({
    page,
  }) => {
    const streams = [stream('home', 'Einkauf'), stream('garden', 'Garten')];
    setupIconBackend(page, streams);
    await page.goto('/');
    const list = page.getByRole('list', { name: 'Streams' });
    await expect(list.getByText('Einkauf')).toBeVisible();
    await page.getByRole('button', { name: /^Einkauf/u }).click();
    const { iconDialog } = await openIconDialog(page);

    const buffer = await sharp({
      create: {
        width,
        height,
        channels: 3,
        background: { r: 10, g: 120, b: 200 },
      },
    })
      .png()
      .toBuffer();
    await iconDialog.locator('input[type="file"]').setInputFiles({
      name: `${label}.png`,
      mimeType: 'image/png',
      buffer,
    });
    const avatar = iconDialog.locator('.preview-avatar .avatar');
    const img = iconDialog.locator('.preview-avatar img');
    await expect(img).toBeVisible();

    const avatarBox = await avatar.boundingBox();
    const imgBox = await img.boundingBox();
    expect(avatarBox).not.toBeNull();
    expect(imgBox).not.toBeNull();
    expect(Math.round(avatarBox!.width)).toBe(72);
    expect(Math.round(avatarBox!.height)).toBe(72);
    expect(Math.round(imgBox!.width)).toBe(72);
    expect(Math.round(imgBox!.height)).toBe(72);
    expect(Math.abs(avatarBox!.x - imgBox!.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(avatarBox!.y - imgBox!.y)).toBeLessThanOrEqual(1);

    const background = await avatar.evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    );
    expect(background).toBe('rgba(0, 0, 0, 0)');
  });
}

// #343: a tap on the avatar in „Stream bearbeiten“ opens the icon dialog;
// there is no separate text button „Icon ändern“ any more.
test('the avatar itself is the „Icon ändern“ button', async ({ page }) => {
  setupIconBackend(page, [
    stream('home', 'Einkauf'),
    stream('garden', 'Garten'),
  ]);
  await page.goto('/');
  await page.getByRole('button', { name: /^Einkauf/u }).click();
  // #340: „Stream bearbeiten“ opens via a tap on the stream header now.
  await openStreamEditor(page);
  const manager = page.getByRole('dialog', { name: 'Stream bearbeiten' });
  const edit = manager.getByRole('button', { name: 'Icon ändern' });
  await expect(edit.locator('.avatar')).toHaveCount(1);
  await expect(manager.getByText('Icon ändern', { exact: true })).toHaveCount(
    0,
  );
  await edit.click();
  await expect(page.getByRole('dialog', { name: 'Icon' })).toBeVisible();
});
