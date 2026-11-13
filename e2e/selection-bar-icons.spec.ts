import { expect, test, type Page } from '@playwright/test';
import { tokenColor } from './theme.js';

/** Mock API with three items (#187). */
async function setup(page: Page, width: number) {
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
        order: ['a', 'b', 'c'],
        entries: ['a', 'b', 'c'].map((entryId) => ({
          entryId,
          streamId: 's',
          type: 'item',
          createdAt: '2026-01-01',
          content: { text: `Eintrag ${entryId}`, checked: false },
        })),
      },
    }),
  );
}

for (const width of [320, 390, 1200]) {
  test(`selection bar shows icon and text for each action at ${width}px`, async ({
    page,
  }) => {
    await setup(page, width);
    await page.goto('/');
    const row = page.locator('li[data-entry-id="a"]');
    await row.locator('.menu-trigger').click();
    await row.getByRole('button', { name: 'Auswählen', exact: true }).click();
    await page.getByRole('button', { name: 'Eintrag b auswählen' }).click();
    const bar = page.locator('.selection-bar');
    await expect(bar.getByText('2 ausgewählt')).toBeVisible();

    const exit = bar.getByRole('button', {
      name: 'Auswahl beenden',
      exact: true,
    });
    const remove = bar.getByRole('button', {
      name: 'Auswahl löschen',
      exact: true,
    });
    // #195: „Bearbeiten“ and „Details“ sit between count and delete.
    const edit = bar.getByRole('button', {
      name: 'Auswahl bearbeiten',
      exact: true,
    });
    const details = bar.getByRole('button', {
      name: 'Details zur Auswahl anzeigen',
      exact: true,
    });
    await expect(exit).toHaveText('Beenden');
    await expect(edit).toHaveText('Bearbeiten');
    await expect(details).toHaveText('Details');
    await expect(remove).toHaveText('Löschen');
    for (const action of [exit, edit, details, remove]) {
      // An icon for sighted users, hidden from screen readers.
      const icon = action.locator('svg');
      await expect(icon).toBeVisible();
      await expect(icon).toHaveAttribute('aria-hidden', 'true');
      const box = (await action.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
      const iconBox = (await icon.boundingBox())!;
      if (width <= 420) {
        // Phones (#195): icon centred above the label, five items fit.
        expect(
          Math.abs(iconBox.x + iconBox.width / 2 - (box.x + box.width / 2)),
        ).toBeLessThan(2);
        const labelTop = await action.evaluate((button) => {
          const range = document.createRange();
          range.selectNodeContents(button.lastChild!);
          return range.getBoundingClientRect().top;
        });
        expect(iconBox.y + iconBox.height).toBeLessThanOrEqual(labelTop + 1);
      } else {
        // Icon left of the label, on the same line.
        expect(iconBox.x + iconBox.width).toBeLessThanOrEqual(
          box.x + box.width / 2,
        );
      }
    }
    await expect(remove).toHaveCSS('color', await tokenColor(page, '--danger'));

    // One line: exit, count and delete share a row inside the viewport.
    const [exitBox, countBox, editBox, detailsBox, removeBox, barBox] =
      await Promise.all([
        exit.boundingBox(),
        bar.locator('strong').boundingBox(),
        edit.boundingBox(),
        details.boundingBox(),
        remove.boundingBox(),
        bar.boundingBox(),
      ]);
    const middle = (box: { y: number; height: number }) =>
      box.y + box.height / 2;
    expect(Math.abs(middle(exitBox!) - middle(countBox!))).toBeLessThan(2);
    expect(Math.abs(middle(exitBox!) - middle(removeBox!))).toBeLessThan(2);
    expect(Math.abs(middle(exitBox!) - middle(editBox!))).toBeLessThan(2);
    expect(Math.abs(middle(exitBox!) - middle(detailsBox!))).toBeLessThan(2);
    expect(exitBox!.x).toBeLessThan(countBox!.x);
    expect(countBox!.x).toBeLessThan(editBox!.x);
    expect(editBox!.x).toBeLessThan(detailsBox!.x);
    expect(detailsBox!.x).toBeLessThan(removeBox!.x);
    expect(barBox!.height).toBeLessThanOrEqual(64);
    // The count is shown in full, not cut off.
    expect(
      await bar
        .locator('strong')
        .evaluate((count) => count.scrollWidth <= count.clientWidth),
    ).toBe(true);
    expect(removeBox!.x + removeBox!.width).toBeLessThanOrEqual(width);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);

    // Nothing selected: delete stays visible but clearly disabled.
    await page.getByRole('button', { name: 'Eintrag a auswählen' }).click();
    await page.getByRole('button', { name: 'Eintrag b auswählen' }).click();
    await expect(bar.getByText('0 ausgewählt')).toBeVisible();
    await expect(remove).toBeDisabled();
    await expect(remove.locator('svg')).toBeVisible();
    expect(
      Number(
        await remove.evaluate((element) => getComputedStyle(element).opacity),
      ),
    ).toBeLessThan(0.6);

    await exit.click();
    await expect(bar).toHaveCount(0);
  });
}
