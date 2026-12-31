import { expect, test, type Page } from '@playwright/test';

/**
 * ADR-46 (#432): the open count per stream and archiving from „Stream
 * bearbeiten“ in the built app, against a small in-memory mock.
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
  const hidden = new Set<string>();
  const archived = new Set<string>();
  const pins = new Set<string>(['garden']);
  const streams = [
    stream('home', 'Einkauf', '2030-01-02T00:00:00.000Z'),
    stream('garden', 'Garten', '2030-01-03T00:00:00.000Z'),
  ];
  await page.route('**/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const id = path.split('/').pop()!;
    if (path === '/v1/auth/session')
      return route.fulfill({
        json: {
          accountId: 'a',
          username: 'test',
          defaultStreamId: 'home',
          authenticationGeneration: '1',
          sessionExpiresAt: '2999-01-01T00:00:00Z',
        },
      });
    if (path === '/v1/streams') return route.fulfill({ json: { streams } });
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
    if (path === '/v1/stream-previews')
      return route.fulfill({
        json: {
          previews: streams.map((s) => ({
            streamId: s.streamId,
            last: null,
            openCount: 3,
          })),
        },
      });
    if (path === '/v1/hidden-open-counts')
      return route.fulfill({ json: { streamIds: [...hidden] } });
    if (path.startsWith('/v1/hidden-open-counts/')) {
      const body = request.postDataJSON() as { hidden: boolean };
      if (body.hidden) hidden.add(id);
      else hidden.delete(id);
      return route.fulfill({ json: { streamIds: [...hidden] } });
    }
    if (path === '/v1/archived-streams')
      return route.fulfill({ json: { streamIds: [...archived] } });
    if (path.startsWith('/v1/archived-streams/')) {
      const body = request.postDataJSON() as { archived: boolean };
      if (body.archived) {
        archived.add(id);
        pins.delete(id);
      } else archived.delete(id);
      return route.fulfill({ json: { streamIds: [...archived] } });
    }
    if (path === '/v1/pinned-streams')
      return route.fulfill({ json: { streamIds: [...pins] } });
    if (path === '/v1/folders')
      return route.fulfill({
        json: { revision: '0', folders: [], assignments: [] },
      });
    if (path === '/v1/stream-icons')
      return route.fulfill({ json: { icons: [] } });
    return route.fulfill({ status: 404, json: { code: 'NOT_FOUND' } });
  });
  return { hidden, archived };
}

const row = (page: Page, name: string) =>
  page.locator('app-stream-list button.row', { hasText: name });
const openSettings = async (page: Page) => {
  await page.getByRole('button', { name: /^Stream bearbeiten:/u }).click();
  return page.getByRole('dialog', { name: 'Stream bearbeiten' });
};

test('hide the open count in the menu, keep it over a reload, show it in the dialog', async ({
  page,
}) => {
  const { hidden } = await mockServer(page);
  await page.goto('/');
  await expect(row(page, 'Garten').locator('.count')).toContainText('3 offen');

  await page.getByRole('button', { name: 'Optionen für Garten' }).click();
  await page
    .getByRole('button', { name: 'Offene Anzahl ausblenden', exact: true })
    .click();
  await expect(row(page, 'Garten').locator('.count')).toHaveCount(0);
  await expect(row(page, 'Garten')).not.toContainText('offen');
  await expect(row(page, 'Einkauf').locator('.count')).toHaveCount(1);
  expect([...hidden]).toEqual(['garden']);

  await page.reload();
  await expect(row(page, 'Einkauf').locator('.count')).toHaveCount(1);
  await expect(row(page, 'Garten').locator('.count')).toHaveCount(0);

  await row(page, 'Garten').click();
  const dialog = await openSettings(page);
  const toggle = dialog.getByRole('checkbox', {
    name: 'Offene Einträge in der Übersicht anzeigen',
  });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Schließen' }).click();
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await expect(row(page, 'Garten').locator('.count')).toContainText('3 offen');
});

test('archive and restore from the dialog, which stays open', async ({
  page,
}) => {
  const { archived } = await mockServer(page);
  await page.goto('/');
  await expect(page.locator('.pin-marker')).toHaveCount(1);
  await row(page, 'Garten').click();
  const dialog = await openSettings(page);

  await dialog
    .getByRole('button', { name: 'Archivieren', exact: true })
    .click();
  const restore = dialog.getByRole('button', {
    name: 'Wiederherstellen',
    exact: true,
  });
  await expect(restore).toBeFocused();
  await expect(page.locator('.archived-tag')).toHaveText('Archiviert');
  expect([...archived]).toEqual(['garden']);

  await restore.click();
  await expect(
    dialog.getByRole('button', { name: 'Archivieren', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.archived-tag')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Schließen' }).click();
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  // Archiving dropped the pin; restoring does not set it again.
  await expect(row(page, 'Garten')).toBeVisible();
  await expect(page.locator('.pin-marker')).toHaveCount(0);
});
