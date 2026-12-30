import { expect, test } from '@playwright/test';
import { tokenColor } from './theme.js';
import { openOnlyStream } from './helpers/open-only-stream.js';
import { composerAction } from './helpers/composer.js';

for (const width of [390, 1200]) {
  test(`completion and selection remain distinct at ${width}px`, async ({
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
          order: ['open', 'done'],
          entries: [
            {
              entryId: 'open',
              streamId: 's',
              type: 'item',
              createdAt: '2026-01-01',
              content: { text: 'Offen', checked: false },
            },
            {
              entryId: 'done',
              streamId: 's',
              type: 'item',
              createdAt: '2026-01-01',
              content: { text: 'Erledigt', checked: true },
            },
          ],
        },
      }),
    );
    await page.goto('/');
    await openOnlyStream(page);
    const composer = page.getByRole('region', { name: 'Composer' });
    const scroll = page.getByLabel('Stream-Scrollbereich');
    const input = composer.getByRole('textbox', { name: 'Neuer Eintrag' });
    await expect(input).toBeVisible();
    await expect(input).toHaveValue('');
    await (await composerAction(composer, 'Überschrift hinzufügen')).click();
    const headingInput = composer.getByRole('textbox', {
      name: 'Neue Überschrift',
    });
    await expect(headingInput).toHaveValue('');
    await headingInput.fill('Eine Überschrift');
    await expect(
      composer.getByRole('textbox', { name: 'Neue Überschrift' }),
    ).toHaveValue('Eine Überschrift');
    await expect(composer.locator('form')).toHaveCount(0);
    await expect(composer.getByText('Neuer Entwurf')).toHaveCount(0);
    await composer
      .getByRole('button', { name: 'Zurück zum Listeneintrag' })
      .click();
    await expect(
      composer.getByRole('textbox', { name: 'Neuer Eintrag' }),
    ).toHaveValue('Eine Überschrift');
    await page.getByRole('button', { name: 'Eingabe löschen' }).click();
    await expect(input).toHaveValue('');
    const bounds = await composer.boundingBox();
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(800);
    const height = await scroll.evaluate((el) => el.clientHeight);
    await page.setViewportSize({ width, height: 1000 });
    // visualViewport updates after window resize in some Chromium builds.
    await expect
      .poll(() => scroll.evaluate((el) => el.clientHeight))
      .toBeGreaterThan(height + 100);
    await input.fill('Ein neuer Eintrag');
    await expect(input).toHaveValue('Ein neuer Eintrag');
    await expect(composer.locator('textarea')).toHaveCount(1);
    await page.getByRole('button', { name: 'Eingabe löschen' }).click();
    const done = page.locator('li[data-entry-id="done"]');
    const open = page.locator('li[data-entry-id="open"]');
    const rowHeight = await open.evaluate(
      (row) => row.getBoundingClientRect().height,
    );
    expect(rowHeight).toBeGreaterThanOrEqual(44);
    expect(rowHeight).toBeLessThanOrEqual(45);
    for (const action of [
      open.locator('.menu-trigger'),
      open.locator('.drag-handle'),
    ]) {
      const size = await action.evaluate((element) =>
        element.getBoundingClientRect(),
      );
      expect(size.width).toBeGreaterThanOrEqual(44);
      expect(size.height).toBeGreaterThanOrEqual(44);
    }
    // #195: no separate box around the handle; it blends into its bubble.
    const handle = open.locator('.drag-handle');
    await expect(handle).toHaveCSS(
      'background-color',
      await tokenColor(page, '--bubble-own'),
    );
    await expect(handle.locator('svg')).toBeVisible();
    await expect(done.getByRole('checkbox')).toBeChecked();
    await expect(done).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(done.locator('.bubble')).toHaveCSS(
      'background-color',
      await tokenColor(page, '--bubble-done'),
    );
    await expect(done.locator('.entry-text')).toHaveCSS(
      'color',
      await tokenColor(page, '--muted'),
    );
    await expect(done.locator('.entry-text')).toHaveCSS('opacity', '1');
    await expect(done.locator('.entry-text')).toHaveCSS(
      'text-decoration-line',
      'line-through',
    );
    await open.locator('.menu-trigger').click();
    await open.getByRole('button', { name: 'Auswählen', exact: true }).click();
    await done.getByRole('button', { name: 'Erledigt auswählen' }).click();
    await open.getByRole('button', { name: 'Offen auswählen' }).click();
    await expect(
      done.getByRole('button', { name: 'Erledigt auswählen' }),
    ).toHaveAttribute('aria-pressed', 'true');
    // #195: selection is an accent frame around the bubble; the checked
    // bubble keeps its pale colour, so both states stay distinct.
    const doneBubble = done.locator('.bubble');
    await expect(doneBubble).toHaveCSS('outline-style', 'solid');
    await expect(doneBubble).toHaveCSS('outline-width', '2px');
    await expect(doneBubble).toHaveCSS(
      'outline-color',
      await tokenColor(page, '--accent'),
    );
    await expect(doneBubble).toHaveCSS(
      'background-color',
      await tokenColor(page, '--bubble-done'),
    );
    const contrast = await done.locator('.entry-text').evaluate((text) => {
      const luminance = (color: string) => {
        // Any CSS colour (rgb, oklch …) to sRGB channels via a 1×1 canvas.
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const context = canvas.getContext('2d')!;
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const channels = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
        const linear = channels.map((channel) => {
          const value = channel / 255;
          return value <= 0.04045
            ? value / 12.92
            : ((value + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
      };
      const foreground = luminance(getComputedStyle(text).color);
      const background = luminance(
        getComputedStyle(text.closest('.bubble')!).backgroundColor,
      );
      return (
        (Math.max(foreground, background) + 0.05) /
        (Math.min(foreground, background) + 0.05)
      );
    });
    expect(contrast).toBeGreaterThanOrEqual(4.5);
    await expect(doneBubble).toHaveCSS(
      'box-shadow',
      `${await tokenColor(page, '--line')} 0px 0px 0px 1px inset`,
    );
    await expect(done.locator('.entry-text')).toHaveCSS(
      'text-decoration-line',
      'line-through',
    );
    await expect(open.locator('.bubble')).toHaveCSS('outline-style', 'none');
    await expect(open.locator('.bubble')).toHaveCSS(
      'background-color',
      await tokenColor(page, '--bubble-own'),
    );
    await page.getByRole('button', { name: 'Auswahl beenden' }).click();
    await expect(done.getByRole('checkbox')).toBeChecked();
  });
}
