import { expect, test, type Page } from '@playwright/test';
import {
  focusOnBody,
  longPress,
  mockStreams,
  openStream,
} from './followup-mock.js';

/**
 * #199: selection and search are history layers. Back (browser/phone and the
 * header button) closes only them; the next back goes to the overview.
 */

const bar = (page: Page) => page.locator('.selection-bar');
const title = (page: Page) => page.locator('.stream-title');
const overview = (page: Page) => page.getByRole('list', { name: 'Streams' });
const streamSearch = (page: Page) =>
  page.getByRole('searchbox', { name: 'Einträge und Überschriften suchen' });
const headerBack = (page: Page) =>
  page.getByRole('button', { name: 'Zurück zur Streamliste' });
const historyLength = (page: Page) => page.evaluate(() => history.length);

const contexts = [
  { name: 'touch 390', width: 390, touch: true },
  { name: 'touch 320', width: 320, touch: true },
  { name: 'desktop 1200', width: 1200, touch: false },
];

for (const context of contexts) {
  test.describe(`back layers (${context.name})`, () => {
    test.use({ hasTouch: context.touch, isMobile: context.touch });
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: context.width, height: 760 });
      await mockStreams(page);
      await page.goto('/');
      await openStream(page, 'Garten');
    });

    test('back in selection mode only ends the selection', async ({ page }) => {
      const start = page.url();
      await longPress(page, 'mow');
      await expect(page.getByText('1 ausgewählt')).toBeVisible();
      await page.goBack();
      await expect(bar(page)).toHaveCount(0);
      await expect(title(page)).toHaveText('Garten');
      await expect(page.locator('li[data-entry-id="mow"]')).toBeVisible();
      expect(await focusOnBody(page)).toBe(false);
      await page.goBack();
      await expect(overview(page)).toBeVisible();
      // Never left the app.
      expect(page.url()).toBe(start);

      // The header back button does the same.
      await openStream(page, 'Garten');
      await longPress(page, 'seed');
      await headerBack(page).click();
      await expect(bar(page)).toHaveCount(0);
      await expect(title(page)).toHaveText('Garten');
      await headerBack(page).click();
      await expect(overview(page)).toBeVisible();
      expect(page.url()).toBe(start);
    });

    test('back with the search open only closes the search', async ({
      page,
    }) => {
      const toggle = page.getByRole('button', { name: 'Suche öffnen' });
      await toggle.click();
      await streamSearch(page).fill('Äpfel');
      await expect(page.locator('mark.active-match')).toHaveCount(1);
      await page.goBack();
      await expect(streamSearch(page)).toHaveCount(0);
      await expect(page.locator('mark')).toHaveCount(0);
      await expect(title(page)).toHaveText('Garten');
      await expect(toggle).toBeFocused();
      await page.goBack();
      await expect(overview(page)).toBeVisible();
    });

    test('opening and closing search and selection repeatedly adds no history entries', async ({
      page,
    }) => {
      const toggle = page.getByRole('button', {
        name: /^Suche (öffnen|schließen)$/,
      });
      await toggle.click();
      await expect(streamSearch(page)).toBeVisible();
      const length = await historyLength(page);
      for (let i = 0; i < 3; i++) {
        await toggle.click();
        await expect(streamSearch(page)).toHaveCount(0);
        await toggle.click();
        await expect(streamSearch(page)).toBeVisible();
        await expect.poll(() => historyLength(page)).toBe(length);
      }
      await toggle.click();
      await expect(streamSearch(page)).toHaveCount(0);
      for (let i = 0; i < 2; i++) {
        await longPress(page, 'mow');
        await bar(page)
          .getByRole('button', { name: 'Auswahl beenden' })
          .click();
        await expect(bar(page)).toHaveCount(0);
      }
      await expect.poll(() => historyLength(page)).toBe(length);
      // Only the stream's own entry is left: one back reaches the overview.
      await page.goBack();
      await expect(overview(page)).toBeVisible();
    });

    if (!context.touch)
      test('Escape still ends selection and search; their entries go too', async ({
        page,
      }) => {
        await page.getByRole('button', { name: 'Suche öffnen' }).click();
        await expect(streamSearch(page)).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(streamSearch(page)).toHaveCount(0);
        await longPress(page, 'mow');
        await page.keyboard.press('Escape');
        await expect(bar(page)).toHaveCount(0);
        expect(await focusOnBody(page)).toBe(false);
        await page.goBack();
        await expect(overview(page)).toBeVisible();
      });

    test('a draft still blocks leaving after the selection was closed by back', async ({
      page,
    }) => {
      await longPress(page, 'mow');
      await page
        .getByRole('textbox', { name: 'Neuer Eintrag' })
        .fill('Entwurf');
      await page.goBack();
      await expect(
        page.getByRole('textbox', { name: 'Neuer Eintrag' }),
      ).not.toBeFocused();
      await expect(bar(page)).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (history.state as { dreamStream?: string } | null)?.dreamStream,
          ),
        )
        .toBe('layer');
      await page.goBack();
      await expect(bar(page)).toHaveCount(0);
      await page.goBack();
      await expect(page.locator('app-snackbar .snackbar')).toContainText(
        'Zurück erst möglich',
      );
      await expect(title(page)).toHaveText('Garten');
      await expect(
        page.getByRole('textbox', { name: 'Neuer Eintrag' }),
      ).toHaveValue('Entwurf');
    });
  });
}

for (const context of [contexts[0]!, contexts[2]!]) {
  test.describe(`overview search hit (${context.name})`, () => {
    test.use({ hasTouch: context.touch, isMobile: context.touch });

    test('back closes the stream search, the next back shows the overview search with its hits', async ({
      page,
    }) => {
      await page.setViewportSize({ width: context.width, height: 760 });
      await mockStreams(page);
      await page.goto('/');
      const box = page.getByRole('searchbox', {
        name: 'Streams und Einträge durchsuchen',
      });
      await box.fill('äpfel');
      const hits = page
        .getByRole('region', { name: 'In Einträgen' })
        .getByRole('list', { name: 'Treffer in Einträgen' });
      await expect(hits.getByRole('button')).toHaveCount(2);
      await hits.getByRole('button', { name: /Äpfel ernten/ }).click();
      await expect(title(page)).toHaveText('Garten');
      await expect(streamSearch(page)).toHaveValue('äpfel');
      await expect(page.locator('mark.active-match')).toHaveCount(1);

      await page.goBack();
      await expect(streamSearch(page)).toHaveCount(0);
      await expect(page.locator('mark')).toHaveCount(0);
      await expect(title(page)).toHaveText('Garten');
      expect(await focusOnBody(page)).toBe(false);

      await page.goBack();
      await expect(box).toHaveValue('äpfel');
      await expect(hits.getByRole('button')).toHaveCount(2);

      // Same with the header back button.
      await hits.getByRole('button', { name: /Äpfel ernten/ }).click();
      await expect(streamSearch(page)).toHaveValue('äpfel');
      await headerBack(page).click();
      await expect(streamSearch(page)).toHaveCount(0);
      await headerBack(page).click();
      await expect(box).toHaveValue('äpfel');
      await expect(hits.getByRole('button')).toHaveCount(2);
    });
  });
}
