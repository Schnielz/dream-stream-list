import type { Page } from '@playwright/test';

/**
 * #329: the edit dialog's Preis/Termin/Bilder rows start collapsed. Every
 * mock-e2e spec that fills a field inside one of them must expand it first
 * (idempotent: only clicks when the row isn't already open).
 */
export async function expandEditRow(
  page: Page,
  row: 'Preis' | 'Termin' | 'Bilder',
): Promise<void> {
  const header = page
    .locator('dialog.edit-dialog')
    .getByRole('button', { name: new RegExp(`^${row}`, 'u') });
  if ((await header.getAttribute('aria-expanded')) === 'false')
    await header.click();
}
