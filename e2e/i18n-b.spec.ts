import { expect, test, type Page } from '@playwright/test';

/**
 * #352 (ADR-39 §4, leaf B): the streams overview (search, folders, FABs)
 * in English — the account language came back as `en` from
 * `/v1/preferences`. Also covers the stream icon dialog's emoji picker,
 * which loads its self-hosted CLDR data per display language
 * (`/emoji/en/data.json`, see `apps/web/src/app/stream-icon-dialog.ts`);
 * both `/emoji/de/data.json` and `/emoji/en/data.json` are real static
 * files served by the mock-e2e web server (`playwright.config.ts`
 * `webServer`), not routed/mocked. German is covered by
 * `e2e/stream-list.spec.ts`-style specs and `e2e/stream-icons.spec.ts`.
 */
test.use({ locale: 'en-US' });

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

async function mock(page: Page, streams: MockStream[]): Promise<void> {
  let folderRevision = 0;
  const folders: { folderId: string; name: string; createdAt: string }[] = [];
  const assignments: { streamId: string; folderId: string }[] = [];

  await page.route('**/v1/auth/session', (route) =>
    route.fulfill({
      json: {
        accountId: 'a',
        defaultStreamId: streams[0]!.streamId,
        authenticationGeneration: '1',
        sessionExpiresAt: '2030-01-01T00:00:00Z',
      },
    }),
  );
  await page.route('**/v1/streams', (route) =>
    route.fulfill({ json: { streams } }),
  );
  await page.route('**/v1/preferences', (route) => {
    const method = route.request().method();
    if (method === 'GET') return route.fulfill({ json: { language: 'en' } });
    return route.fulfill({ json: { language: 'en' } });
  });
  await page.route('**/v1/streams/*/entries', (route) =>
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
  await page.route('**/v1/streams/*/scoped-entries', (route) =>
    route.fulfill({
      json: {
        precondition: 'p',
        revision: '0',
        orderRevision: '0',
        order: [],
        entries: [],
        epoch: 'E1',
        orderPrecondition: 'O1',
        entryPreconditions: {},
        creators: {},
      },
    }),
  );
  await page.route('**/v1/stream-icons', (route) =>
    route.fulfill({ json: { icons: [] } }),
  );
  await page.route('**/v1/archived-streams', (route) =>
    route.fulfill({ json: { streamIds: [] } }),
  );
  await page.route('**/v1/folders', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({
      json: {
        revision: String(folderRevision),
        folders: folders.map((f) => ({ ...f })),
        assignments: assignments.map((a) => ({ ...a })),
      },
    });
  });
  await page.route('**/v1/folders/*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()!;
    const body = route.request().postDataJSON() as {
      name?: string;
      revision: string;
    };
    if (body.revision !== String(folderRevision))
      return route.fulfill({
        status: 409,
        json: {
          revision: String(folderRevision),
          folders,
          assignments,
        },
      });
    if (route.request().method() === 'PUT') {
      const existing = folders.find((f) => f.folderId === id);
      if (existing) existing.name = body.name!;
      else
        folders.push({
          folderId: id,
          name: body.name!,
          createdAt: '2030-01-01T00:00:00Z',
        });
      folderRevision++;
      return route.fulfill({
        json: { revision: String(folderRevision), folders, assignments },
      });
    }
    const index = folders.findIndex((f) => f.folderId === id);
    if (index >= 0) folders.splice(index, 1);
    folderRevision++;
    return route.fulfill({
      json: { revision: String(folderRevision), folders, assignments },
    });
  });
  await page.route('**/v1/push/config', (route) =>
    route.fulfill({ json: { available: false } }),
  );
}

test('streams overview, folder creation and the icon dialog show English texts', async ({
  page,
}) => {
  const streams = [stream('home', 'Shopping'), stream('garden', 'Garden')];
  await mock(page, streams);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');

  // Overview heading, search and the two FABs.
  await expect(page.getByRole('heading', { name: 'Streams' })).toBeVisible();
  const list = page.getByRole('list', { name: 'Streams' });
  await expect(list.getByText('Shopping')).toBeVisible();
  await expect(
    page.getByRole('searchbox').or(page.locator('input[type=search]')),
  ).toHaveAttribute('placeholder', 'Search streams and entries');
  const newStream = page.getByRole('button', { name: 'New stream' });
  const newFolder = page.getByRole('button', { name: 'New folder' });
  await expect(newStream).toBeVisible();
  await expect(newFolder).toBeVisible();

  // Row aria-labels (menu trigger for a stream).
  await expect(
    page.getByRole('button', { name: 'Options for Garden' }),
  ).toBeVisible();

  // Create a folder from the FAB.
  await newFolder.click();
  const nameDialog = page.getByRole('dialog', { name: 'New folder' });
  await expect(nameDialog).toBeVisible();
  await nameDialog.getByRole('textbox', { name: 'Name' }).fill('Trips');
  await nameDialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(nameDialog).toBeHidden();
  await expect(list.getByText('Trips')).toBeVisible();

  // Enter and leave the folder.
  await page.getByRole('button', { name: /^Trips/u }).click();
  await expect(
    page.getByRole('button', { name: 'Rename folder: Trips' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Leave folder' }).click();
  await expect(page.getByRole('heading', { name: 'Streams' })).toBeVisible();

  // Open the stream, then its editor and icon dialog; check the emoji
  // picker loads the English CLDR data file for the display language.
  await page.getByRole('button', { name: /^Shopping/u }).click();
  await page.getByRole('button', { name: /^Edit stream:/u }).click();
  const manager = page.getByRole('dialog', { name: 'Edit stream' });
  await expect(manager).toBeVisible();
  await manager.getByRole('button', { name: 'Change icon' }).click();
  const iconDialog = page.getByRole('dialog', { name: 'Icon' });
  await expect(iconDialog).toBeVisible();

  const emojiData = page.waitForResponse(
    (response) =>
      response.url().endsWith('/emoji/en/data.json') && response.ok(),
  );
  await iconDialog.getByRole('button', { name: 'Choose emoji' }).click();
  await emojiData;
  await expect(iconDialog.locator('emoji-picker')).toBeVisible();

  // None of the overview/folder/icon area's most visible German texts
  // leak through anywhere on the page.
  for (const german of [
    'Neuer Stream',
    'Neuer Ordner',
    'Streams und Einträge durchsuchen',
    'Optionen für Garten',
    'Ordner verlassen',
    'Stream bearbeiten',
    'Icon ändern',
    'Emoji wählen',
    'Anlegen',
  ])
    await expect(page.getByText(german, { exact: true })).toHaveCount(0);
});
