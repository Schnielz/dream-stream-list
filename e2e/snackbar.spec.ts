import { expect, test, type Page } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';
import { composerAction } from './helpers/composer.js';

async function setup(page: Page, undoMs: number) {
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
          { streamId: 's', role: 'owner', revision: '0', orderRevision: '0' },
        ],
      },
    }),
  );
  let deleted = false;
  await page.route('**/v1/streams/s/entries', (route) =>
    route.fulfill({
      json: {
        precondition: deleted ? 'p2' : 'p1',
        revision: '0',
        orderRevision: '0',
        order: deleted ? [] : ['one'],
        entries: deleted
          ? []
          : [
              {
                entryId: 'one',
                streamId: 's',
                type: 'item',
                createdAt: '2026-01-01',
                content: { text: 'Weg damit', checked: false },
              },
            ],
      },
    }),
  );
  await page.route('**/v1/streams/s/mutations', async (route) => {
    const body = route.request().postDataJSON() as { operationId: string };
    deleted = true;
    await route.fulfill({
      json: {
        operationId: body.operationId,
        outcome: 'applied',
        precondition: 'p2',
        undo: {
          deleteOperationId: body.operationId,
          expiresAt: new Date(Date.now() + undoMs).toISOString(),
        },
      },
    });
  });
}

test('the undo message disappears at the end of the period without an expiry hint (#199)', async ({
  page,
}) => {
  await setup(page, 1_500);
  await page.goto('/');
  await openOnlyStream(page);
  const row = page.locator('li[data-entry-id="one"]');
  await row.getByRole('button', { name: 'Menü für Weg damit' }).click();
  await row.getByRole('button', { name: 'Löschen' }).click();

  const snackbar = page.locator('app-snackbar .snackbar');
  await expect(snackbar).toContainText('Gelöscht.');
  await expect(
    snackbar.getByRole('button', { name: /^Rückgängig/ }),
  ).toBeVisible();
  // Expired: the message simply goes, no hint, also not for screen readers.
  await expect(snackbar).toHaveCount(0, { timeout: 4_000 });
  await expect(page.getByRole('button', { name: /^Rückgängig/ })).toHaveCount(
    0,
  );
  await page.waitForTimeout(500);
  await expect(page.locator('body')).not.toContainText('abgelaufen');
  await expect(page.locator('main > app-snackbar > [aria-live]')).toHaveText(
    '',
  );
});

test('a temporary message can be closed and the composer has no black focus ring', async ({
  page,
}) => {
  await setup(page, 5_000);
  await page.goto('/');
  await openOnlyStream(page);
  const composer = page.getByRole('textbox', { name: 'Neuer Eintrag' });
  await composer.focus();
  await expect(composer).toHaveCSS('outline-style', 'none');
  const row = page.locator('li[data-entry-id="one"]');
  await row.getByRole('button', { name: 'Menü für Weg damit' }).click();
  await row.getByRole('button', { name: 'Löschen' }).click();
  await expect(page.locator('app-snackbar .snackbar')).toBeVisible();
  // Flat buttons: no border, no shadow.
  const flat = [
    page.getByRole('button', { name: 'Eintrag hinzufügen', exact: true }),
    await composerAction(page, 'Überschrift hinzufügen'),
  ];
  for (const button of flat) {
    await expect(button).toHaveCSS('box-shadow', 'none');
    await expect(button).toHaveCSS('border-top-width', '0px');
  }
});

test('errors stay in the snackbar until closed (review #169)', async ({
  page,
}) => {
  await setup(page, 5_000);
  await page.route('**/v1/streams/s/mutations', (route) =>
    route.fulfill({
      status: 409,
      json: { error: { code: 'CONFLICT', message: 'x' } },
    }),
  );
  await page.goto('/');
  await openOnlyStream(page);
  const row = page.locator('li[data-entry-id="one"]');
  await row.getByRole('button', { name: 'Menü für Weg damit' }).click();
  await row.getByRole('button', { name: 'Löschen' }).click();
  const snackbar = page.locator('app-snackbar .snackbar');
  await expect(snackbar).toContainText('abgelehnt');
  await page.waitForTimeout(6_000);
  await expect(snackbar).toContainText('abgelehnt');
  await snackbar.getByRole('button', { name: 'Meldung schließen' }).click();
  await expect(snackbar).toHaveCount(0);
});
