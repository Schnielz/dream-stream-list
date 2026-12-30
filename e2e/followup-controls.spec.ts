import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  focusOnBody,
  longPress,
  mockStreams,
  openStream,
  shot,
} from './followup-mock.js';
import { closeSettings, openSettings } from './settings.js';
import { tokenColor } from './theme.js';

/**
 * #199: selection bar order, trash drop zone, closable undo message without
 * expiry hint, done bubble tone and the account menu closing outside.
 * With SHOTS_DIR set, the tests also save screenshots there (not committed).
 */

const box = async (locator: Locator) => (await locator.boundingBox())!;
const snackbar = (page: Page) => page.locator('app-snackbar .snackbar');

async function start(
  page: Page,
  width: number,
  options: { height?: number; fillerRows?: number } = {},
) {
  await page.setViewportSize({ width, height: options.height ?? 760 });
  const mock = await mockStreams(page, options);
  await page.goto('/');
  await openStream(page, 'Garten');
  return mock;
}

for (const { width, touch } of [
  { width: 320, touch: true },
  { width: 390, touch: true },
  { width: 1200, touch: false },
]) {
  test.describe(`selection bar order at ${width}px`, () => {
    test.use({ hasTouch: touch, isMobile: touch });

    test('count, Bearbeiten, Details, Verschieben, Löschen, Beenden in visible and tab order', async ({
      page,
    }) => {
      await start(page, width);
      await longPress(page, 'mow');
      const bar = page.locator('.selection-bar');
      await expect(bar.getByText('1 ausgewählt')).toBeVisible();
      const names = [
        'Auswahl bearbeiten',
        'Details zur Auswahl anzeigen',
        'Auswahl verschieben',
        'Auswahl löschen',
        'Auswahl beenden',
      ];
      // DOM order (= tab order) with unchanged accessible names.
      expect(
        await bar.evaluate((element) =>
          [...element.children].map(
            (child) =>
              child.getAttribute('aria-label') ?? child.textContent?.trim(),
          ),
        ),
      ).toEqual(['1 ausgewählt', ...names]);
      const buttons = names.map((name) =>
        bar.getByRole('button', { name, exact: true }),
      );
      const count = await box(bar.locator('strong'));
      const boxes = await Promise.all(buttons.map(box));
      // #273: phones (≤ 600 px) show the count above the one action row.
      const phone = width <= 600;
      if (phone)
        expect(count.y + count.height).toBeLessThanOrEqual(boxes[0]!.y);
      let left = phone ? 0 : count.x + count.width;
      for (const button of boxes) {
        expect(button.x).toBeGreaterThanOrEqual(left - 0.5);
        expect(Math.abs(button.y - boxes[0]!.y)).toBeLessThan(2);
        expect(button.height).toBeGreaterThanOrEqual(44);
        expect(button.width).toBeGreaterThanOrEqual(44);
        left = button.x + button.width;
      }
      expect(left).toBeLessThanOrEqual(width);
      expect((await box(bar)).height).toBeLessThanOrEqual(phone ? 84 : 64);
      expect(
        await bar
          .locator('strong')
          .evaluate((count) => count.scrollWidth <= count.clientWidth),
      ).toBe(true);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      // Keyboard: visible order.
      await expect(buttons[0]!).toBeEnabled();
      await buttons[0]!.focus();
      await expect(buttons[0]!).toBeFocused();
      for (const next of buttons.slice(1)) {
        await page.keyboard.press('Tab');
        await expect(next).toBeFocused();
      }
      if (width === 390) await shot(page, 'selection-bar-390');
      // Beenden: focus goes to the row, not to <body>.
      await page.keyboard.press('Enter');
      await expect(bar).toHaveCount(0);
      expect(await focusOnBody(page)).toBe(false);
    });
  });
}

// #420: the stream header keeps the account button above 600 px only.
const ACCOUNT_IN_HEADER = 700;

