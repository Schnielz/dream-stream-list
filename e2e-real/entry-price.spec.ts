import { expect, test, type Page } from '@playwright/test';
import { expandEditRow } from './helpers/edit-dialog.js';
import { openOnlyStream } from './open.js';

/**
 * #202 against the real API and a real SQLite file: the price is detected at
 * add time, shown as a chip, survives a reload, is edited only through the
 * editor's price field and removed by emptying it.
 */
async function enter(page: Page, username: string) {
  await page.goto('/');
  await page.getByLabel('Benutzername').fill(username);
  await page.getByLabel('Passwort').fill('test password');
  await page.getByRole('button', { name: 'Registrieren' }).click();
  await expect(page.getByRole('status')).toContainText(
    'Registrierung erfolgreich',
  );
  await page.getByLabel('Passwort').fill('test password');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await openOnlyStream(page);
  await expect(
    page.getByText('Keine Einträge.', { exact: true }),
  ).toBeVisible();
}

test('detects, shows, edits and removes a price on the real server', async ({
  page,
}) => {
  await enter(page, 'EntryPriceReal');
  const composer = page.getByRole('region', { name: 'Composer' });
  await composer.locator('textarea').fill('Milch 1,99 €');
  await composer.locator('.composer-add').click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  const row = page
    .getByRole('list', { name: 'Bestätigte Einträge' })
    .getByRole('listitem')
    .filter({ hasText: 'Milch' });
  await expect(row.locator('.entry-text')).toHaveText('Milch');
  await expect(row.getByTestId('price-chip')).toContainText('1,99');
  await expect(row.getByTestId('price-chip').locator('.sr-only')).toHaveText(
    'Preis 1,99 Euro',
  );

  // Persisted on the server: a reload shows the same chip.
  await page.reload();
  await openOnlyStream(page);
  const reloaded = page
    .getByRole('list', { name: 'Bestätigte Einträge' })
    .getByRole('listitem')
    .filter({ hasText: 'Milch' });
  await expect(reloaded.getByTestId('price-chip')).toContainText('1,99');

  const edit = async () => {
    await reloaded.getByRole('button', { name: /^Menü für/ }).click();
    await page
      .getByRole('group', { name: 'Eintragsaktionen' })
      .getByRole('button', { name: 'Bearbeiten', exact: true })
      .click();
    await expandEditRow(page, 'Preis');
  };
  // Ticking keeps the price.
  await reloaded.locator('input[type="checkbox"][aria-label]').click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(reloaded.getByTestId('price-chip')).toContainText('1,99');

  // Change through the price field; an invalid value is refused first.
  await edit();
  const field = page.getByLabel('Preis', { exact: true });
  await expect(field).toHaveValue('1,99');
  await field.fill('abc');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.locator('#price-error')).toContainText('ungültig');
  await field.fill('2.49');
  await page.getByLabel('Währung').selectOption('CHF');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(reloaded.getByTestId('price-chip')).toContainText('2,49');
  await expect(reloaded.getByTestId('price-chip')).toContainText('CHF');

  // Empty the field: the price is removed on the server.
  await edit();
  await page.getByLabel('Preis', { exact: true }).fill('');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(reloaded.getByTestId('price-chip')).toHaveCount(0);
  await page.reload();
  await openOnlyStream(page);
  await expect(
    page
      .getByRole('list', { name: 'Bestätigte Einträge' })
      .getByTestId('price-chip'),
  ).toHaveCount(0);
});

test('detects a whole amount without decimals on the real server (#211)', async ({
  page,
}) => {
  await enter(page, 'EntryPriceWhole');
  const composer = page.getByRole('region', { name: 'Composer' });
  await composer.locator('textarea').fill('Kaffee 5 €');
  await composer.locator('.composer-add').click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  await page.reload();
  await openOnlyStream(page);
  const row = page
    .getByRole('list', { name: 'Bestätigte Einträge' })
    .getByRole('listitem')
    .filter({ hasText: 'Kaffee' });
  await expect(row.locator('.entry-text')).toHaveText('Kaffee');
  await expect(row.getByTestId('price-chip').locator('.sr-only')).toHaveText(
    'Preis 5,00 Euro',
  );
});
