import { expect, test } from '@playwright/test';
import { tokenColor } from './theme.js';
import { openOnlyStream } from './helpers/open-only-stream.js';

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
          order: ['one', 'heading'],
          entries: [
            {
              entryId: 'one',
              streamId: 's',
              type: 'item',
              createdAt: '2026-01-01',
              content: { text: 'Alpha Alpha', checked: false },
            },
            {
              entryId: 'heading',
              streamId: 's',
              type: 'heading',
              createdAt: '2026-04-05T12:00:00Z',
              content: { text: '05.04.2026 Notiz' },
            },
          ],
        },
      }),
    );
    await page.goto('/');
    await openOnlyStream(page);
    const toggle = page.getByRole('button', { name: 'Suche öffnen' });
    const profile = page.getByRole('button', { name: 'Konto öffnen' });
    // #420: the account button leaves the stream header below 600 px.
    if (width > 600) {
      await expect(profile).toBeVisible();
      await expect(profile).toHaveAttribute('aria-expanded', 'false');
      await profile.click();
      await expect(
        page.getByRole('button', { name: 'Abmelden' }),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Konto schließen' }).click();
    } else await expect(profile).toHaveCount(0);
    // Title and subtitle are one block, centred against the toggle.
    const titleBox = (await page.locator('.stream-heading').boundingBox())!;
    const toggleBox = (await toggle.boundingBox())!;
    if (width > 600) {
      const profileBox = (await profile.boundingBox())!;
      expect(Math.abs(toggleBox.y - profileBox.y)).toBeLessThan(2);
      expect(toggleBox.x + toggleBox.width).toBeLessThanOrEqual(profileBox.x);
    }
    expect(
      Math.abs(
        titleBox.y + titleBox.height / 2 - (toggleBox.y + toggleBox.height / 2),
      ),
    ).toBeLessThan(3);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle.locator('svg')).toBeVisible();
    const size = await toggle.boundingBox();
    expect(size!.width).toBeGreaterThanOrEqual(44);
    expect(size!.height).toBeGreaterThanOrEqual(44);
    await toggle.focus();
    await page.keyboard.press('Enter');
    const close = page.getByRole('button', { name: 'Suche schließen' });
    await expect(close).toHaveAttribute('aria-expanded', 'true');
    await expect(close).toHaveCSS(
      'background-color',
      await tokenColor(page, '--accent-soft'),
    );
    const input = page.getByRole('searchbox', {
      name: 'Einträge und Überschriften suchen',
    });
    await expect(input).toBeFocused();
    await input.fill('Alpha');
    await expect(page.getByTestId('match-count')).toHaveText('1/2');
    await page.getByRole('button', { name: 'Nächster Treffer' }).click();
    await expect(page.getByTestId('match-count')).toHaveText('2/2');
    await input.fill('05.04.2026');
    await expect(page.getByTestId('match-count')).toHaveText('1/2');
    const heading = page.locator('li[data-entry-id="heading"]');
    await expect(heading.locator('h3 mark.active-match')).toHaveText(
      '05.04.2026',
    );
    await page.getByRole('button', { name: 'Nächster Treffer' }).click();
    await expect(page.getByTestId('match-count')).toHaveText('2/2');
    await expect(heading.locator('time mark.active-match')).toHaveText(
      '05.04.2026',
    );
    await page.getByRole('button', { name: 'Vorheriger Treffer' }).click();
    await expect(heading.locator('h3 mark.active-match')).toHaveText(
      '05.04.2026',
    );
    await input.fill('[');
    await expect(page.getByTestId('match-count')).toHaveText('0/0');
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
