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
 * #307 (follow-up to ADR-36/#283 part 2): a minimal in-memory folder
 * backend behind `page.route`, the same pattern as
 * `e2e/stream-manager.spec.ts`. Every mutation answers with the full
 * `FolderState` (200, or 409 unchanged on a revision mismatch), matching
 * the real API's contract.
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

test('a folder can be created, entered, assigned to and deleted', async ({
  page,
}) => {
  const streams = [stream('home', 'Einkauf'), stream('garden', 'Garten')];
  setupFolderBackend(page, streams);
  await page.goto('/');

  const list = page.getByRole('list', { name: 'Streams' });
  await expect(list.getByText('Einkauf')).toBeVisible();

  // Create a folder from the FAB.
  await page.getByRole('button', { name: 'Neuer Ordner' }).click();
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
  await expect(folderRow).toContainText('1 Stream');
  await expect(list.getByText('Einkauf')).toBeVisible();
  // #307: no stream is shown nested under the folder row at the top level.
  await expect(folderRow.getByText('Garten')).toBeHidden();

  // #307: entering the folder shows only its own stream and a back header.
  await folderRow.locator('.folder-row').click();
  await expect(
    page.getByRole('button', { name: 'Projekte', exact: true }),
  ).toBeVisible();
  await expect(list.getByText('Garten')).toBeVisible();
  await expect(list.getByText('Einkauf')).toBeHidden();

  // Leaving the folder (header) returns to the top level.
  await page.getByRole('button', { name: 'Projekte', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Streams' })).toBeVisible();
  await expect(list.getByText('Einkauf')).toBeVisible();

  // Browser back also works once a folder is entered.
  await folderRow.locator('.folder-row').click();
  await expect(
    page.getByRole('button', { name: 'Projekte', exact: true }),
  ).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Streams' })).toBeVisible();

  // Searching for its content shows it flat with a folder suffix.
  await page
    .getByPlaceholder('Streams und Einträge durchsuchen')
    .fill('garten');
  await expect(list.getByText('Garten')).toBeVisible();
  await expect(list.locator('.folder-suffix')).toContainText('Projekte');
  await page.getByPlaceholder('Streams und Einträge durchsuchen').fill('');

  // Deleting the currently entered folder returns to the top level.
  await folderRow.locator('.folder-row').click();
  await page.getByRole('button', { name: 'Menü für Ordner Projekte' }).click();
  await page.getByRole('button', { name: 'Löschen' }).click();
  await expect(page.locator('li.folder')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Streams' })).toBeVisible();
  await expect(list.getByText('Garten')).toBeVisible();
});

test('dragging a stream onto a folder assigns it, and dropping outside restores it (#307 drop bug)', async ({
  page,
}) => {
  const streams = [stream('home', 'Einkauf'), stream('garden', 'Garten')];
  setupFolderBackend(page, streams);
  // Create the folder up front via the API so the drag target exists.
  await page.goto('/');
  await page.getByRole('button', { name: 'Neuer Ordner' }).click();
  const nameDialog = page.getByRole('dialog', { name: 'Neuer Ordner' });
  await nameDialog.getByRole('textbox', { name: 'Name' }).fill('Projekte');
  await nameDialog.getByRole('button', { name: 'Anlegen' }).click();
  await expect(nameDialog).toBeHidden();

  const list = page.getByRole('list', { name: 'Streams' });
  const sourceRow = list.locator('li', { hasText: 'Garten' }).first();
  const folderRow = list.locator('li.folder').filter({ hasText: 'Projekte' });

  // Abort (Escape) must restore the row cleanly without a write.
  const sourceBox = (await sourceRow.boundingBox())!;
  await page.mouse.move(
    sourceBox.x + sourceBox.width / 2,
    sourceBox.y + sourceBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    sourceBox.x + sourceBox.width / 2,
    sourceBox.y + sourceBox.height / 2 + 40,
    { steps: 5 },
  );
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(sourceRow).toBeVisible();
  await expect(folderRow).toContainText('0 Streams');

  // A real mouse drag onto the folder row must actually drop (the bug:
  // it used to stay floating forever because the dragged row had no
  // ancestor cdkDropList at all).
  const targetBox = (await folderRow.boundingBox())!;
  await page.mouse.move(
    sourceBox.x + sourceBox.width / 2,
    sourceBox.y + sourceBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    targetBox.x + targetBox.width / 2,
    targetBox.y + targetBox.height / 2,
    { steps: 10 },
  );
  await page.mouse.up();
  await expect(folderRow).toContainText('1 Stream');
  // Nothing stays floating: no element keeps a leftover drag transform.
  await expect(page.locator('.cdk-drag-preview')).toHaveCount(0);
  await expect(page.locator('li[style*="translate3d"]')).toHaveCount(0);

  // Taking it back out: drag onto the „← Projekte“ header inside the folder.
  await folderRow.locator('.folder-row').click();
  const back = page.getByRole('button', { name: 'Projekte', exact: true });
  const insideRow = list.locator('li', { hasText: 'Garten' }).first();
  const insideBox = (await insideRow.boundingBox())!;
  const backBox = (await back.boundingBox())!;
  await page.mouse.move(
    insideBox.x + insideBox.width / 2,
    insideBox.y + insideBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    backBox.x + backBox.width / 2,
    backBox.y + backBox.height / 2,
    {
      steps: 10,
    },
  );
  await page.mouse.up();
  await expect(page.getByText('Keine Streams in diesem Ordner.')).toBeVisible();
  await page.goBack();
  await expect(list.getByText('Garten')).toBeVisible();
});
