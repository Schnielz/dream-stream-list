import { expect, test, type Page } from '@playwright/test';

/** ADR-44 (#391): stream pins and the start on the overview. */
interface MockStream {
  streamId: string;
  name: string;
  createdAt: string;
  lastActivityAt: string;
  role: 'owner';
  revision: string;
  orderRevision: string;
}
const stream = (streamId: string, name: string, day: number): MockStream => ({
  streamId,
  name,
  createdAt: '2030-01-01T00:00:00Z',
  lastActivityAt: `2030-02-${String(day).padStart(2, '0')}T00:00:00.000Z`,
  role: 'owner',
  revision: '0',
  orderRevision: '0',
});

/** In-memory server; pins are dropped with their level as the API does. */
async function backend(page: Page, streams: MockStream[]) {
  const pins = new Set<string>();
  const folders = [
    { folderId: 'f1', name: 'Projekte', createdAt: '2030-01-01T00:00:00Z' },
  ];
  const assigned = new Map<string, string>([['in', 'f1']]);
  let revision = 1;
  const folderState = () => ({
    revision: String(revision),
    folders,
    assignments: [...assigned].map(([streamId, folderId]) => ({
      streamId,
      folderId,
    })),
  });
  const level = (id: string) => assigned.get(id) ?? '';
  await page.route('**/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const id = path.split('/').pop()!;
    if (path === '/v1/auth/session')
      return route.fulfill({
        json: {
          accountId: 'a',
          defaultStreamId: 'std',
          authenticationGeneration: '1',
          sessionExpiresAt: '2999-01-01T00:00:00Z',
        },
      });
    if (path === '/v1/streams') return route.fulfill({ json: { streams } });
    if (path === '/v1/folders') return route.fulfill({ json: folderState() });
    if (path.startsWith('/v1/folder-assignments/')) {
      const { folderId } = request.postDataJSON() as {
        folderId: string | null;
      };
      if (folderId) assigned.set(id, folderId);
      else assigned.delete(id);
      pins.delete(id);
      revision++;
      return route.fulfill({ json: folderState() });
    }
    if (path === '/v1/stream-previews')
      return route.fulfill({ json: { previews: [] } });
    if (path === '/v1/hidden-open-counts')
      return route.fulfill({ json: { streamIds: [] } });
    if (path === '/v1/pinned-streams')
      return route.fulfill({ json: { streamIds: [...pins] } });
    if (path.startsWith('/v1/pinned-streams/')) {
      const { pinned } = request.postDataJSON() as { pinned: boolean };
      const full =
        [...pins].filter((other) => level(other) === level(id)).length >= 5;
      if (pinned && !pins.has(id) && full)
        return route.fulfill({
          status: 409,
          json: { error: { code: 'PIN_LIMIT', message: 'full' } },
        });
      if (pinned) pins.add(id);
      else pins.delete(id);
      return route.fulfill({ json: { streamIds: [...pins] } });
    }
    if (path === '/v1/archived-streams')
      return route.fulfill({ json: { streamIds: [] } });
    if (path === '/v1/stream-icons')
      return route.fulfill({ json: { icons: [] } });
    if (path.endsWith('/entries'))
      return route.fulfill({
        json: {
          precondition: 'p',
          revision: '0',
          orderRevision: '0',
          order: [],
          entries: [],
        },
      });
    if (request.method() === 'DELETE' && path === `/v1/streams/${id}`) {
      streams.splice(
        streams.findIndex((s) => s.streamId === id),
        1,
      );
      pins.delete(id);
      return route.fulfill({ json: { deleted: true, streamId: id } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
}

const names = (page: Page) =>
  page.locator('app-stream-list ul[aria-label="Streams"] .name');
async function choose(page: Page, name: string, action: string) {
  await page
    .getByRole('button', { name: `Optionen für ${name}`, exact: true })
    .click();
  await page
    .locator('.stream-menu')
    .getByRole('button', { name: action, exact: true })
    .click();
}
const fits = (page: Page) =>
  page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );

test('pins five streams per level, refuses the sixth, releases on a move (320px)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const streams = [
    ...Array.from({ length: 6 }, (_, i) =>
      stream(`s${i + 1}`, `Liste ${i + 1}`, i + 1),
    ),
    stream(
      'std',
      'Standardstream mit einem sehr langen Namen, der gekürzt wird',
      20,
    ),
    stream('in', 'Bauplan', 8),
  ];
  await backend(page, streams);
  await page.goto('/');
  await expect(page.locator('.stream-title')).toHaveCount(0);
  await expect(names(page).first()).toContainText('Standardstream');

  for (const n of [1, 2, 3, 4, 5]) await choose(page, `Liste ${n}`, 'Anpinnen');
  // Pinned first, by activity among themselves; then streams and folders.
  await expect(names(page)).toHaveText([
    'Liste 5',
    'Liste 4',
    'Liste 3',
    'Liste 2',
    'Liste 1',
    /^Standardstream/u,
    'Projekte',
    'Liste 6',
  ]);
  await expect(page.locator('.pin-marker')).toHaveCount(5);
  await expect(
    page.getByRole('button', { name: /^Liste 1 .*angepinnt/u }),
  ).toBeVisible();
  expect(await fits(page)).toBe(true);

  await choose(page, 'Liste 6', 'Anpinnen');
  await expect(page.locator('app-stream-list .notice')).toHaveText(
    'Hier sind schon 5 Streams angepinnt. Löse zuerst einen.',
  );
  await expect(page.locator('.pin-marker')).toHaveCount(5);
  expect(await fits(page)).toBe(true);

  // A folder is its own level and pins only reorder inside it.
  await page.locator('.folder-row').click();
  await choose(page, 'Bauplan', 'Anpinnen');
  await expect(page.locator('.pin-marker')).toHaveCount(1);
  await page.getByRole('button', { name: 'Ordner verlassen' }).click();

  // Moving into the folder loses the pin.
  await choose(page, 'Liste 1', 'In Ordner verschieben …');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Projekte', exact: true })
    .click();
  await expect(page.locator('.pin-marker')).toHaveCount(4);
  await page.locator('.folder-row').click();
  await expect(names(page)).toHaveText(['Bauplan', 'Liste 1']);
  await expect(page.locator('.pin-marker')).toHaveCount(1);

  // Tapping the pin unpins at once, without opening the stream or a menu.
  await page
    .getByRole('button', { name: 'Pin von Bauplan lösen', exact: true })
    .click();
  await expect(page.locator('.pin-marker')).toHaveCount(0);
  await expect(page.locator('.stream-title')).toHaveCount(0);
  await expect(page.locator('.stream-menu')).toHaveCount(0);
  expect(await fits(page)).toBe(true);
});

test('starts on the overview and deletes the former default stream (320px)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await backend(page, [stream('std', 'Standardstream', 1)]);
  await page.goto('/');
  await expect(names(page)).toHaveText(['Standardstream', 'Projekte']);
  await expect(page.locator('.stream-title')).toHaveCount(0);
  await page
    .getByRole('button', { name: /^Standardstream/u })
    .first()
    .click();
  await page.getByRole('button', { name: /^Stream bearbeiten:/u }).click();
  const dialog = page.getByRole('dialog', { name: 'Stream bearbeiten' });
  await dialog.getByRole('button', { name: 'Stream löschen …' }).click();
  await dialog.getByRole('button', { name: 'Endgültig löschen' }).click();
  // No stream left: a usable overview, no error and no composer.
  await expect(names(page)).toHaveText(['Projekte']);
  await expect(page.locator('.composer-input')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Neuer Stream' }),
  ).toBeEnabled();
  await expect(
    page.getByRole('button', { name: 'Neuer Ordner' }),
  ).toBeEnabled();
  await page.reload();
  await expect(names(page)).toHaveText(['Projekte']);
  await expect(page.getByText(/fehlgeschlagen|nicht geladen/u)).toHaveCount(0);
  expect(await fits(page)).toBe(true);
});

test('a share target without any stream offers nothing to save into', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await backend(page, []);
  // nginx answers /share with the app shell; the static test server does not.
  await page.route(
    (url) => url.pathname === '/share',
    (route) =>
      route.fulfill({
        contentType: 'text/html',
        path: 'apps/web/dist/web/browser/index.html',
      }),
  );
  await page.goto('/share?title=&text=Hallo&url=');
  await expect(page.getByRole('textbox', { name: 'Eintragstext' })).toHaveValue(
    'Hallo',
  );
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Speichern' })).toBeDisabled();
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(names(page)).toHaveText(['Projekte']);
  expect(errors).toEqual([]);
});
