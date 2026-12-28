import { expect, type Page } from '@playwright/test';

/**
 * ADR-44 (#391): the app starts on the overview, also after a reload. Opens
 * the account's only stream. No composer wait: callers that type wait
 * themselves (`composerIdle`).
 */
export async function openOnlyStream(page: Page): Promise<void> {
  await page.locator('app-stream-list button.row').click();
  await expect(page.locator('.stream-title')).toBeVisible();
}
