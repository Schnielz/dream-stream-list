import { expect, test } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

test('focused edit dialog field and composer stay within a shifted visual viewport', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.addInitScript(() => {
    const viewport = Object.assign(new EventTarget(), {
      height: 800,
      offsetTop: 0,
    });
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: viewport,
    });
  });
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
            content: { text: 'Original', checked: false },
          },
        ],
      },
    }),
  );
  await page.goto('/');
  await openOnlyStream(page);
  const resize = async (height: number, offsetTop: number) =>
    page.evaluate(
      ({ height, offsetTop }) => {
        const visual = window.visualViewport! as VisualViewport & {
          height: number;
          offsetTop: number;
        };
        visual.height = height;
        visual.offsetTop = offsetTop;
        visual.dispatchEvent(new Event('resize'));
        visual.dispatchEvent(new Event('scroll'));
      },
      { height, offsetTop },
    );
  const withinViewport = async (
    selector: string,
    top: number,
    bottom: number,
  ) => {
    await expect
      .poll(() =>
        page.locator(selector).evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return { top: rect.top, bottom: rect.bottom };
        }),
      )
      .toEqual({ top: expect.any(Number), bottom: expect.any(Number) });
    const box = await page.locator(selector).boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(top - 2);
    expect(box!.y + box!.height).toBeLessThanOrEqual(bottom + 2);
  };
  const composer = page.getByRole('region', { name: 'Composer' });
  await composer.getByRole('textbox', { name: 'Neuer Eintrag' }).focus();
  await resize(370, 42);
  await expect
    .poll(() =>
      page.locator('main').evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return [Math.round(rect.top), Math.round(rect.bottom)];
      }),
    )
    .toEqual([42, 412]);
  await withinViewport('.composer-input', 42, 412);
  await resize(800, 0);
  await page.locator('li[data-entry-id="one"] .text-action').click();
  // #271: the dialog opens without a focused field; the user taps one.
  await expect(page.locator('#edit-title')).toBeFocused();
  await page.getByLabel('Text bearbeiten').focus();
  await expect(page.getByLabel('Text bearbeiten')).toBeFocused();
  await resize(320, 45);
  await expect
    .poll(() =>
      page.locator('main').evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return [Math.round(rect.top), Math.round(rect.bottom)];
      }),
    )
    .toEqual([45, 365]);
  await withinViewport('dialog.edit-dialog textarea', 45, 365);
  // Save and cancel stay reachable above the keyboard.
  await withinViewport('dialog.edit-dialog .edit-actions', 45, 365);
  await resize(800, 0);
  await expect
    .poll(() =>
      page
        .locator('main')
        .evaluate((element) => Math.round(element.getBoundingClientRect().top)),
    )
    .toBe(0);
});
