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
  void page.route('**/v1/stream-icons', (route) =>
    route.fulfill({ json: { icons: [] } }),
  );
  void page.route('**/v1/archived-streams', (route) =>
    route.fulfill({ json: { streamIds: [] } }),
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

  // #340: entering the folder shows only its own stream and a header with
  // just „← “ to exit and the name as its own rename button.
  await folderRow.locator('.folder-row').click();
  await expect(
    page.getByRole('button', { name: 'Ordner umbenennen: Projekte' }),
  ).toBeVisible();
  await expect(list.getByText('Garten')).toBeVisible();
  await expect(list.getByText('Einkauf')).toBeHidden();

  // Leaving the folder (header arrow) returns to the top level.
  await page.getByRole('button', { name: 'Ordner verlassen' }).click();
  await expect(page.getByRole('heading', { name: 'Streams' })).toBeVisible();
  await expect(list.getByText('Einkauf')).toBeVisible();

  // Browser back also works once a folder is entered.
  await folderRow.locator('.folder-row').click();
  await expect(
    page.getByRole('button', { name: 'Ordner umbenennen: Projekte' }),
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

  // #340: „Ordner löschen“ lives in the rename dialog now; deleting the
  // currently entered folder returns to the top level.
  await folderRow.locator('.folder-row').click();
  await page
    .getByRole('button', { name: 'Ordner umbenennen: Projekte' })
    .click();
  const renameDialog = page.getByRole('dialog', { name: 'Ordner umbenennen' });
  await expect(renameDialog).toBeVisible();
  await renameDialog.getByRole('button', { name: 'Ordner löschen' }).click();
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

  // Taking it back out: drag onto the „←“ exit header inside the folder.
  await folderRow.locator('.folder-row').click();
  const back = page.getByRole('button', { name: 'Ordner verlassen' });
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

test('dragging never shows a reorder look, only the actual drop target gets a frame, and an off-target release writes nothing (#321)', async ({
  page,
}) => {
  const streams = [
    stream('home', 'Einkauf'),
    stream('garden', 'Garten'),
    stream('work', 'Arbeit'),
  ];
  setupFolderBackend(page, streams);
  await page.goto('/');
  await page.getByRole('button', { name: 'Neuer Ordner' }).click();
  const nameDialog = page.getByRole('dialog', { name: 'Neuer Ordner' });
  await nameDialog.getByRole('textbox', { name: 'Name' }).fill('Projekte');
  await nameDialog.getByRole('button', { name: 'Anlegen' }).click();
  await expect(nameDialog).toBeHidden();

  const list = page.getByRole('list', { name: 'Streams' });
  const folderRow = list.locator('li.folder').filter({ hasText: 'Projekte' });
  const gartenRow = list.locator('li', { hasText: 'Garten' }).first();
  const arbeitRow = list.locator('li', { hasText: 'Arbeit' }).first();
  const einkaufRow = list.locator('li', { hasText: 'Einkauf' }).first();

  const putRequests: string[] = [];
  page.on('request', (req) => {
    if (req.method() === 'PUT' && req.url().includes('/v1/folder-assignments/'))
      putRequests.push(req.url());
  });

  const beforeArbeit = (await arbeitRow.boundingBox())!;
  const beforeEinkauf = (await einkaufRow.boundingBox())!;
  const beforeFolder = (await folderRow.boundingBox())!;

  // a) drag Garten over the Arbeit row and hold: no row jumps, no
  // placeholder leaks into a sibling row/folder.
  const srcBox = (await gartenRow.boundingBox())!;
  await page.mouse.move(
    srcBox.x + srcBox.width / 2,
    srcBox.y + srcBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    srcBox.x + srcBox.width / 2 + 5,
    srcBox.y + srcBox.height / 2 + 5,
    { steps: 5 },
  );
  await page.mouse.move(
    beforeArbeit.x + beforeArbeit.width / 2,
    beforeArbeit.y + beforeArbeit.height / 2,
    { steps: 10 },
  );
  await expect(arbeitRow.locator('.cdk-drag-placeholder')).toHaveCount(0);
  await expect(folderRow.locator('.cdk-drag-placeholder')).toHaveCount(0);
  const duringArbeit = (await arbeitRow.boundingBox())!;
  const duringEinkauf = (await einkaufRow.boundingBox())!;
  const duringFolder = (await folderRow.boundingBox())!;
  expect(Math.abs(duringArbeit.y - beforeArbeit.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(duringEinkauf.y - beforeEinkauf.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(duringFolder.y - beforeFolder.y)).toBeLessThanOrEqual(1);
  await expect(arbeitRow).not.toHaveClass(/drop-target/);

  // b) hold over the folder: it gets the `drop-target` frame, with a
  // real visible outline; other rows are still unmoved; moving off onto
  // empty space below the list removes the class again.
  const folderBox = (await folderRow.boundingBox())!;
  await page.mouse.move(
    folderBox.x + folderBox.width / 2,
    folderBox.y + folderBox.height / 2,
    { steps: 10 },
  );
  await expect(folderRow).toHaveClass(/drop-target/);
  const outlineWidth = await folderRow.evaluate((el) =>
    parseFloat(getComputedStyle(el).outlineWidth),
  );
  expect(outlineWidth).toBeGreaterThanOrEqual(2);
  const onFolderEinkauf = (await einkaufRow.boundingBox())!;
  expect(Math.abs(onFolderEinkauf.y - beforeEinkauf.y)).toBeLessThanOrEqual(1);

  const listBox = (await list.boundingBox())!;
  await page.mouse.move(
    listBox.x + listBox.width / 2,
    listBox.y + listBox.height - 2,
    { steps: 10 },
  );
  await expect(folderRow).not.toHaveClass(/drop-target/);

  // c) releasing on that empty space writes nothing: the folder keeps
  // its original count, and the dragged row ends back where it started.
  await page.mouse.up();
  expect(putRequests).toHaveLength(0);
  await expect(folderRow).toContainText('0 Streams');
  await expect(gartenRow).toBeVisible();
  const afterFolder = (await folderRow.boundingBox())!;
  expect(Math.abs(afterFolder.y - beforeFolder.y)).toBeLessThanOrEqual(1);
});

test('hovering the „← Ordnername“ header while dragging out also gets the drop-target frame (#321)', async ({
  page,
}) => {
  const streams = [stream('home', 'Einkauf'), stream('garden', 'Garten')];
  setupFolderBackend(page, streams);
  await page.goto('/');
  await page.getByRole('button', { name: 'Neuer Ordner' }).click();
  const nameDialog = page.getByRole('dialog', { name: 'Neuer Ordner' });
  await nameDialog.getByRole('textbox', { name: 'Name' }).fill('Projekte');
  await nameDialog.getByRole('button', { name: 'Anlegen' }).click();
  await expect(nameDialog).toBeHidden();
  await page.getByRole('button', { name: 'Optionen für Garten' }).click();
  await page.getByRole('button', { name: 'In Ordner verschieben …' }).click();
  await page
    .getByRole('dialog', { name: 'In Ordner verschieben: Garten' })
    .getByRole('button', { name: 'Projekte' })
    .click();

  const list = page.getByRole('list', { name: 'Streams' });
  const folderRow = list.locator('li.folder').filter({ hasText: 'Projekte' });
  await folderRow.locator('.folder-row').click();
  const back = page.getByRole('button', { name: 'Ordner verlassen' });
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
    { steps: 10 },
  );
  await expect(back).toHaveClass(/drop-target/);
  await page.mouse.up();
  await expect(page.getByText('Keine Streams in diesem Ordner.')).toBeVisible();
});

test('the stacked folder icon layers are 38×38 and the FAB icons are centred (#321)', async ({
  page,
}) => {
  const streams = [stream('home', 'Einkauf'), stream('garden', 'Garten')];
  setupFolderBackend(page, streams);
  await page.goto('/');
  const list = page.getByRole('list', { name: 'Streams' });
  await expect(list.getByText('Einkauf')).toBeVisible();
  await page.getByRole('button', { name: 'Neuer Ordner' }).click();
  const nameDialog = page.getByRole('dialog', { name: 'Neuer Ordner' });
  await nameDialog.getByRole('textbox', { name: 'Name' }).fill('Projekte');
  await nameDialog.getByRole('button', { name: 'Anlegen' }).click();
  await expect(nameDialog).toBeHidden();

  const layerSizes = await page.evaluate(() =>
    [...document.querySelectorAll('.folder-icon-layer')].map((el) => {
      const cs = getComputedStyle(el);
      return { width: cs.width, height: cs.height };
    }),
  );
  expect(layerSizes).toHaveLength(3);
  for (const size of layerSizes) {
    // #420: the stack grew with the 48 px stream avatars.
    expect(size.width).toBe('38px');
    expect(size.height).toBe('38px');
  }

  const fabOffsets = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.fab')].map((button) => {
      const b = button.getBoundingClientRect();
      const v = button.querySelector('svg')!.getBoundingClientRect();
      return {
        dx: Math.abs(b.x + b.width / 2 - (v.x + v.width / 2)),
        dy: Math.abs(b.y + b.height / 2 - (v.y + v.height / 2)),
      };
    }),
  );
  expect(fabOffsets.length).toBeGreaterThanOrEqual(2);
  for (const offset of fabOffsets) {
    expect(offset.dx).toBeLessThanOrEqual(0.5);
    expect(offset.dy).toBeLessThanOrEqual(0.5);
  }
});
