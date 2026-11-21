import { expect, type Locator, type Page } from '@playwright/test';

/**
 * #271: appearance, accent colour and the device's notifications live in
 * the „Einstellungen“ dialog of the profile menu. Opens it; returns the
 * dialog.
 */
export async function openSettings(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Konto öffnen' }).click();
  await page
    .locator('#account-panel')
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  const dialog = page.locator('dialog.settings-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Closes the settings dialog with Escape (focus back on the profile). */
export async function closeSettings(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.settings-dialog')).not.toBeVisible();
}
