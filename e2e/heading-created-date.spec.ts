import { expect, test } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

for (const width of [320, 1200]) {
  for (const [length, text] of [
    ['short', 'Überschrift'],
    ['long', 'Eine sehr lange Überschrift '.repeat(6)],
  ]) {
    test(`${length} heading creation date and actions at ${width}px`, async ({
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
              {
                streamId: 's',
                role: 'owner',
                revision: '0',
                orderRevision: '0',
              },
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
            order: ['heading', 'item'],
            entries: [
              {
                entryId: 'heading',
                streamId: 's',
                type: 'heading',
                createdAt: '2026-01-02T12:00:00Z',
                content: { text },
              },
              {
                entryId: 'item',
                streamId: 's',
                type: 'item',
                createdAt: '2026-01-03T12:00:00Z',
                content: { text: 'Normaler Eintrag', checked: false },
              },
            ],
          },
        }),
      );
      await page.goto('/');
      await openOnlyStream(page);
      const heading = page.locator('li[data-entry-id="heading"]');
      const item = page.locator('li[data-entry-id="item"]');
      const date = heading.locator('time');
      await expect(date).toHaveText('02.01.2026');
      await expect(date).toHaveAttribute('datetime', '2026-01-02T12:00:00Z');
      await expect(date).toHaveAttribute(
        'aria-label',
        'Angelegt am 02.01.2026',
      );
      await expect(item.locator('time')).toHaveCount(0);
      const bounds = await heading.locator('.entry-line').evaluate((line) => {
        const title = line.querySelector('h3')!.getBoundingClientRect();
        const time = line.querySelector('time')!.getBoundingClientRect();
        const drag = line
          .querySelector('.drag-handle')!
          .getBoundingClientRect();
        return {
          titleRight: title.right,
          dateLeft: time.left,
          dateRight: time.right,
          dragLeft: drag.left,
          lineRight: line.getBoundingClientRect().right,
          titleCenter: title.top + title.height / 2,
          dateCenter: time.top + time.height / 2,
          dragCenter: drag.top + drag.height / 2,
          titleHeight: title.height,
          titleWidth: title.width,
          titleBottom: title.bottom,
          dateTop: time.top,
        };
      });
      expect(bounds.dateRight).toBeLessThanOrEqual(bounds.dragLeft);
      expect(bounds.dragLeft).toBeLessThan(bounds.lineRight);
      if (width === 320 && length === 'long') {
        // #195: beside ⋮ and the handle a long title keeps ≥ 120 px; the
        // date moves below it instead of squeezing it.
        expect(bounds.titleWidth).toBeGreaterThanOrEqual(120);
        expect(bounds.dateTop).toBeGreaterThanOrEqual(bounds.titleBottom - 1);
      } else {
        expect(bounds.titleRight).toBeLessThanOrEqual(bounds.dateLeft);
        expect(Math.abs(bounds.titleCenter - bounds.dragCenter)).toBeLessThan(
          1,
        );
        expect(Math.abs(bounds.dateCenter - bounds.dragCenter)).toBeLessThan(1);
      }
      if (length === 'long') {
        const title = heading.locator('h3');
        await expect(title).toHaveCSS('white-space', 'nowrap');
        await expect(title).toHaveCSS('overflow', 'hidden');
        await expect(title).toHaveCSS('text-overflow', 'ellipsis');
        expect(
          await title.evaluate((element) => element.scrollWidth),
        ).toBeGreaterThan(
          await title.evaluate((element) => element.clientWidth),
        );
      }
      await heading.getByRole('button', { name: /Menü für/ }).focus();
      await page.keyboard.press('Enter');
      await heading.getByRole('button', { name: 'Details anzeigen' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.getByRole('button', { name: 'Details schließen' }).click();
      await item.getByRole('button', { name: /Menü für/ }).click();
      await item.getByRole('button', { name: 'Details anzeigen' }).click();
      await expect(page.getByRole('dialog').locator('time')).toHaveAttribute(
        'datetime',
        '2026-01-03T12:00:00Z',
      );
    });
  }
}
