import type { Page } from '@playwright/test';

/**
 * #340: „Stream bearbeiten“ no longer lives in the account menu – a tap on
 * the opened stream's header (avatar + name) opens it directly.
 */
export async function openStreamEditor(page: Page): Promise<void> {
  await page
    .getByRole('button', { name: /^Stream bearbeiten:/u })
    .click();
}
