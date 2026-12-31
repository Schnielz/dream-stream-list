import { expect, test, type Page } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

// ADR-30 §4 Phase 2 (#223), mocked API: the app reads `scoped-entries` and
// writes over `scoped-mutations` with the narrow precondition of that read;
// against an older server (404) it uses the classic routes. The real-API
// proof with two accounts is `e2e-real/sharing.spec.ts`.

type Body = {
  operationId: string;
  precondition: unknown;
  command: {
    kind: string;
    entryId?: string;
    content?: { text: string; checked?: boolean };
  };
};

async function mockServer(page: Page, scoped: boolean) {
  const entries = [
    { entryId: 'e1', text: 'Milch', checked: false, rev: 1 },
    { entryId: 'e2', text: 'Brot', checked: false, rev: 1 },
  ];
  let revision = 1;
  const requested: string[] = [];
  const posted: { path: string; body: Body }[] = [];
  const classicPage = () => ({
    precondition: `p${revision}`,
    revision: String(revision),
    orderRevision: String(revision),
    order: entries.map((entry) => entry.entryId),
    entries: entries.map((entry) => ({
      entryId: entry.entryId,
      streamId: 's',
      type: 'item',
      createdAt: '2030-01-01T00:00:00Z',
      content: { text: entry.text, checked: entry.checked },
    })),
  });
  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    requested.push(path);
    if (path === '/v1/auth/session')
      return route.fulfill({
        json: {
          accountId: 'a',
          defaultStreamId: 's',
          authenticationGeneration: '1',
          sessionExpiresAt: '2030-01-01T00:00:00Z',
        },
      });
    if (path === '/v1/streams')
      return route.fulfill({
        json: {
          streams: [
            {
              streamId: 's',
              name: 'Standardstream',
              createdAt: '2030-01-01T00:00:00Z',
              role: 'owner',
              revision: String(revision),
              orderRevision: '1',
            },
          ],
        },
      });
    if (path === '/v1/sharing') return route.fulfill({ json: { streams: [] } });
    if (path === '/v1/stream-icons')
      return route.fulfill({ json: { icons: [] } });
    if (path === '/v1/preferences')
      return route.fulfill({ json: { language: 'de' } });
    if (path === '/v1/stream-previews')
      return route.fulfill({ json: { previews: [] } });
    if (path === '/v1/hidden-open-counts')
      return route.fulfill({ json: { streamIds: [] } });
    if (path === '/v1/pinned-streams')
      return route.fulfill({ json: { streamIds: [] } });
    if (path === '/v1/archived-streams')
      return route.fulfill({ json: { streamIds: [] } });
    if (path === '/v1/folders')
      return route.fulfill({
        json: { revision: '0', folders: [], assignments: [] },
      });
    // #262: push availability (start) and own personal reminders (stream).
    if (path === '/v1/push/config')
      return route.fulfill({ json: { available: false } });
    if (path === '/v1/streams/s/personal-reminders')
      return route.fulfill({ json: { reminders: [] } });
    if (path === '/v1/streams/s/images')
      return route.fulfill({
        json: { revision: String(revision), images: [] },
      });
    if (path === '/v1/streams/s/scoped-entries' && scoped)
      return route.fulfill({
        json: {
          ...classicPage(),
          epoch: 'E1',
          orderPrecondition: 'O1',
          entryPreconditions: Object.fromEntries(
            entries.map((entry) => [
              entry.entryId,
              `T-${entry.entryId}-${entry.rev}`,
            ]),
          ),
        },
      });
    if (path === '/v1/streams/s/entries')
      return route.fulfill({ json: classicPage() });
    const write =
      path === '/v1/streams/s/mutations' ||
      (scoped && path === '/v1/streams/s/scoped-mutations');
    if (write && request.method() === 'POST') {
      const body = request.postDataJSON() as Body;
      posted.push({ path, body });
      revision += 1;
      const { command } = body;
      if (command.kind === 'create')
        entries.push({
          entryId: `n${revision}`,
          text: command.content!.text,
          checked: false,
          rev: revision,
        });
      if (command.kind === 'edit') {
        const entry = entries.find((e) => e.entryId === command.entryId)!;
        entry.checked = !!command.content!.checked;
        entry.text = command.content!.text;
        entry.rev = revision;
      }
      return route.fulfill({
        json: {
          operationId: body.operationId,
          outcome: 'applied',
          precondition: `p${revision}`,
          undo: null,
        },
      });
    }
    return route.fulfill({
      status: 404,
      json: { error: { code: 'NOT_FOUND', message: 'Not found.' } },
    });
  });
  return { requested, posted };
}

async function createAndCheck(page: Page) {
  const composer = page.getByRole('region', { name: 'Composer' });
  await composer.getByRole('textbox', { name: 'Neuer Eintrag' }).fill('Käse');
  await composer.locator('.composer-add').click();
  const list = page.getByRole('list', { name: 'Bestätigte Einträge' });
  await expect(
    list.getByRole('listitem').filter({ hasText: 'Käse' }),
  ).toBeVisible();
  const bread = list
    .getByRole('listitem')
    .filter({ hasText: 'Brot' })
    .locator('input[type="checkbox"][aria-label]');
  await bread.click();
  await expect(bread).toBeChecked();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
}

test('writes with the narrow precondition of the scoped read, without console errors', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const { requested, posted } = await mockServer(page, true);
  await page.goto('/');
  await openOnlyStream(page);
  await expect(page.getByText('Milch')).toBeVisible();
  await createAndCheck(page);
  expect(posted.map(({ path }) => path)).toEqual([
    '/v1/streams/s/scoped-mutations',
    '/v1/streams/s/scoped-mutations',
  ]);
  expect(posted[0]!.body.precondition).toEqual({ scope: 'epoch', epoch: 'E1' });
  expect(posted[1]!.body.precondition).toEqual({
    scope: 'entries',
    entries: { e2: 'T-e2-1' },
  });
  expect(requested).not.toContain('/v1/streams/s/entries');
  expect(requested).not.toContain('/v1/streams/s/mutations');
  expect(errors).toEqual([]);
});

test('falls back to the classic routes against an older server (404)', async ({
  page,
}) => {
  const { requested, posted } = await mockServer(page, false);
  await page.goto('/');
  await openOnlyStream(page);
  await expect(page.getByText('Milch')).toBeVisible();
  await createAndCheck(page);
  expect(posted.map(({ path }) => path)).toEqual([
    '/v1/streams/s/mutations',
    '/v1/streams/s/mutations',
  ]);
  expect(posted[0]!.body.precondition).toBe('p1');
  expect(posted[1]!.body.precondition).toBe('p2');
  // One probe only: the fallback holds for the rest of the session.
  expect(
    requested.filter((path) => path === '/v1/streams/s/scoped-entries'),
  ).toHaveLength(1);
});
