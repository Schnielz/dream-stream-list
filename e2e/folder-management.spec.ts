import { expect, test } from '@playwright/test';

interface MockStream {
  streamId: string;
  name: string;
  createdAt: string;
  lastActivityAt: string;
  role: 'owner';
  revision: string;
  orderRevision: string;
}
const stream = (streamId: string, name: string): MockStream => ({
  streamId,
  name,
  createdAt: '2030-01-01T00:00:00Z',
  lastActivityAt: '2030-01-01T00:00:00.000Z',
  role: 'owner',
  revision: '0',
  orderRevision: '0',
});

interface MockFolder {
  folderId: string;
  name: string;
  createdAt: string;
}
interface MockAssignment {
  streamId: string;
  folderId: string;
}

/**
 * ADR-36 (#283 part 2): a minimal in-memory folder backend behind
 * `page.route`, the same pattern as `e2e/stream-manager.spec.ts`. Every
 * mutation answers with the full `FolderState` (200, or 409 unchanged on
 * a revision mismatch), matching the real API's contract.
 */
function setupFolderBackend(
  page: import('@playwright/test').Page,
  streams: MockStream[],
) {
  let revision = 0;
  const folders: MockFolder[] = [];
  const assignments: MockAssignment[] = [];
  const state = () => ({
    revision: String(revision),
    folders: folders.map((f) => ({ ...f })),
    assignments: assignments.map((a) => ({ ...a })),
  });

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
  void page.route('**/v1/streams', (route) =>
    route.fulfill({ json: { streams } }),
  );
  void page.route('**/v1/streams/*/entries', (route) =>
    route.fulfill({
      json: {
        precondition: 'p',
        revision: '0',
        orderRevision: '0',
        order: [],
        entries: [],
      },
    }),
  );
  void page.route('**/v1/folders', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({ json: state() });
  });
  void page.route('**/v1/folders/*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()!;
    const body = route.request().postDataJSON() as {
      name?: string;
      revision: string;
    };
    if (body.revision !== String(revision))
      return route.fulfill({ status: 409, json: state() });
    if (route.request().method() === 'PUT') {
      const existing = folders.find((f) => f.folderId === id);
      if (existing) existing.name = body.name!;
      else
        folders.push({
          folderId: id,
          name: body.name!,
          createdAt: '2030-01-01T00:00:00Z',
        });
      revision++;
      return route.fulfill({ json: state() });
    }
    // DELETE
    const index = folders.findIndex((f) => f.folderId === id);
    if (index >= 0) folders.splice(index, 1);
    for (let i = assignments.length - 1; i >= 0; i--)
      if (assignments[i]!.folderId === id) assignments.splice(i, 1);
    revision++;
    return route.fulfill({ json: state() });
  });
  void page.route('**/v1/folder-assignments/*', (route) => {
    const streamId = new URL(route.request().url()).pathname.split('/').pop()!;
    const body = route.request().postDataJSON() as {
      folderId: string | null;
      revision: string;
    };
    if (body.revision !== String(revision))
      return route.fulfill({ status: 409, json: state() });
    const index = assignments.findIndex((a) => a.streamId === streamId);
    if (index >= 0) assignments.splice(index, 1);
    if (body.folderId) assignments.push({ streamId, folderId: body.folderId });
    revision++;
    return route.fulfill({ json: state() });
  });
}

test('a folder can be created, assigned to, collapsed and deleted', async ({
  page,
}) => {
  const streams = [stream('home', 'Einkauf'), stream('garden', 'Garten')];
  setupFolderBackend(page, streams);
  await page.goto('/');

  const list = page.getByRole('list', { name: 'Streams' });
  await expect(list.getByText('Einkauf')).toBeVisible();

  // Create a folder from the list head.
  await page.getByRole('button', { name: '+ Neuer Ordner' }).click();
  const nameDialog = page.getByRole('dialog', { name: 'Neuer Ordner' });
  await nameDialog.getByRole('textbox', { name: 'Name' }).fill('Projekte');
  await nameDialog.getByRole('button', { name: 'Anlegen' }).click();
  await expect(nameDialog).toBeHidden();
  await expect(list.getByText('Projekte')).toBeVisible();

  // Assign „Garten“ to it via the row menu (keyboard/screen-reader path).
  await page.getByRole('button', { name: 'Optionen für Garten' }).click();
  await page.getByRole('button', { name: 'In Ordner verschieben …' }).click();
  const moveDialog = page.getByRole('dialog', {
    name: 'In Ordner verschieben: Garten',
  });
  await moveDialog.getByRole('button', { name: 'Projekte' }).click();
  await expect(moveDialog).toBeHidden();

  const folderRow = list.locator('li.folder').filter({ hasText: 'Projekte' });
  await expect(folderRow.getByText('Garten')).toBeVisible();
  await expect(folderRow.locator('.folder-count')).toHaveText('1');

  // Collapse it, then reload: the collapse state survives (per device).
  await folderRow.locator('.disclosure').click();
  await expect(folderRow.getByText('Garten')).toBeHidden();
  await page.reload();
  const folderRowAfterReload = page
    .getByRole('list', { name: 'Streams' })
    .locator('li.folder')
    .filter({ hasText: 'Projekte' });
  await expect(folderRowAfterReload.getByText('Garten')).toBeHidden();

  // Searching for its content expands it even while collapsed.
  await page
    .getByPlaceholder('Streams und Einträge durchsuchen')
    .fill('garten');
  await expect(folderRowAfterReload.getByText('Garten')).toBeVisible();
  await page.getByPlaceholder('Streams und Einträge durchsuchen').fill('');

  // Deleting the folder is immediate and returns the stream to the top level.
  await folderRowAfterReload
    .getByRole('button', { name: 'Menü für Ordner Projekte' })
    .click();
  await page.getByRole('button', { name: 'Löschen' }).click();
  await expect(page.locator('li.folder')).toHaveCount(0);
  await expect(list.getByText('Garten')).toBeVisible();
});
