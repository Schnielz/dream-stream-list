import { expect, type Page } from '@playwright/test';

/** #293: streams are created on the list; the new stream opens directly. */
export async function createStream(page: Page, name: string): Promise<void> {
  if (await page.locator('.stream-title').count()) {
    // #252: Back with a focused composer only closes the keyboard.
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur();
    });
    await page
      .getByRole('button', { name: 'Zurück zur Streamliste', exact: true })
      .click();
  }
  await page.getByRole('button', { name: 'Neuer Stream' }).click();
  const dialog = page.getByRole('dialog', { name: 'Neuer Stream' });
  await dialog.getByRole('textbox', { name: 'Neuer Stream' }).fill(name);
  await dialog.getByRole('button', { name: 'Anlegen' }).click();
  await expect(page.locator('.stream-title')).toHaveText(name);
  await expect(dialog).toBeHidden();
}