test.describe('touch 390', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('trash drop zone is large, rounded, with icon, clearly highlighted and below the list', async ({
    page,
  }) => {
    const { mutations } = await start(page, 390);
    await longPress(page, 'mow');
    const handle = page.locator('li[data-entry-id="mow"] .drag-handle');
    await expect
      .poll(() => handle.evaluate((h) => getComputedStyle(h).opacity))
      .toBe('1');
    const from = await box(handle);
    const x = from.x + from.width / 2;
    await page.mouse.move(x, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, from.y + from.height / 2 + 12);
    await page.mouse.move(x, from.y + from.height / 2 + 40);
    const trash = page.locator('[data-trash]');
    await expect(trash).toBeVisible();
    await expect(trash).toContainText('Papierkorb – 1 Eintrag löschen');
    await expect(trash.locator('svg')).toBeVisible();
    await expect(trash).toHaveCSS('border-top-left-radius', '16px');
    const zone = await box(trash);
    const viewport = page.viewportSize()!;
    expect(zone.height).toBeGreaterThanOrEqual(88);
    expect(zone.x).toBeGreaterThanOrEqual(8);
    expect(zone.x + zone.width).toBeLessThanOrEqual(viewport.width - 8);
    expect(zone.y + zone.height).toBeLessThanOrEqual(viewport.height - 8);
    // It lies over the composer, not over the rows or the autoscroll edge.
    const list = await box(page.locator('.stream-scroll'));
    expect(zone.y).toBeGreaterThanOrEqual(list.y + list.height - 1);
    await expect(trash).not.toHaveClass(/over-trash/);
    await shot(page, 'trash-drag-390');

    await page.mouse.move(x, zone.y + zone.height / 2);
    await expect(trash).toHaveClass(/over-trash/);
    await expect(trash).toHaveCSS(
      'background-color',
      await tokenColor(page, '--danger'),
    );
    await expect(trash).toHaveCSS('color', 'rgb(255, 255, 255)');
    await shot(page, 'trash-over-390');
    await page.mouse.up();
    await expect(page.locator('li[data-entry-id="mow"]')).toHaveCount(0);
    expect(mutations.map((m) => m.kind)).toEqual(['deleteMany']);
  });

  test('done bubbles are a lighter tone of the open bubble per accent', async ({
    page,
  }) => {
    await start(page, 390);
    const done = page.locator('li[data-entry-id="water"] .bubble');
    const open = page.locator('li[data-entry-id="mow"] .bubble');
    for (const accent of ['Lila', 'Blau']) {
      if (accent !== 'Lila') {
        // #271: the accent lives in the settings dialog.
        const settings = await openSettings(page);
        await settings
          .getByRole('radiogroup', { name: 'Akzentfarbe' })
          .getByRole('radio', { name: accent, exact: true })
          .click();
        await closeSettings(page);
        await expect(page.locator('#account-panel')).toHaveCount(0);
      }
      const doneColor = await done.evaluate(
        (el) => getComputedStyle(el).backgroundColor,
      );
      expect(doneColor).toBe(await tokenColor(page, '--bubble-done'));
      expect(doneColor).not.toBe('rgb(255, 255, 255)');
      expect(doneColor).not.toBe(
        await open.evaluate((el) => getComputedStyle(el).backgroundColor),
      );
      // Still clearly done: struck through, muted, tick.
      await expect(
        page.locator('li[data-entry-id="water"] .entry-text'),
      ).toHaveCSS('text-decoration-line', 'line-through');
      await shot(page, `done-bubbles-${accent.toLowerCase()}-390`);
    }
  });

  test('the undo message can be closed without undoing; the next deletion shows it again', async ({
    page,
  }) => {
    const { mutations } = await start(page, 390);
    await longPress(page, 'mow');
    await page
      .locator('.selection-bar')
      .getByRole('button', { name: 'Auswahl löschen' })
      .click();
    await expect(snackbar(page)).toContainText('Gelöscht.');
    const close = snackbar(page).getByRole('button', {
      name: 'Meldung schließen',
    });
    const closeBox = await box(close);
    expect(closeBox.width).toBeGreaterThanOrEqual(44);
    expect(closeBox.height).toBeGreaterThanOrEqual(44);
    await expect(
      snackbar(page).getByRole('button', { name: /^Rückgängig/ }),
    ).toBeVisible();
    await shot(page, 'undo-snackbar-390');
    await close.click();
    await expect(snackbar(page)).toHaveCount(0);
    await expect(page.locator('li[data-entry-id="mow"]')).toHaveCount(0);
    expect(mutations.map((m) => m.kind)).toEqual(['deleteMany']);
    // A new deletion shows a new message.
    await longPress(page, 'seed');
    await page
      .locator('.selection-bar')
      .getByRole('button', { name: 'Auswahl löschen' })
      .click();
    await expect(snackbar(page)).toContainText('Gelöscht.');
    expect(mutations.map((m) => m.kind)).toEqual(['deleteMany', 'deleteMany']);
  });

  test('account menu closes on a tap outside without checking the entry below', async ({
    page,
  }) => {
    const { mutations } = await start(page, ACCOUNT_IN_HEADER, {
      height: 900,
      fillerRows: 9,
    });
    const account = page.getByRole('button', { name: 'Konto öffnen' });
    await account.click();
    await expect(page.locator('#account-panel')).toBeVisible();
    await shot(page, 'account-menu-390');
    // Use a checkbox genuinely below the complete menu, never a menu control.
    const check = page.getByRole('checkbox', { name: 'Füllzeile 8' });
    const target = await box(check);
    const panel = await box(page.locator('#account-panel'));
    expect(target.y).toBeGreaterThan(panel.y + panel.height);
    await page.touchscreen.tap(
      target.x + target.width / 2,
      target.y + target.height / 2,
    );
    await expect(page.locator('#account-panel')).toHaveCount(0);
    await expect(check).not.toBeChecked();
    // Give a late click the chance to arrive.
    await page.waitForTimeout(300);
    await expect(check).not.toBeChecked();
    expect(mutations).toEqual([]);
    // Nothing else opened underneath (no dialog, no editor).
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByLabel('Text bearbeiten')).toHaveCount(0);
    // The next tap works normally again: it sends the check.
    await page.touchscreen.tap(
      target.x + target.width / 2,
      target.y + target.height / 2,
    );
    await expect.poll(() => mutations.length).toBe(1);
  });
  test('after an outside touch-scroll closed the menu, keyboard Enter still works', async ({
    page,
  }) => {
    await start(page, ACCOUNT_IN_HEADER, { height: 900, fillerRows: 9 });
    await page.evaluate(() => {
      const w = window as unknown as { cancels: number };
      w.cancels = 0;
      window.addEventListener('pointercancel', () => w.cancels++, true);
    });
    await page.getByRole('button', { name: 'Konto öffnen' }).click();
    await expect(page.locator('#account-panel')).toBeVisible();
    // A touch drag outside the panel: the browser pans and ends the
    // pointer gesture with pointercancel instead of pointerup and click.
    const list = await box(page.locator('.stream-scroll'));
    const x = list.x + list.width / 2;
    const y = list.y + list.height - 40;
    const panel = await box(page.locator('#account-panel'));
    expect(y).toBeGreaterThan(panel.y + panel.height);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchEnd' | 'touchMove', dy: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y: y - dy, id: 1 }],
      });
    await touch('touchStart', 0);
    for (const dy of [10, 30, 60, 90, 120]) await touch('touchMove', dy);
    await touch('touchEnd', 120);
    await expect(page.locator('#account-panel')).toHaveCount(0);
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { cancels: number }).cancels),
      )
      .toBeGreaterThan(0);
    // The next keyboard activation is not swallowed.
    const search = page.getByRole('button', { name: 'Suche öffnen' });
    await search.focus();
    await expect(search).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('button', { name: 'Suche schließen' }),
    ).toBeVisible();
  });

  test('keyboard Enter works right after an outside tap closed the menu', async ({
    page,
  }) => {
    await start(page, ACCOUNT_IN_HEADER, { height: 900, fillerRows: 9 });
    await page.getByRole('button', { name: 'Konto öffnen' }).click();
    await expect(page.locator('#account-panel')).toBeVisible();
    const check = await box(
      page.getByRole('checkbox', { name: 'Füllzeile 8' }),
    );
    const panel = await box(page.locator('#account-panel'));
    expect(check.y).toBeGreaterThan(panel.y + panel.height);
    await page.touchscreen.tap(
      check.x + check.width / 2,
      check.y + check.height / 2,
    );
    await expect(page.locator('#account-panel')).toHaveCount(0);
    const search = page.getByRole('button', { name: 'Suche öffnen' });
    await search.focus();
    await expect(search).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('button', { name: 'Suche schließen' }),
    ).toBeVisible();
  });
});

