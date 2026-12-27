import { expect, test, type Page } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

interface MockEntry {
  entryId: string;
  streamId: 's';
  type: 'item' | 'heading';
  createdAt: string;
  content: { text: string; checked?: boolean };
}

const item = (entryId: string, text: string, checked = false): MockEntry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2026-01-01',
  content: { text, checked },
});
/** A list long enough to scroll at both widths. */
const longList = (): MockEntry[] =>
  Array.from({ length: 40 }, (_, i) => item(`e${i}`, `Eintrag ${i}`));

/** Mock API that applies reorder, delete and Undo like the server (#184). */
async function setup(page: Page, width: number, initial?: MockEntry[]) {
  await page.setViewportSize({ width, height: 800 });
  let entries: MockEntry[] = initial ?? [
    {
      entryId: 'head',
      streamId: 's',
      type: 'heading',
      createdAt: '2026-01-01',
      content: { text: 'Markt' },
    },
    item('apples', 'Äpfel kaufen'),
    item('milk', 'Milch kaufen', true),
    item('pears', 'Birnen kaufen'),
    item('bread', 'Brot kaufen'),
  ];
  let deleted: { entry: MockEntry; at: number }[] = [];
  const orders: string[][] = [];
  let version = 1;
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
        precondition: `p${version}`,
        revision: String(version),
        orderRevision: String(version),
        order: entries.map((entry) => entry.entryId),
        entries,
      },
    }),
  );
  await page.route('**/v1/streams/s/mutations', async (route) => {
    const body = route.request().postDataJSON() as {
      operationId: string;
      command: { kind: string; order?: string[]; entryIds?: string[] };
    };
    const { command } = body;
    let undo: { deleteOperationId: string; expiresAt: string } | null = null;
    if (command.kind === 'reorder' && command.order) {
      orders.push(command.order);
      entries = command.order.map((id) =>
        entries.find((entry) => entry.entryId === id)!,
      );
    } else if (command.kind === 'deleteMany' && command.entryIds) {
      const ids = command.entryIds;
      deleted = entries.flatMap((entry, at) =>
        ids.includes(entry.entryId) ? [{ entry, at }] : [],
      );
      entries = entries.filter((entry) => !ids.includes(entry.entryId));
      undo = {
        deleteOperationId: body.operationId,
        expiresAt: new Date(Date.now() + 5_000).toISOString(),
      };
    } else if (command.kind === 'undo') {
      for (const { entry, at } of deleted) entries.splice(at, 0, entry);
      deleted = [];
    }
    version++;
    await route.fulfill({
      json: {
        operationId: body.operationId,
        outcome: 'applied',
        precondition: `p${version}`,
        undo,
      },
    });
  });
  // Records every FLIP glide (AC 11): row and start offset, no sleeps.
  await page.addInitScript(() => {
    const flips: { id: string; dy: number }[] = [];
    (window as unknown as { flips: typeof flips }).flips = flips;
    const native = Object.getOwnPropertyDescriptor(
      Element.prototype,
      'animate',
    )!.value as (
      this: Element,
      ...args: Parameters<Element['animate']>
    ) => Animation;
    Element.prototype.animate = function (this: Element, frames, options) {
      const start = /translateY\((-?[\d.]+)px\)/.exec(JSON.stringify(frames));
      if (start)
        flips.push({
          id: (this as HTMLElement).dataset['entryId'] ?? '?',
          dy: Number(start[1]),
        });
      return native.call(this, frames, options);
    };
  });
  return { orders };
}

const glides = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { flips: { id: string; dy: number }[] }).flips,
  );
const flips = async (page: Page) =>
  (await glides(page)).map((glide) => glide.id).sort();
/** Glide offset per row of the last move. */
const lastGlides = async (page: Page, count: number) =>
  Object.fromEntries(
    (await glides(page)).slice(-count).map((glide) => [glide.id, glide.dy]),
  );
interface Box {
  top: number;
  bottom: number;
}
/** On-screen row boxes (viewport coordinates) once no glide is running. */
const rowBoxes = async (page: Page): Promise<Record<string, Box>> => {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((animation) => animation.playState !== 'running'),
  );
  return page
    .locator('ul[aria-label="Bestätigte Einträge"] > li')
    .evaluateAll((rows) =>
      Object.fromEntries(
        rows.map((row): [string, Box] => {
          const box = row.getBoundingClientRect();
          return [
            (row as HTMLElement).dataset['entryId'] ?? '',
            { top: box.top, bottom: box.bottom },
          ];
        }),
      ),
    );
};
/** The list frame clipped to the window: what the user can see. */
const visibleFrame = (page: Page) =>
  page.evaluate(() => {
    const frame = document
      .querySelector('.stream-scroll')!
      .getBoundingClientRect();
    return {
      top: Math.max(frame.top, 0),
      bottom: Math.min(frame.bottom, window.innerHeight),
    };
  });
