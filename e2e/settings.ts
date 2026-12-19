import { expect, type Locator, type Page } from '@playwright/test';

/**
 * #271: appearance, accent colour and the device's notifications live in
 * the account's settings dialog, opened from the profile menu. Stable,
 * language-independent selectors (#352): the account/open-settings buttons
 * keep working regardless of the active language.
 */
export async function openSettings(page: Page): Promise<Locator> {
  await page.locator('.profile .account').click();
  // First button in the panel (Settings / Agent tokens / Sign out, in that
  // order) — language-independent, see `app.html`.
  await page.locator('#account-panel button').first().click();
  const dialog = page.locator('dialog.settings-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Closes the settings dialog with Escape (focus back on the profile). */
export async function closeSettings(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.settings-dialog')).not.toBeVisible();
}
