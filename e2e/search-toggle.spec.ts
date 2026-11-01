import { expect, test } from '@playwright/test';

for (const width of [390, 1200]) {
  test(`search toggle stays accessible at ${width}px`, async ({ page }) => {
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
          order: ['one'],
          entries: [
            {
              entryId: 'one',
              streamId: 's',
              type: 'item',
              createdAt: '2026-01-01',
              content: { text: 'Alpha Alpha', checked: false },
            },
          ],
        },
      }),
    );
    await page.goto('/');
    const toggle = page.getByRole('button', { name: 'Suche öffnen' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle.locator('svg')).toBeVisible();
    const size = await toggle.boundingBox();
    expect(size!.width).toBeGreaterThanOrEqual(44);
    expect(size!.height).toBeGreaterThanOrEqual(44);
    await toggle.focus();
    await page.keyboard.press('Enter');
    const close = page.getByRole('button', { name: 'Suche schließen' });
    await expect(close).toHaveAttribute('aria-expanded', 'true');
    await expect(close).toHaveCSS('background-color', 'rgb(237, 244, 238)');
    const input = page.getByRole('searchbox', {
      name: 'Einträge und Überschriften suchen',
    });
    await expect(input).toBeFocused();
    await input.fill('Alpha');
    await expect(page.getByTestId('match-count')).toHaveText('1/2');
    await page.getByRole('button', { name: 'Nächster Treffer' }).click();
    await expect(page.getByTestId('match-count')).toHaveText('2/2');
    await close.click();
    await expect(
      page.getByRole('button', { name: 'Suche öffnen' }),
    ).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('Control+k');
    await expect(input).toHaveValue('');
    await input.fill('Alpha');
    await page.keyboard.press('Escape');
    await expect(input).toBeHidden();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('');
  });
}
