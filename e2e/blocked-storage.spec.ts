import { expect, test } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

// #197: storage that throws (SecurityError in blocked or private modes) must
// not leave the app empty; only the memory across reloads is lost.
const entries = [
  {
    entryId: 'e1',
    streamId: 's',
    type: 'item',
    createdAt: '2026-11-10T08:00:00Z',
    content: { text: 'Milch', checked: false },
  },
];

test('the list renders although every localStorage access throws', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
  });
  await page.route('**/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/v1/auth/session')
      return route.fulfill({
        json: {
          accountId: 'a',
          defaultStreamId: 's',
          authenticationGeneration: '1',
          sessionExpiresAt: '2030-01-01T00:00:00Z',
          username: 'nils',
        },
      });
    if (path === '/v1/streams')
      return route.fulfill({
        json: {
          streams: [
            {
              streamId: 's',
              name: 'Einkauf',
              createdAt: '2026-11-01T00:00:00Z',
              role: 'owner',
              revision: '1',
              orderRevision: '1',
            },
          ],
        },
      });
    if (path === '/v1/sharing') return route.fulfill({ json: { streams: [] } });
    if (path === '/v1/stream-icons')
      return route.fulfill({ json: { icons: [] } });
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
    if (path.endsWith('/scoped-entries'))
      return route.fulfill({
        json: {
          precondition: 'p1',
          revision: '1',
          orderRevision: '1',
          order: ['e1'],
          entries,
          epoch: 'E1',
          orderPrecondition: 'O1',
          entryPreconditions: { e1: 'T-e1' },
          creators: { e1: { self: true, name: 'nils' } },
        },
      });
    return route.fulfill({
      status: 404,
      json: { error: { code: 'NOT_FOUND', message: 'Not found.' } },
    });
  });

  await page.goto('/');
  await openOnlyStream(page);
  await expect(page.getByText('Milch')).toBeVisible();
  await expect(page.locator('li[data-entry-id="e1"]')).toBeVisible();
  expect(errors).toEqual([]);
});
