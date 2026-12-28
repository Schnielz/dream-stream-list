import { expect, test } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

for (const width of [320, 1440]) {
  test(`details remain usable with long content at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 400 });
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
          order: ['item'],
          entries: [
            {
              entryId: 'item',
              streamId: 's',
              type: 'item',
              createdAt: '2026-01-03T12:00:00Z',
              content: { text: 'LongUnbrokenText'.repeat(100), checked: false },
            },
          ],
        },
      }),
    );
    await page.goto('/');
    await openOnlyStream(page);
    const trigger = page
      .locator('li[data-entry-id="item"]')
      .getByRole('button', { name: /^Menü für/ });
    const open = async () => {
      await trigger.click({ timeout: 5000 });
      await page.getByRole('button', { name: 'Details anzeigen' }).click();
    };
    await open();
    const dialog = page.getByRole('dialog');
    const close = dialog.getByRole('button', { name: 'Details schließen' });
    await expect(dialog).toBeVisible();
    await expect(close).toBeInViewport();
    const geometry = await dialog.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return {
        width: rect.width,
        height: rect.height,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      };
    });
    expect(geometry.width).toBeCloseTo(Math.min(420, width - 32), 0);
    expect(geometry.height).toBeLessThanOrEqual(360);
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth);
    await expect(dialog.locator('time')).toHaveAttribute(
      'datetime',
      '2026-01-03T12:00:00Z',
    );
    await expect(dialog.locator('dl')).toContainText('Offen');
    const content = dialog.locator('.details-content');
    const overflow = await content.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
      return element.scrollHeight > element.clientHeight;
    });
    expect(overflow).toBe(true);
    await expect(close).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(trigger).toBeFocused();
    await open();
    await close.click();
    await expect(trigger).toBeFocused();
    await open();
    await dialog.getByRole('button', { name: 'Bearbeiten' }).click();
    // #271: the edit dialog opens with its title focused, no field.
    await expect(page.locator('#edit-title')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog.edit-dialog')).not.toBeVisible();
    await page.getByRole('textbox', { name: 'Neuer Eintrag' }).fill('Entwurf');
    await open();
    await expect(
      dialog.getByRole('button', { name: 'Bearbeiten' }),
    ).toBeDisabled();
    await close.click();
    await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const viewport = page.getByLabel('Stream-Scrollbereich');
    const before = await viewport.evaluate((element) => element.scrollTop);
    // Aim at an actually exposed part of the scroll area, not the fixed menu.
    const point = await viewport.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const left = Math.max(0, rect.left);
      const right = Math.min(window.innerWidth, rect.right);
      const top = Math.max(0, rect.top);
      const bottom = Math.min(window.innerHeight, rect.bottom);
      for (let y = top + 2; y < bottom - 2; y += 4) {
        for (let x = left + 2; x < right - 2; x += 4) {
          const hit = document.elementFromPoint(x, y);
          if (hit && element.contains(hit)) return { x, y };
        }
      }
      return null;
    });
    expect(
      point,
      'an exposed stream point must receive the wheel',
    ).not.toBeNull();
    await page.mouse.move(point!.x, point!.y);
    await page.mouse.wheel(0, before > 0 ? -120 : 120);
    await expect
      .poll(() => viewport.evaluate((element) => element.scrollTop))
      .not.toBe(before);
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });
}
