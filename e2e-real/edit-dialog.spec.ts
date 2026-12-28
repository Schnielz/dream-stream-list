import { expect, test, type Page } from '@playwright/test';
import { expandEditRow } from './helpers/edit-dialog.js';
import { openOnlyStream } from './open.js';

/**
 * #271 against the real API and SQLite: the modal edit dialog saves text,
 * price and due (opened from the menu and from the chips), Back saves a
 * change (D1) and keeps the stream open, and everything survives a reload.
 * Reminders through the dialog: entry-remind.spec.ts.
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

const row = (page: Page, text: string) =>
  page
    .getByRole('list', { name: 'Bestätigte Einträge' })
    .getByRole('listitem')
    .filter({ hasText: text });

test('the edit dialog saves text, price and due; Back saves too; all survive a reload', async ({
  page,
}) => {
  await enter(page, 'EditDialogReal');
  const composer = page.getByRole('region', { name: 'Composer' });
  await composer.locator('textarea').fill('Brot');
  await composer.locator('.composer-add').click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  const dialog = page.locator('dialog.edit-dialog');

  // Menu „Bearbeiten“: a modal dialog, no field focused.
  await row(page, 'Brot')
    .getByRole('button', { name: /^Menü für/ })
    .click();
  await page
    .getByRole('group', { name: 'Eintragsaktionen' })
    .getByRole('button', { name: 'Bearbeiten', exact: true })
    .click();
  await expect(dialog).toBeVisible();
  await expect(page.locator('#edit-title')).toBeFocused();
  await dialog.getByLabel('Text bearbeiten').fill('Vollkornbrot');
  await expandEditRow(page, 'Preis');
  await dialog.getByLabel('Preis', { exact: true }).fill('3,49');
  await expandEditRow(page, 'Termin');
  await dialog.getByLabel('Fällig am').fill('24.12.2030');
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  const bread = row(page, 'Vollkornbrot');
  await expect(bread.getByTestId('price-chip')).toContainText('3,49');
  await expect(bread.getByTestId('due-badge')).toContainText('24.12.');

  // The price chip opens the dialog at the price field; Back saves (D1).
  await bread.getByTestId('price-chip').click();
  await expect(dialog).toBeVisible();
  const price = dialog.getByLabel('Preis', { exact: true });
  await expect(price).toBeFocused();
  await price.fill('2,99');
  await page.goBack();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(bread.getByTestId('price-chip')).toContainText('2,99');
  await expect(page.locator('.stream-title')).toBeVisible();

  // The due chip opens it at the due field; the × removes the due.
  await bread.getByTestId('due-badge').click();
  await expect(dialog.getByLabel('Fällig am')).toBeFocused();
  await dialog.getByRole('button', { name: 'Fälligkeit entfernen' }).click();
  await expect(dialog.getByLabel('Fällig am')).toHaveValue('');
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(bread.getByTestId('due-badge')).toHaveCount(0);

  await page.reload();
  await openOnlyStream(page);
  const reloaded = row(page, 'Vollkornbrot');
  await expect(reloaded.getByTestId('price-chip')).toContainText('2,99');
  await expect(reloaded.getByTestId('due-badge')).toHaveCount(0);
  await expect(reloaded.locator('.entry-text')).toHaveText('Vollkornbrot');
});
