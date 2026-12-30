import { expect, test, type Page } from '@playwright/test';
import { mockStreams, openStream } from './followup-mock.js';

// #389: „Was ist neu?“ opens once on a device that used an older version,
// never on a new one, and any time from the account menu.

/** A device from before this feature: only the language was cached. */
async function existingDevice(page: Page, language = 'de') {
  await page.addInitScript((value) => {
    if (!localStorage.getItem('dream-stream-language'))
      localStorage.setItem('dream-stream-language', value);
  }, language);
}

const dialog = (page: Page) => page.locator('dialog.release-notes-dialog');
const overview = (page: Page) => page.getByRole('list', { name: 'Streams' });

/** The entry right above „sign out“, independent of the language. */
async function openFromMenu(page: Page) {
  await page.locator('.profile .account').click();
  await page.locator('#account-panel button').nth(2).click();
  await expect(dialog(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await mockStreams(page);
});

test('a new device gets no dialog, also not after a reload', async ({
  page,
}) => {
  await page.goto('/');
  await expect(overview(page)).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  await page.reload();
  await expect(overview(page)).toBeVisible();
  // The menu works, so the app has settled: still nothing opened by itself.
  await page.locator('.profile .account').click();
  await expect(page.locator('#account-panel')).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
});

test('an existing device gets the dialog once', async ({ page }) => {
  await existingDevice(page);
  await page.goto('/');
  await expect(dialog(page)).toBeVisible();
  await expect(
    dialog(page).getByRole('heading', { name: 'Was ist neu?' }),
  ).toBeFocused();
  await expect(dialog(page).getByRole('listitem')).toHaveCount(3);
  await expect(dialog(page)).toContainText('eigenen Hintergrund');
  await dialog(page)
    .getByRole('button', { name: '„Was ist neu?“ schließen' })
    .click();
  await expect(dialog(page)).not.toBeVisible();
  await expect(page.locator('.profile .account')).toBeFocused();
  await page.reload();
  await expect(overview(page)).toBeVisible();
  await page.locator('.profile .account').click();
  await expect(page.locator('#account-panel')).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
});

test('the account menu opens it; Back closes only the dialog', async ({
  page,
}) => {
  await page.goto('/');
  await openStream(page, 'Einkauf');
  await page.locator('.profile .account').click();
  await page.getByRole('button', { name: 'Was ist neu?', exact: true }).click();
  await expect(dialog(page)).toBeVisible();
  await page.goBack();
  await expect(dialog(page)).not.toBeVisible();
  await expect(page.locator('.stream-title')).toHaveText('Einkauf');
  await openFromMenu(page);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).not.toBeVisible();
  await expect(page.locator('.stream-title')).toHaveText('Einkauf');
});

test('fits 320 px in light and dark', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await existingDevice(page);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/');
    await expect(overview(page)).toBeVisible();
    if (scheme === 'dark') await openFromMenu(page);
    await expect(dialog(page)).toBeVisible();
    expect(
      await dialog(page).evaluate((element) => ({
        dialog: element.scrollWidth - element.clientWidth,
        page: document.documentElement.scrollWidth - innerWidth,
        width: element.getBoundingClientRect().width,
      })),
    ).toEqual({ dialog: 0, page: 0, width: 320 });
    const close = await dialog(page).locator('header button').boundingBox();
    expect(close!.height).toBeGreaterThanOrEqual(44);
  }
});

test.describe('English', () => {
  test.use({ locale: 'en-US' });

  test('shows the English texts', async ({ page }) => {
    await existingDevice(page, 'en');
    await page.goto('/');
    await expect(dialog(page)).toBeVisible();
    await expect(
      dialog(page).getByRole('heading', { name: "What's new?" }),
    ).toBeVisible();
    await expect(dialog(page)).toContainText('pick several streams');
  });
});