test.describe('undo message close (desktop 1200)', () => {
  test('closing with the keyboard keeps focus on a sensible element, not on body', async ({
    page,
  }) => {
    await start(page, 1200);
    await longPress(page, 'mow');
    await page
      .locator('.selection-bar')
      .getByRole('button', { name: 'Auswahl löschen' })
      .click();
    await expect(snackbar(page)).toContainText('Gelöscht.');
    const close = snackbar(page).getByRole('button', {
      name: 'Meldung schließen',
    });
    await close.focus();
    await expect(close).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(snackbar(page)).toHaveCount(0);
    expect(await focusOnBody(page)).toBe(false);
    // The composer or the stream itself, where the user was working.
    expect(
      await page.evaluate(
        () =>
          !!document.activeElement?.closest('.composer-input, .stream-scroll'),
      ),
    ).toBe(true);
  });
});

test.describe('account menu (desktop 1200)', () => {
  test('closes on a click outside without opening the stream below, and on Escape', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1200, height: 760 });
    await mockStreams(page);
    await page.goto('/');
    const account = page.getByRole('button', { name: 'Konto öffnen' });
    await account.click();
    await expect(page.locator('#account-panel')).toBeVisible();
    await page
      .getByRole('list', { name: 'Streams' })
      .getByRole('button', { name: /^Garten/ })
      .click();
    await expect(page.locator('#account-panel')).toHaveCount(0);
    await expect(page.locator('.stream-title')).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'Streams' })).toBeVisible();

    // Escape from inside the menu: closed, focus back on the account button.
    await account.click();
    // #328: the overview panel has no stream-manager entry; focus another
    // menu button instead.
    await page
      .locator('#account-panel')
      .getByRole('button', { name: 'Einstellungen', exact: true })
      .focus();
    await page.keyboard.press('Escape');
    await expect(page.locator('#account-panel')).toHaveCount(0);
    await expect(account).toBeFocused();
    // Clicks inside the menu still work (#271: „Einstellungen“ opens its
    // dialog and closes the menu).
    await account.click();
    await page
      .locator('#account-panel')
      .getByRole('button', { name: 'Einstellungen', exact: true })
      .click();
    await expect(page.locator('#account-panel')).toHaveCount(0);
    await expect(page.locator('dialog.settings-dialog')).toBeVisible();
  });
});