const rowIds = (page: Page) =>
  page
    .locator('ul[aria-label="Bestätigte Einträge"] > li')
    .evaluateAll((rows) =>
      rows.map((row) => (row as HTMLElement).dataset['entryId']),
    );
const scrollState = (page: Page) =>
  page.evaluate(() => ({
    window: window.scrollY,
    list: document.querySelector('.stream-scroll')?.scrollTop ?? 0,
  }));

for (const width of [390, 1200]) {
  test(`a keyboard move glides past a hidden entry, keeps focus and scroll at ${width}px`, async ({
    page,
  }) => {
    const { orders } = await setup(page, width);
    await page.goto('/');
    await openOnlyStream(page);
    await page.getByRole('checkbox', { name: 'Abgehakte anzeigen' }).uncheck();
    await expect
      .poll(() => rowIds(page))
      .toEqual(['head', 'apples', 'pears', 'bread']);
    const handle = page.getByRole('button', {
      name: 'Birnen kaufen verschieben',
    });
    await handle.focus();
    await expect(handle).toBeFocused();
    const scroll = await scrollState(page);
    const before = await rowBoxes(page);
    await page.keyboard.press('ArrowUp');
    await expect
      .poll(() => rowIds(page))
      .toEqual(['head', 'pears', 'apples', 'bread']);
    // The hidden entry keeps its place in the full order.
    expect(orders).toEqual([['head', 'pears', 'apples', 'milk', 'bread']]);
    expect(await flips(page)).toEqual(['apples', 'pears']);
    // Each row starts where it was on screen: one row pitch apart (row
    // height plus the gap between the bubbles, #195).
    const moved = await lastGlides(page, 2);
    expect(moved['pears']).toBeCloseTo(
      before['pears']!.top - (await rowBoxes(page))['pears']!.top,
      0,
    );
    expect(moved['pears']).toBeCloseTo(
      before['pears']!.top - before['apples']!.top,
      0,
    );
    expect(moved['apples']).toBeCloseTo(
      -(before['bread']!.top - before['pears']!.top),
      0,
    );
    await expect(handle).toBeEnabled();
    await expect(handle).toBeFocused();
    expect(await scrollState(page)).toEqual(scroll);

    // Moving back glides the same way.
    await page.keyboard.press('ArrowDown');
    await expect
      .poll(() => rowIds(page))
      .toEqual(['head', 'apples', 'pears', 'bread']);
    expect(await flips(page)).toEqual(['apples', 'apples', 'pears', 'pears']);
    await expect(handle).toBeEnabled();
    await expect(handle).toBeFocused();
  });

  test(`a drag and drop glides the rows from the drop at ${width}px`, async ({
    page,
  }) => {
    await setup(page, width);
    await page.goto('/');
    await openOnlyStream(page);
    const handle = page.getByRole('button', {
      name: 'Äpfel kaufen verschieben',
    });
    await expect(handle).toBeEnabled();
    const before = await rowBoxes(page);
    const from = (await handle.boundingBox())!;
    const target = (await page
      .locator('li[data-entry-id="pears"]')
      .boundingBox())!;
    const x = from.x + from.width / 2;
    await page.mouse.move(x, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, from.y + from.height / 2 + 10);
    await page.mouse.move(x, target.y + target.height - 4);
    await expect(page.locator('li.drop-after')).toHaveAttribute(
      'data-entry-id',
      'pears',
    );
    await page.mouse.up();
    await expect
      .poll(() => rowIds(page))
      .toEqual(['head', 'milk', 'pears', 'apples', 'bread']);
    expect(await flips(page)).toEqual(['apples', 'milk', 'pears']);
    const after = await rowBoxes(page);
    const moved = await lastGlides(page, 3);
    // Rows that made room slide up by their on-screen distance …
    for (const id of ['milk', 'pears']) {
      expect(moved[id]).toBeGreaterThan(0);
      expect(moved[id]).toBeCloseTo(before[id]!.top - after[id]!.top, 0);
    }
    // … the dropped row comes from the drop line (bottom of „Birnen“).
    expect(moved['apples']).toBeGreaterThan(0);
    expect(moved['apples']).toBeCloseTo(
      before['pears']!.bottom - after['apples']!.top,
      0,
    );
  });

  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    test(`a move at the top edge of a scrolled list keeps scroll and focus (${reducedMotion}) at ${width}px`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion });
      const { orders } = await setup(page, width, longList());
      await page.goto('/');
      await openOnlyStream(page);
      const handle = page.getByRole('button', {
        name: 'Eintrag 20 verschieben',
      });
      await expect(handle).toBeEnabled();
      // e20 sits at the top edge of the list.
      await page
        .locator('li[data-entry-id="e20"]')
        .evaluate((row) => row.scrollIntoView({ block: 'start' }));
      await handle.focus();
      await expect(handle).toBeFocused();
      const scroll = await scrollState(page);
      const before = await rowBoxes(page);
      const frameBefore = await visibleFrame(page);
      await page.keyboard.press('ArrowUp');
      await expect.poll(() => orders.length).toBe(1);
      expect(orders[0]!.slice(18, 22)).toEqual(['e18', 'e20', 'e19', 'e21']);
      // The new order is on screen (the handle may not be disabled yet).
      await expect.poll(() => rowIds(page)).toEqual(orders[0]);
      await expect(handle).toBeEnabled();
      await expect(handle).toBeFocused();
      const after = await rowBoxes(page);
      const frame = await visibleFrame(page);
      // The moved row (and its handle) stays on screen …
      expect(after['e20']!.top).toBeGreaterThanOrEqual(frame.top - 1);
      expect(after['e20']!.bottom).toBeLessThanOrEqual(frame.bottom + 1);
      const box = (await handle.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(frame.top - 1);
      expect(box.y + box.height).toBeLessThanOrEqual(frame.bottom + 1);
      // … with at most the nearest scroll (one row up), never a jump away.
      const now = await scrollState(page);
      // One row pitch: row height plus the gap between bubbles (#195).
      const rowPitch = before['e20']!.top - before['e19']!.top;
      const shift = scroll.list - now.list + (scroll.window - now.window);
      expect(shift).toBeGreaterThanOrEqual(0);
      expect(shift).toBeLessThanOrEqual(rowPitch + 1);
      // A row below the move keeps its on-screen place relative to scroll.
      expect(after['e21']!.top).toBeCloseTo(before['e21']!.top + shift, 0);
      const recorded = await glides(page);
      if (reducedMotion === 'reduce') expect(recorded).toEqual([]);
      else {
        // Exactly the rows that moved on screen (the swapped pair and, with
        // the nearest scroll, the rest of the visible list) glide, each
        // from where it was on screen: nothing jumps.
        const seen = (box: Box, at: Box) =>
          box.bottom > at.top && box.top < at.bottom;
        const onScreenMoves = Object.keys(after).filter(
          (id) =>
            Math.abs(before[id]!.top - after[id]!.top) >= 1 &&
            (seen(before[id]!, frameBefore) || seen(after[id]!, frame)),
        );
        expect(onScreenMoves).toContain('e19');
        expect(recorded.map((glide) => glide.id).sort()).toEqual(
          onScreenMoves.sort(),
        );
        for (const { id, dy } of recorded)
          expect(dy).toBeCloseTo(before[id]!.top - after[id]!.top, 0);
        // The neighbour comes from above the moved row, the row stays put
        // relative to the screen up to the nearest scroll.
        expect(recorded.find((glide) => glide.id === 'e19')!.dy).toBeLessThan(
          0,
        );
      }
    });

    test(`a move at the top edge while following the bottom stays revealed (${reducedMotion}) at ${width}px`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion });
      const { orders } = await setup(page, width, longList());
      await page.goto('/');
      await openOnlyStream(page);
      await expect(
        page.getByRole('button', { name: 'Eintrag 39 verschieben' }),
      ).toBeEnabled();
      // Follow mode: the list sits at its bottom.
      await page
        .locator('.stream-scroll')
        .evaluate((list) => (list.scrollTop = list.scrollHeight));
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(resolve)),
      );
      const list = page.locator('.stream-scroll');
      expect(
        await list.evaluate(
          (el) => el.scrollHeight - el.scrollTop - el.clientHeight,
        ),
      ).toBeLessThan(55);
      const atBottom = await rowBoxes(page);
      const visible = await visibleFrame(page);
      // The topmost row reaching into the visible list.
      const top = Object.entries(atBottom)
        .filter(([, box]) => box.bottom > visible.top + 1)
        .sort(([, a], [, b]) => a.top - b.top)[0]![0];
      const index = Number(top.slice(1));
      const handle = page.getByRole('button', {
        name: `Eintrag ${index} verschieben`,
      });
      // Focusing may scroll the clipped row in; still near the bottom.
      await handle.focus();
      await expect(handle).toBeFocused();
      expect(
        await list.evaluate(
          (el) => el.scrollHeight - el.scrollTop - el.clientHeight,
        ),
      ).toBeLessThan(55);
      const scroll = await scrollState(page);
      const frameBefore = await visibleFrame(page);
      const before = await rowBoxes(page);
      await page.keyboard.press('ArrowUp');
      await expect.poll(() => orders.length).toBe(1);
      expect(orders[0]!.slice(index - 1, index + 1)).toEqual([
        `e${index}`,
        `e${index - 1}`,
      ]);
      // The new order is on screen (the handle may not be disabled yet).
      await expect.poll(() => rowIds(page)).toEqual(orders[0]);
      await expect(handle).toBeEnabled();
      await expect(handle).toBeFocused();
      // Settled: one more frame does not move the list any more.
      const settled = await scrollState(page);
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      expect(await scrollState(page)).toEqual(settled);
      // Revealed with the nearest scroll, upwards only.
      expect(settled.list).toBeLessThan(scroll.list);
      const after = await rowBoxes(page);
      const frame = await visibleFrame(page);
      expect(after[top]!.top).toBeGreaterThanOrEqual(frame.top - 1);
      expect(after[top]!.bottom).toBeLessThanOrEqual(frame.bottom + 1);
      const box = (await handle.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(frame.top - 1);
      expect(box.y + box.height).toBeLessThanOrEqual(frame.bottom + 1);
      await expect(handle).toBeFocused();
      const recorded = await glides(page);
      if (reducedMotion === 'reduce') expect(recorded).toEqual([]);
      else {
        // Every row glides at most once, from where it was on screen.
        const ids = recorded.map((glide) => glide.id);
        expect(new Set(ids).size).toBe(ids.length);
        // The neighbour passes the moved row; the moved row itself may
        // stay put on screen when the nearest scroll follows it exactly.
        expect(ids).toContain(`e${index - 1}`);
        for (const { id, dy } of recorded)
          expect(dy).toBeCloseTo(before[id]!.top - after[id]!.top, 0);
        const seen = (row: Box, at: Box) =>
          row.bottom > at.top && row.top < at.bottom;
        const onScreenMoves = Object.keys(after).filter(
          (id) =>
            Math.abs(before[id]!.top - after[id]!.top) >= 1 &&
            (seen(before[id]!, frameBefore) || seen(after[id]!, frame)),
        );
        expect(ids.sort()).toEqual(onScreenMoves.sort());
      }
    });
  }
}

