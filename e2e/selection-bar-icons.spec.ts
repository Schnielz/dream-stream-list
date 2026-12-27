import { expect, test, type Page } from '@playwright/test';
import { tokenColor } from './theme.js';
import { openOnlyStream } from './helpers/open-only-stream.js';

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
    await openOnlyStream(page);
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

    // One line: count, edit, details, delete, exit (#199) in a row.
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
    // #273: with „Verschieben“ phones (≤ 600 px) show the count in its own
    // row above the actions; wider screens keep everything in one line.
    if (width <= 600)
      expect(countBox!.y + countBox!.height).toBeLessThanOrEqual(exitBox!.y);
    else {
      expect(Math.abs(middle(exitBox!) - middle(countBox!))).toBeLessThan(2);
      expect(countBox!.x).toBeLessThan(editBox!.x);
    }
    expect(Math.abs(middle(exitBox!) - middle(removeBox!))).toBeLessThan(2);
    expect(Math.abs(middle(exitBox!) - middle(editBox!))).toBeLessThan(2);
    expect(Math.abs(middle(exitBox!) - middle(detailsBox!))).toBeLessThan(2);
    expect(editBox!.x).toBeLessThan(detailsBox!.x);
    expect(detailsBox!.x).toBeLessThan(removeBox!.x);
    expect(removeBox!.x).toBeLessThan(exitBox!.x);
    expect(barBox!.height).toBeLessThanOrEqual(width <= 600 ? 84 : 64);
    // The count is shown in full, not cut off.
    expect(
      await bar
        .locator('strong')
        .evaluate((count) => count.scrollWidth <= count.clientWidth),
    ).toBe(true);
    expect(exitBox!.x + exitBox!.width).toBeLessThanOrEqual(width);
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

// #211: 2 px more room between the actions than before at every breakpoint
// (before: 7 / 4 / 2 / 0 px), still one action line with 44 px targets
// (#273: five actions, on phones below the count). 560 px is
// in the 421–600 px band where the full count fits (narrower in that band it
// was already shortened with „…“ before #211).
for (const { width, gap } of [
  { width: 1200, gap: 9 },
  { width: 560, gap: 6 },
  { width: 390, gap: 4 },
  { width: 320, gap: 2 },
]) {
  test(`selection bar actions are ${gap}px apart at ${width}px`, async ({
    page,
  }) => {
    await setup(page, width);
    await page.goto('/');
    await openOnlyStream(page);
    const row = page.locator('li[data-entry-id="a"]');
    await row.locator('.menu-trigger').click();
    await row.getByRole('button', { name: 'Auswählen', exact: true }).click();
    await page.getByRole('button', { name: 'Eintrag b auswählen' }).click();
    const bar = page.locator('.selection-bar');
    await expect(bar.getByText('2 ausgewählt')).toBeVisible();
    const boxes = await Promise.all(
      (await bar.locator('.selection-action').all()).map(
        async (action) => (await action.boundingBox())!,
      ),
    );
    expect(boxes).toHaveLength(5);
    for (const [index, next] of boxes.slice(1).entries()) {
      const previous = boxes[index]!;
      expect(next.x - (previous.x + previous.width)).toBeCloseTo(gap, 1);
      expect(Math.abs(next.y - previous.y)).toBeLessThan(1);
      expect(next.height).toBeGreaterThanOrEqual(44);
      expect(next.width).toBeGreaterThanOrEqual(44);
    }
    const count = (await bar.locator('strong').boundingBox())!;
    // #273: phones (≤ 600 px) put the count above the action row.
    if (width <= 600)
      expect(count.y + count.height).toBeLessThanOrEqual(boxes[0]!.y);
    else
      expect(boxes[0]!.x - (count.x + count.width)).toBeGreaterThanOrEqual(
        gap - 0.5,
      );
    expect(
      await bar
        .locator('strong')
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
    const last = boxes.at(-1)!;
    expect(last.x + last.width).toBeLessThanOrEqual(width);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    const dir = process.env['SHOTS_DIR'];
    if (dir && width <= 390)
      await bar.screenshot({ path: `${dir}/selection-bar-gap-${width}.png` });
  });
}
