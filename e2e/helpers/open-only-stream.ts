import { expect, type Page } from '@playwright/test';

/**
 * ADR-44 (#391): the app starts on the overview. Opens the account's only
 * stream (fails if the overview shows none or several).
 */
export async function openOnlyStream(page: Page): Promise<void> {
  await page.locator('app-stream-list button.row').click();
  await expect(page.locator('.stream-title')).toBeVisible();
  // Opening reads the entries again: wait until the composer is idle.
  await expect(
    page.locator('app-stream-editor [aria-busy="true"]'),
  ).toHaveCount(0);
}
