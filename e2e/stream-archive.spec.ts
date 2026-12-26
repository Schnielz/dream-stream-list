import { expect, test, type Page } from '@playwright/test';

/**
 * ADR-40 (#284): the personal stream archive in the built app, against a
 * small in-memory mock (same pattern as `folder-management.spec.ts`).
 */
const stream = (streamId: string, name: string, lastActivityAt: string) => ({
  streamId,
  name,
  createdAt: '2030-01-01T00:00:00Z',
  lastActivityAt,
  role: 'owner',
  revision: '0',
  orderRevision: '0',
});

async function mockServer(page: Page) {
  const archived = new Set<string>();
  /** The `archive` parameter of every search request. */
  const searches: (string | null)[] = [];
  const network = { down: false };
  const streams = [
    stream('home', 'Einkauf', '2030-01-02T00:00:00.000Z'),
    stream('garden', 'Garten', '2030-01-03T00:00:00.000Z'),
  ];
  await page.route('**/v1/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    // Routed requests bypass Chromium's offline emulation; fail them here.
    if (network.down) return route.abort('internetdisconnected');
    if (path === '/v1/auth/session')
      return route.fulfill({
        json: {
          accountId: 'a',
          username: 'test',
          defaultStreamId: 'home',
          authenticationGeneration: '1',
          sessionExpiresAt: '2030-01-01T00:00:00Z',
        },
      });
    if (path === '/v1/streams') return route.fulfill({ json: { streams } });
    if (/^\/v1\/streams\/[^/]+\/entries$/u.test(path))
      return route.fulfill({
        json: {
          precondition: 'p',
          revision: '0',
          orderRevision: '0',
          order: [],
          entries: [],
        },
      });
    if (path === '/v1/stream-icons')
      return route.fulfill({ json: { icons: [] } });
    if (path === '/v1/folders')
      return route.fulfill({
        json: {
          revision: '1',
          folders: [
            {
              folderId: 'projects',
              name: 'Projekte',
              createdAt: '2030-01-01T00:00:00Z',
            },
          ],
          assignments: [{ streamId: 'garden', folderId: 'projects' }],
        },
      });
    if (path === '/v1/archived-streams')
      return route.fulfill({ json: { streamIds: [...archived] } });
    if (path.startsWith('/v1/archived-streams/')) {
      const streamId = path.split('/').pop()!;
      const body = request.postDataJSON() as { archived: boolean };
      if (body.archived) archived.add(streamId);
      else archived.delete(streamId);
      return route.fulfill({ json: { streamIds: [...archived] } });
    }
    if (path === '/v1/search') {
      const mode = url.searchParams.get('archive');
      searches.push(mode);
      const [streamId, streamName] =
        mode === 'only' ? ['garden', 'Garten'] : ['home', 'Einkauf'];
      return route.fulfill({
        json: {
          hits: [
            {
              streamId,
              streamName,
              entryId: `${streamId}-1`,
              type: 'item',
              checked: false,
              text: 'Samen kaufen',
            },
          ],
          truncated: false,
        },
      });
    }
    return route.fulfill({ status: 404, json: { code: 'NOT_FOUND' } });
  });
  return { archived, searches, network };
}

const toggle = (page: Page) =>
  page.getByRole('button', { name: 'Archiv', exact: true });
const list = (page: Page) => page.getByRole('list', { name: 'Streams' });
const options = (page: Page, name: string) =>
  page.getByRole('button', { name: `Optionen für ${name}` });

async function archiveGarden(page: Page): Promise<void> {
  await list(page).locator('.folder-row').click();
  await options(page, 'Garten').click();
  await page.getByRole('button', { name: 'Archivieren', exact: true }).click();
  await expect(options(page, 'Garten')).toHaveCount(0);
  await page.getByRole('button', { name: 'Ordner verlassen' }).click();
}

test('archive, find only there, open, come back and restore', async ({
  page,
}) => {
  const { searches } = await mockServer(page);
  await page.goto('/');
  await expect(toggle(page)).toHaveCount(0);
  await expect(list(page).locator('.folder-count')).toHaveText('1 Stream');

  await archiveGarden(page);
  await expect(list(page).locator('.folder-count')).toHaveText('0 Streams');
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');

  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { name: 'Archiv' })).toBeVisible();
  await expect(options(page, 'Garten')).toBeVisible();
  await expect(list(page).locator('.folder-suffix')).toContainText('Projekte');
  await expect(options(page, 'Einkauf')).toHaveCount(0);

  const box = page.getByRole('searchbox', { name: 'Archiv durchsuchen' });
  await box.fill('a');
  const hits = page.getByRole('list', { name: 'Treffer in Einträgen' });
  await expect(hits).toContainText('Garten');
  expect(searches).toEqual(['only']);
  // Switching the filter searches again at once, in the other part.
  await toggle(page).click();
  await expect(hits).toContainText('Einkauf');
  expect(searches).toEqual(['only', 'exclude']);
  await toggle(page).click();
  await expect(hits).toContainText('Garten');
  await box.fill('');

  await list(page)
    .getByRole('button', { name: /^Garten/u })
    .click();
  await expect(page.locator('.stream-title')).toHaveText('Garten');
  await expect(page.locator('.archived-tag')).toHaveText('Archiviert');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Archiv' })).toBeVisible();
  // The header arrow returns into the archive, too.
  await list(page)
    .getByRole('button', { name: /^Garten/u })
    .click();
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await expect(page.getByRole('heading', { name: 'Archiv' })).toBeVisible();
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');

  await options(page, 'Garten').click();
  await page.getByRole('button', { name: 'Wiederherstellen' }).click();
  await expect(page.getByText('Keine archivierten Streams.')).toBeVisible();
  await expect(toggle(page)).toBeFocused();
  // Back switches the filter off; the toggle goes with the last archived one.
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Streams' })).toBeVisible();
  await expect(toggle(page)).toHaveCount(0);
  await list(page).locator('.folder-row').click();
  await expect(options(page, 'Garten')).toBeVisible();
});

test.describe('offline', () => {
  // The suite blocks service workers; the offline start needs the app shell.
  test.use({ serviceWorkers: 'allow' });

  test('the archive is readable offline and cannot be changed', async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000);
    const { archived, network } = await mockServer(page);
    archived.add('garden');
    await page.goto('/');
    // Wait until the service worker controls the page (shell cached).
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), {
        timeout: 40_000,
      })
      .toBe(true);
    await expect(toggle(page)).toBeVisible();
    await page.waitForLoadState('networkidle');
    await context.setOffline(true);
    network.down = true;
    await page.reload();
    await expect(toggle(page)).toBeVisible();
    await expect(options(page, 'Garten')).toHaveCount(0);
    await toggle(page).click();
    await options(page, 'Garten').click();
    await expect(
      page.getByRole('button', { name: 'Wiederherstellen' }),
    ).toBeDisabled();
  });
});

for (const width of [320, 390, 1200]) {
  test(`toggle and both views fit ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    const { archived } = await mockServer(page);
    archived.add('garden');
    await page.goto('/');
    const fits = async () => {
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);
      const box = (await toggle(page).boundingBox())!;
      const input = (await page.getByRole('searchbox').boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeCloseTo(input.height, 0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    };
    await expect(toggle(page)).toBeVisible();
    await fits();
    await toggle(page).click();
    await expect(options(page, 'Garten')).toBeVisible();
    await fits();
  });
}
