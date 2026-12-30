import { expect, type Locator, type Page } from '@playwright/test';

/**
 * #271: appearance, accent colour and the device's notifications live in
 * the account's settings dialog, opened from the profile menu. Stable,
 * language-independent selectors (#352): the account/open-settings buttons
 * keep working regardless of the active language.
 */
export async function openSettings(page: Page): Promise<Locator> {
  // #420: on phones the stream header has no account button; go through the
  // overview and come back in closeSettings.
  const account = page.locator('.profile .account');
  await expect(account).toBeAttached();
  if (!(await account.isVisible())) {
    returnTo.set(page, await page.locator('.stream-title').innerText());
    await page.locator('.back-button').click();
  }
  // First button in the panel (Settings / Agent tokens / Sign out, in that
  // order) — language-independent, see `app.html`. A click right after the
  // first render can land before the profile button reacts; retry until
  // the panel is open.
  const settings = page.locator('#account-panel button').first();
  await expect(async () => {
    if (!(await settings.isVisible()))
      await page.locator('.profile .account').click();
    await expect(settings).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  await settings.click();
  const dialog = page.locator('dialog.settings-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

const returnTo = new WeakMap<Page, string>();

/** Closes the settings dialog with Escape (focus back on the profile). */
export async function closeSettings(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.settings-dialog')).not.toBeVisible();
  const stream = returnTo.get(page);
  if (stream === undefined) return;
  returnTo.delete(page);
  await page
    .locator('app-stream-list button.row')
    .filter({ has: page.locator('.name', { hasText: stream }) })
    .click();
  await expect(page.locator('.stream-title')).toHaveText(stream);
  await expect(
    page.locator('app-stream-editor [aria-busy="true"]'),
  ).toHaveCount(0);
}