test('a delete Undo expands the row back instead of a second glide', async ({
  page,
}) => {
  await setup(page, 1200);
  await page.goto('/');
  await openOnlyStream(page);
  const handle = page.getByRole('button', { name: 'Äpfel kaufen verschieben' });
  await handle.focus();
  await page.keyboard.press('Delete');
  await expect
    .poll(() => rowIds(page))
    .toEqual(['head', 'milk', 'pears', 'bread']);
  await page.evaluate(() => {
    const revealed: string[] = [];
    (window as unknown as { revealed: string[] }).revealed = revealed;
    new MutationObserver((records) => {
      for (const { target } of records)
        if (
          target instanceof HTMLElement &&
          target.classList.contains('row-reveal')
        )
          revealed.push(target.dataset['entryId'] ?? '');
    }).observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    });
  });
  await page.getByRole('button', { name: /Rückgängig/ }).click();
  await expect
    .poll(() => rowIds(page))
    .toEqual(['head', 'apples', 'milk', 'pears', 'bread']);
  // The restored row expands (AC 10) and pushes the rows below smoothly.
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { revealed: string[] }).revealed,
      ),
    )
    .toEqual(['apples']);
  expect(await flips(page)).toEqual([]);
});

test('reduced motion moves rows without any glide', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await setup(page, 390);
  await page.goto('/');
  await openOnlyStream(page);
  const handle = page.getByRole('button', {
    name: 'Birnen kaufen verschieben',
  });
  await handle.focus();
  await expect(handle).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect
    .poll(() => rowIds(page))
    .toEqual(['head', 'apples', 'pears', 'milk', 'bread']);
  await expect(handle).toBeEnabled();
  await expect(handle).toBeFocused();
  expect(await flips(page)).toEqual([]);
});
