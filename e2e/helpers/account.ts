import { expect, type Page } from '@playwright/test';

/**
 * #420: below 600 px the stream header has no account button; the menu is one
 * step away in the overview. Opens it from wherever the test is.
 */
export async function openAccountMenu(page: Page): Promise<void> {
  const account = page.locator('.profile .account');
  await expect(account).toBeAttached();
  if (!(await account.isVisible())) await page.locator('.back-button').click();
  await page.getByRole('button', { name: 'Konto öffnen' }).click();
}
