import { expect, test, type Page } from '@playwright/test';
import { openStreamEditor } from './helpers/stream-editor.js';
import { openOnlyStream } from './helpers/open-only-stream.js';

/**
 * #189 (ADR-42): „Gelöschte Einträge“ against mocked routes. The restore
 * route moves the entry back into the mocked stream.
 */
const LONG = `Ein-sehr-langer-Eintrag-ohne-Leerzeichen-${'x'.repeat(200)}`;

const entry = (entryId: string, text: string) => ({
  entryId,
  streamId: 'home',
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text, checked: false },
});

async function mockBackend(page: Page) {
  const live = [entry('keep', 'Bleibt')];
  const deleted = [
    { entryId: 'milk', text: '**Milch**' },
    { entryId: 'long', text: LONG },
  ].map((row) => ({
    ...row,
    type: 'item',
    deletedAt: '2030-01-02T10:00:00.000Z',
    byAgent: true,
    imageCount: 2,
  }));
  let revision = 1;
  await page.route('**/v1/auth/session', (route) =>
    route.fulfill({
      json: {
        accountId: 'a',
        defaultStreamId: 'home',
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
            streamId: 'home',
            name: 'Einkauf',
            createdAt: '2030-01-01T00:00:00Z',
            lastActivityAt: '2030-01-01T00:00:00.000Z',
            role: 'owner',
            revision: String(revision),
            orderRevision: String(revision),
          },
        ],
      },
    }),
  );
  await page.route('**/v1/streams/home/entries', (route) =>
    route.fulfill({
      json: {
        precondition: `p${revision}`,
        revision: String(revision),
        orderRevision: String(revision),
        order: live.map((e) => e.entryId),
        entries: live,
      },
    }),
  );
  await page.route('**/v1/streams/home/deleted-entries', (route) =>
    route.fulfill({ json: { entries: deleted, truncated: false } }),
  );
  await page.route('**/v1/streams/home/deleted-entries/restore', (route) => {
    const { entryId } = route.request().postDataJSON() as { entryId: string };
    const index = deleted.findIndex((row) => row.entryId === entryId);
    const [row] = deleted.splice(index, 1);
    live.push(entry(entryId, row!.text));
    revision++;
    return route.fulfill({ json: { entryId, restored: true } });
  });
  await page.goto('/');
  await openOnlyStream(page);
  await expect(page.getByText('Bleibt')).toBeVisible();
}

test('restores an entry into the stream and keeps the composer draft', async ({
  page,
}) => {
  await mockBackend(page);
  const composer = page.getByRole('textbox', { name: 'Neuer Eintrag' });
  await composer.fill('noch nicht gesendet');
  await openStreamEditor(page);
  const manager = page.getByRole('dialog', { name: 'Stream bearbeiten' });
  const opener = manager.getByRole('button', { name: 'Gelöschte Einträge' });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Gelöschte Einträge' });
  await dialog.getByRole('button', { name: 'Wiederherstellen: Milch' }).click();
  await expect(dialog.getByRole('listitem')).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: /^Wieder/u })).toBeFocused();
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  await manager.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(manager).toBeHidden();
  await expect(
    page.getByRole('list', { name: 'Bestätigte Einträge' }).getByText('Milch'),
  ).toBeVisible();
  await expect(composer).toHaveValue('noch nicht gesendet');
  await expect(
    page.getByRole('button', { name: 'Eintrag hinzufügen' }),
  ).toBeEnabled();
});

for (const colorScheme of ['light', 'dark'] as const)
  test(`fits 320 px without horizontal overflow (${colorScheme})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 320, height: 640 });
    await mockBackend(page);
    await openStreamEditor(page);
    await page.getByRole('button', { name: 'Gelöschte Einträge' }).click();
    const dialog = page.getByRole('dialog', { name: 'Gelöschte Einträge' });
    await expect(dialog.getByRole('listitem')).toHaveCount(2);
    const overflow = await dialog.evaluate((element) => ({
      dialog: element.scrollWidth - element.clientWidth,
      right: element.getBoundingClientRect().right,
      heights: [...element.querySelectorAll('button')].map(
        (button) => button.getBoundingClientRect().height,
      ),
    }));
    expect(overflow.dialog).toBeLessThanOrEqual(0);
    expect(overflow.right).toBeLessThanOrEqual(320);
    for (const height of overflow.heights)
      expect(height).toBeGreaterThanOrEqual(44);
  });

test.describe('English', () => {
  test.use({ locale: 'en-GB' });

  test('shows the dialog in English', async ({ page }) => {
    await mockBackend(page);
    await page.getByRole('button', { name: /^Edit stream:/u }).click();
    await page.getByRole('button', { name: 'Deleted entries' }).click();
    const dialog = page.getByRole('dialog', { name: 'Deleted entries' });
    await expect(dialog).toContainText(
      'You can restore deleted entries for 7 days.',
    );
    await expect(dialog).toContainText('by an agent');
    await expect(dialog).toContainText('2 images');
    await expect(
      dialog.getByRole('button', { name: 'Restore: Milch' }),
    ).toBeVisible();
  });
});
