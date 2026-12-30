import { expect, test } from '@playwright/test';
import { tokenColor } from './theme.js';
import { openOnlyStream } from './helpers/open-only-stream.js';

for (const width of [390, 1200]) {
  test(`item text edits without checking at ${width}px`, async ({ page }) => {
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
          order: ['open'],
          entries: [
            {
              entryId: 'open',
              streamId: 's',
              type: 'item',
              createdAt: '2026-01-01',
              content: { text: 'Offen', checked: false },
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
    await page.goto('/');
    await openOnlyStream(page);
    const row = page.locator('li[data-entry-id="open"]');
    await row.locator('.text-action').click();
    // #271: a modal dialog with its title focused (no keyboard).
    const editDialog = page.locator('dialog.edit-dialog');
    await expect(editDialog).toBeVisible();
    await expect(page.locator('#edit-title')).toBeFocused();
    await expect(
      row.getByRole('checkbox', { name: 'Offen' }),
    ).not.toBeChecked();
    expect(writes).toBe(0);
    await page
      .getByRole('textbox', { name: 'Text bearbeiten' })
      .press('Escape');
    await expect(editDialog).not.toBeVisible();
    // Escape only schedules the render that removes the editor and reenables
    // this button. focus() on the still disabled button is a silent no-op; the
    // render then returns focus to the menu trigger and Enter opens the menu
    // instead of the editor (#130, #173). Wait for the render, then require
    // the focus to have landed before pressing Enter.
    await expect(row.locator('.text-action')).toBeEnabled();
    await row.locator('.text-action').focus();
    await expect(row.locator('.text-action')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(editDialog).toBeVisible();
    await expect(page.locator('#edit-title')).toBeFocused();
    expect(writes).toBe(0);
  });
  test(`row actions are accessible at ${width}px`, async ({ page }) => {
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
          order: ['open'],
          entries: [
            {
              entryId: 'open',
              streamId: 's',
              type: 'item',
              createdAt: '2026-01-01',
              content: { text: 'Offen', checked: false },
            },
          ],
        },
      }),
    );
    await page.goto('/');
    await openOnlyStream(page);
    const row = page.locator('li[data-entry-id="open"]');
    const trigger = row.getByRole('button', { name: 'Menü für Offen' });
    await expect(row.getByRole('button', { name: 'Bearbeiten' })).toHaveCount(
      0,
    );
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(row.getByRole('button', { name: 'Bearbeiten' })).toBeFocused();
    // A queued scroll notification at the opening position must not close it.
    await page.evaluate(() => window.dispatchEvent(new Event('scroll')));
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const main = page.locator('main');
    await main.evaluate((element) =>
      element.dispatchEvent(new Event('scroll')),
    );
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const mainBefore = await main.evaluate((element) => element.scrollTop);
    const triggerBefore = await trigger.boundingBox();
    await main.evaluate((element) => {
      const spacer = document.createElement('div');
      spacer.style.flex = '0 0 1000px';
      element.append(spacer);
      element.scrollTop += 80;
    });
    await expect
      .poll(() => main.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(mainBefore);
    await expect
      .poll(async () => (await trigger.boundingBox())!.y)
      .toBeLessThan(triggerBefore!.y);
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await main.evaluate((element) => {
      element.scrollTop = 0;
    });
    await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    // Make the outer document scrollable without changing the stream scroller.
    await page.evaluate(() => {
      const spacer = document.createElement('div');
      spacer.style.height = '1000px';
      document.body.append(spacer);
    });
    const before = await trigger.boundingBox();
    await page.evaluate(() => window.scrollBy(0, 80));
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(0);
    const after = await trigger.boundingBox();
    expect(after!.y).toBeLessThan(before!.y);
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await page.evaluate(() => window.scrollTo(0, 0));
    await trigger.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await trigger.click();
    await row.getByRole('button', { name: 'Details anzeigen' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Details schließen' }).click();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await row.getByRole('button', { name: 'Bearbeiten' }).click();
    await expect(page.locator('#edit-title')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await trigger.click();
    await row.getByRole('button', { name: 'Auswählen' }).click();
    await expect(
      row.getByRole('button', { name: 'Offen auswählen' }),
    ).toHaveAttribute('aria-pressed', 'true');
    const selection = page.locator('.selection-bar');
    await expect(selection).toHaveCSS(
      'background-color',
      await tokenColor(page, '--accent-soft'),
    );
    await expect(selection.getByText('1 ausgewählt')).toBeVisible();
    const deleteSelection = selection.getByRole('button', {
      name: 'Auswahl löschen',
    });
    await expect(deleteSelection).toBeEnabled();
    expect(
      (await deleteSelection.boundingBox())!.height,
    ).toBeGreaterThanOrEqual(44);
    await page.getByRole('button', { name: 'Auswahl beenden' }).click();
    await trigger.click();
    // #340: the title opens „Stream bearbeiten“; tap a neutral spot.
    // #420: no logo when signed in; the page corner is the neutral spot.
    await page.mouse.click(2, 2);
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await page.getByRole('textbox', { name: 'Neuer Eintrag' }).fill('Entwurf');
    await trigger.click();
    await expect(
      row.getByRole('button', { name: 'Bearbeiten' }),
    ).toBeDisabled();
    await expect(row.getByRole('button', { name: 'Löschen' })).toBeDisabled();
    await expect(
      row.getByRole('button', { name: 'Details anzeigen' }),
    ).toBeEnabled();
  });
}
