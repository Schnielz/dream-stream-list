import { expect, test, type Page } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

/**
 * #352 (ADR-39 §4, leaf C): the stream editor (composer, entry rows, edit
 * dialog) in English — the account language came back as `en` from
 * `/v1/preferences`. German is covered by the area's other mock e2e specs
 * (`entry-due-detect.spec.ts`, `edit-dialog.spec.ts`, …).
 */
test.use({ locale: 'en-US', timezoneId: 'Europe/Berlin' });

interface MockEntry {
  entryId: string;
  streamId: 's';
  type: 'item';
  createdAt: string;
  content: {
    text: string;
    checked: boolean;
    due?: { date: string };
  };
}

const item = (
  entryId: string,
  text: string,
  extras: Partial<MockEntry['content']> = {},
): MockEntry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2026-10-20T08:00:00Z',
  content: { text, checked: false, ...extras },
});

async function mock(page: Page): Promise<void> {
  const entries: MockEntry[] = [
    item('milk', 'Milk', { due: { date: '2030-10-15' } }),
  ];
  let version = 1;
  await page.route('**/v1/auth/session', (route) =>
    route.fulfill({
      json: {
        accountId: 'a',
        defaultStreamId: 's',
        authenticationGeneration: '1',
        sessionExpiresAt: '2030-01-01T00:00:00Z',
      },
    }),
  );
  await page.route('**/v1/streams', (route) =>
    route.fulfill({
      json: {
        streams: [
          {
            streamId: 's',
            name: 'Shopping',
            role: 'owner',
            revision: '0',
            orderRevision: '0',
          },
        ],
      },
    }),
  );
  await page.route('**/v1/preferences', (route) => {
    const method = route.request().method();
    if (method === 'GET') return route.fulfill({ json: { language: 'en' } });
    return route.fulfill({ json: { language: 'en' } });
  });
  await page.route('**/v1/streams/s/entries', (route) =>
    route.fulfill({
      json: {
        precondition: `p${version}`,
        revision: String(version),
        orderRevision: String(version),
        order: entries.map((entry) => entry.entryId),
        entries,
      },
    }),
  );
  await page.route('**/v1/streams/s/mutations', async (route) => {
    const body = route.request().postDataJSON() as {
      operationId: string;
      command: { kind: string };
    };
    version++;
    await route.fulfill({
      json: {
        operationId: body.operationId,
        outcome: 'applied',
        precondition: `p${version}`,
        undo: null,
      },
    });
  });
}

const row = (page: Page, id: string) =>
  page.locator(`li[data-entry-id="${id}"]`);

test('composer, due badge and edit dialog show English texts', async ({
  page,
}) => {
  await mock(page);
  await page.goto('/');
  await openOnlyStream(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');

  // Composer.
  const composer = page.locator('.composer-input textarea');
  await expect(composer).toHaveAttribute('aria-label', 'New entry');
  await expect(composer).toHaveAttribute('placeholder', "What's next?");

  // Due badge: English weekday/month, never the German dotted date.
  const badge = row(page, 'milk').getByTestId('due-badge');
  await expect(badge).toContainText('Oct');
  await expect(badge).not.toHaveText(/\d{2}\.\d{2}\./u);

  // Edit dialog via the row menu.
  await row(page, 'milk').locator('.menu-trigger').click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.locator('dialog.edit-dialog');
  await expect(dialog.locator('h2')).toHaveText('Edit entry');
  await expect(
    dialog.locator('.edit-actions button[type="submit"]'),
  ).toHaveText('Save');
  await expect(
    dialog.locator('.edit-actions button[type="button"]'),
  ).toHaveText('Cancel');

  // None of the area's most visible German texts leak through.
  for (const german of [
    'Neuer Eintrag',
    'Eintrag bearbeiten',
    'Abbrechen',
    'Speichern',
    'Bearbeiten',
    'Löschen',
  ])
    await expect(page.getByText(german, { exact: true })).toHaveCount(0);
});
