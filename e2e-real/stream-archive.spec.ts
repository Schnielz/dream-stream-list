import { expect, test } from '@playwright/test';
import { openOnlyStream } from './open.js';

// ADR-40 (#284) against the real API/SQLite: the archive survives a reload
// and can be undone. Isolated test account only; no real user data.
test('an archived stream stays archived after a reload until restored', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByLabel('Benutzername').fill('archive-user');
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

  // A second stream stays on the overview beside the archived one.
  await page
    .getByRole('button', { name: 'Zurück zur Streamliste', exact: true })
    .click();
  await page.getByRole('button', { name: 'Neuer Stream' }).click();
  const dialog = page.getByRole('dialog', { name: 'Neuer Stream' });
  await dialog.getByRole('textbox', { name: 'Neuer Stream' }).fill('Urlaub');
  await dialog.getByRole('button', { name: 'Anlegen' }).click();
  await expect(page.locator('.stream-title')).toHaveText('Urlaub');
  await page
    .getByRole('button', { name: 'Zurück zur Streamliste', exact: true })
    .click();

  const options = page.getByRole('button', { name: 'Optionen für Urlaub' });
  const toggle = page.getByRole('button', { name: 'Archiv', exact: true });
  await options.click();
  await page.getByRole('button', { name: 'Archivieren', exact: true }).click();
  await expect(options).toHaveCount(0);
  await expect(toggle).toBeVisible();

  await page.reload();
  // With more than one stream the app starts on the list.
  await expect(toggle).toBeVisible();
  await expect(options).toHaveCount(0);
  await toggle.click();
  await options.click();
  await page.getByRole('button', { name: 'Wiederherstellen' }).click();
  await expect(page.getByText('Keine archivierten Streams.')).toBeVisible();
  await toggle.click();
  await expect(options).toBeVisible();
});
