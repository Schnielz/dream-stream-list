import { expect, test } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

const longUrl =
  'https://www.amazon.de/Some-Very-Long-Product-Name-Here/dp/B0C1234567?tag=x&ref=y';

for (const width of [390, 1200]) {
  test(`URLs read short and open safely at ${width}px (#126)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.route('**/v1/auth/session', (route) =>
      route.fulfill({
        json: {
          accountId: 'a',
          defaultStreamId: 's',
          authenticationGeneration: '1',
          sessionExpiresAt: '2030-01-01T00:00:00Z',
        },
      }),
    );
    await page.route('**/v1/streams', (route) =>
      route.fulfill({
        json: {
          streams: [
            { streamId: 's', role: 'owner', revision: '0', orderRevision: '0' },
          ],
        },
      }),
    );
    await page.route('**/v1/streams/s/entries', (route) =>
      route.fulfill({
        json: {
          precondition: 'p1',
          revision: '0',
          orderRevision: '0',
          order: ['link', 'plain'],
          entries: [
            {
              entryId: 'link',
              streamId: 's',
              type: 'item',
              createdAt: '2026-01-01',
              content: { text: `Ladekabel ${longUrl} kaufen`, checked: false },
            },
            {
              entryId: 'plain',
              streamId: 's',
              type: 'item',
              createdAt: '2026-01-01',
              content: { text: 'Milch', checked: false },
            },
          ],
        },
      }),
    );
    let writes = 0;
    await page.route('**/v1/streams/s/mutations', (route) => {
      writes++;
      return route.abort();
    });
    // No metadata fetch of the linked page in this phase.
    let external = 0;
    await page.route('https://www.amazon.de/**', (route) => {
      external++;
      return route.abort();
    });
    await page.goto('/');
    await openOnlyStream(page);

    const row = page.locator('li[data-entry-id="link"]');
    await expect(row.locator('.text-action')).toHaveText(
      'Ladekabel amazon.de/…/B0C1234567 kaufen',
    );
    const chip = row.getByRole('link', { name: `Link öffnen: ${longUrl}` });
    await expect(chip).toHaveAttribute('href', longUrl);
    await expect(chip).toHaveAttribute('target', '_blank');
    await expect(chip).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(chip).toHaveText('amazon.de↗');
    await expect(
      page.locator('li[data-entry-id="plain"] .entry-links'),
    ).toHaveCount(0);

    // Editing shows and keeps the full stored text.
    await row.locator('.text-action').click();
    await expect(
      page.getByRole('textbox', { name: 'Text bearbeiten' }),
    ).toHaveValue(`Ladekabel ${longUrl} kaufen`);
    await page
      .getByRole('textbox', { name: 'Text bearbeiten' })
      .press('Escape');
    await expect(page.locator('dialog.edit-dialog')).not.toBeVisible();

    // The chip opens a new tab, not the editor.
    const popup = page.waitForEvent('popup');
    await chip.click();
    await (await popup).close();
    await expect(page.locator('dialog.edit-dialog')).not.toBeVisible();
    expect(writes).toBe(0);
    expect(external).toBeLessThanOrEqual(1); // only the opened tab itself

    // A search shows the full URL so every hit is visible.
    await page.getByRole('button', { name: 'Suche öffnen' }).click();
    await page.getByRole('searchbox').fill('B0C');
    await expect(row.locator('mark')).toHaveText('B0C');
    await expect(row.locator('.text-action')).toContainText(longUrl);
  });
}
