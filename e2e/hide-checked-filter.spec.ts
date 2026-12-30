import { expect, test, type Page } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

interface MockEntry {
  entryId: string;
  streamId: 's';
  type: 'item' | 'heading';
  createdAt: string;
  content: { text: string; checked?: boolean };
}

/** Mock API whose entries follow the edits the app sends (#184). */
async function setup(page: Page, width: number) {
  await page.setViewportSize({ width, height: 800 });
  const entries: MockEntry[] = [
    {
      entryId: 'head',
      streamId: 's',
      type: 'heading',
      createdAt: '2026-01-01',
      content: { text: 'Markt' },
    },
    ...[
      ['apples', 'Äpfel kaufen', false],
      ['pears', 'Birnen kaufen', false],
      ['milk', 'Milch kaufen', true],
    ].map(([entryId, text, checked]): MockEntry => ({
      entryId: entryId as string,
      streamId: 's',
      type: 'item',
      createdAt: '2026-01-01',
      content: { text: text as string, checked: checked as boolean },
    })),
  ];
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
        orderRevision: '0',
        order: entries.map((entry) => entry.entryId),
        entries,
      },
    }),
  );
  await page.route('**/v1/streams/s/mutations', async (route) => {
    const body = route.request().postDataJSON() as {
      operationId: string;
      command: {
        kind: string;
        entryId?: string;
        content?: MockEntry['content'];
      };
    };
    const target = entries.find(
      (entry) => entry.entryId === body.command.entryId,
    );
    if (body.command.kind === 'edit' && target && body.command.content)
      target.content = body.command.content;
    version++;
    await route.fulfill({
      json: {
        operationId: body.operationId,
        outcome: 'applied',
        precondition: `p${version}`,
        undo: null,
      },
    });
  });
}

/**
 * Records ids of rows that ever get `className` (no timing guesses); the
 * returned reader with `true` lists only rows whose checkbox was checked.
 */
async function recordRowClass(page: Page, className: string) {
  await page.evaluate((name) => {
    const seen = new Set<string>();
    const checked = new Set<string>();
    (window as unknown as { rowsSeen: Set<string>[] }).rowsSeen = [
      seen,
      checked,
    ];
    const note = (node: Node) => {
      if (!(node instanceof HTMLElement) || !node.classList.contains(name))
        return;
      const id = node.dataset['entryId'] ?? node.dataset['leavingId'] ?? '';
      seen.add(id);
      if (
        node.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked
      )
        checked.add(id);
    };
    new MutationObserver((records) => {
      for (const record of records) {
        note(record.target);
        record.addedNodes.forEach(note);
      }
    }).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class'],
    });
  }, className);
  return async (onlyChecked = false) =>
    (
      await page.evaluate(
        (index) => [
          ...(window as unknown as { rowsSeen: Set<string>[] }).rowsSeen[
            index
          ]!,
        ],
        onlyChecked ? 1 : 0,
      )
    ).sort();
}

const rows = (page: Page) =>
  page.locator('ul[aria-label="Bestätigte Einträge"] > li');

for (const width of [390, 1200]) {
  test(`hiding checked items keeps focus, announces and survives reload at ${width}px`, async ({
    page,
  }) => {
    await setup(page, width);
    await page.goto('/');
    await openOnlyStream(page);
    const filter = page.getByRole('checkbox', { name: 'Abgehakte anzeigen' });
    await expect(filter).toBeChecked();
    await expect(rows(page)).toHaveCount(4);
    await filter.focus();
    await page.keyboard.press('Space');
    await expect(filter).not.toBeChecked();
    await expect(rows(page)).toHaveCount(3);
    // #187: no hint next to the checkbox.
    await expect(page.locator('.view-filter')).toHaveText('Abgehakte anzeigen');

    // Check an item by keyboard: it disappears, focus moves to the next row.
    const apples = page.getByRole('checkbox', { name: 'Äpfel kaufen' });
    const left = await recordRowClass(page, 'row-leave');
    await apples.focus();
    await expect(apples).toBeFocused();
    await page.keyboard.press('Space');
    await expect(apples).toHaveCount(0);
    await expect(page.locator('[data-leaving-id]')).toHaveCount(0);
    // AC 10: the row left as a collapsing ghost that showed its checkmark.
    expect(await left()).toEqual(['apples']);
    expect(await left(true)).toEqual(['apples']);
    await expect(
      page.getByRole('checkbox', { name: 'Birnen kaufen' }),
    ).toBeFocused();
    await expect(page.getByTestId('announcement')).toHaveText(
      'Eintrag abgehakt und ausgeblendet',
    );
    await expect(page.locator('.view-filter')).toHaveText('Abgehakte anzeigen');

    await page.reload();
    await openOnlyStream(page);
    await expect(
      page.getByRole('checkbox', { name: 'Abgehakte anzeigen' }),
    ).not.toBeChecked();
    await expect(rows(page)).toHaveCount(2);
    await expect(page.locator('.view-filter')).toHaveText('Abgehakte anzeigen');

    // AC 10: rows coming back expand in.
    const revealed = await recordRowClass(page, 'row-reveal');
    await page.getByRole('checkbox', { name: 'Abgehakte anzeigen' }).check();
    await expect(rows(page)).toHaveCount(4);
    expect(await revealed()).toEqual(['apples', 'milk']);
    await expect(page.locator('li.row-reveal')).toHaveCount(0);
    await expect(
      page.getByRole('checkbox', { name: 'Abgehakte anzeigen' }),
    ).toBeChecked();
    await expect(
      page.getByRole('checkbox', { name: 'Abgehakte anzeigen' }),
    ).toBeFocused();
    await expect(page.locator('[data-testid="filter-hint"]')).toHaveCount(0);
  });

  test(`stream search finds only visible entries at ${width}px`, async ({
    page,
  }) => {
    await setup(page, width);
    await page.goto('/');
    await openOnlyStream(page);
    await page.getByRole('button', { name: 'Suche öffnen' }).click();
    await page.getByRole('searchbox').fill('kaufen');
    await expect(page.getByTestId('match-count')).toHaveText('1/3');
    await page.getByRole('checkbox', { name: 'Abgehakte anzeigen' }).uncheck();
    await expect(page.getByTestId('match-count')).toHaveText('1/2');
    await expect(rows(page).locator('mark')).toHaveCount(2);
    await expect(page.getByText('Milch kaufen')).toHaveCount(0);
  });
}

test('reduced motion hides a checked row at once without animation', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await setup(page, 390);
  await page.goto('/');
  await openOnlyStream(page);
  await page.getByRole('checkbox', { name: 'Abgehakte anzeigen' }).uncheck();
  const left = await recordRowClass(page, 'row-leave');
  // The app shows the checkmark only after the server confirmed it.
  await page.getByRole('checkbox', { name: 'Äpfel kaufen' }).click();
  await expect(rows(page)).toHaveCount(2);
  await expect(
    page.getByRole('checkbox', { name: 'Birnen kaufen' }),
  ).toBeFocused();
  await expect(page.getByTestId('announcement')).toHaveText(
    'Eintrag abgehakt und ausgeblendet',
  );
  expect(await left()).toEqual([]);
});

test('turning the filter off hides checked rows at once', async ({ page }) => {
  await setup(page, 390);
  await page.goto('/');
  await openOnlyStream(page);
  const left = await recordRowClass(page, 'row-leave');
  await page.getByRole('checkbox', { name: 'Abgehakte anzeigen' }).uncheck();
  await expect(rows(page)).toHaveCount(3);
  expect(await left()).toEqual([]);
});

test('showing checked items during the collapse leaves exactly one row, checked', async ({
  page,
}) => {
  await setup(page, 390);
  await page.goto('/');
  await openOnlyStream(page);
  await page.getByRole('checkbox', { name: 'Abgehakte anzeigen' }).uncheck();
  const left = await recordRowClass(page, 'row-leave');
  // Turn the filter checkbox on as soon as the collapse starts: no timing
  // window.
  await page.evaluate(() => {
    new MutationObserver((_records, observer) => {
      if (!document.querySelector('li.row-leave')) return;
      observer.disconnect();
      document.querySelector<HTMLInputElement>('.filter-toggle input')?.click();
    }).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class'],
    });
  });
  // The app shows the checkmark only after the server confirmed it.
  await page.getByRole('checkbox', { name: 'Äpfel kaufen' }).click();
  await expect(
    page.getByRole('checkbox', { name: 'Abgehakte anzeigen' }),
  ).toBeChecked();
  await expect(page.locator('[data-leaving-id]')).toHaveCount(0);
  expect(await left()).toEqual(['apples']);
  await expect(page.locator('li[data-entry-id="apples"]')).toHaveCount(1);
  await expect(
    page.getByRole('checkbox', { name: 'Äpfel kaufen' }),
  ).toBeChecked();
  await expect(rows(page)).toHaveCount(4);
});

test('rapid successive checks hide both rows without ghosts', async ({
  page,
}) => {
  await setup(page, 1200);
  await page.goto('/');
  await openOnlyStream(page);
  await page.getByRole('checkbox', { name: 'Abgehakte anzeigen' }).uncheck();
  const apples = page.getByRole('checkbox', { name: 'Äpfel kaufen' });
  const pears = page.getByRole('checkbox', { name: 'Birnen kaufen' });
  await apples.focus();
  await page.keyboard.press('Space');
  // Focus moves at the start of the collapse; check the next row at once.
  await expect(pears).toBeFocused();
  await expect(pears).toBeEnabled();
  await page.keyboard.press('Space');
  await expect(page.locator('[data-leaving-id]')).toHaveCount(0);
  await expect(rows(page)).toHaveCount(1);
  await expect(page.locator('.view-filter')).toHaveText('Abgehakte anzeigen');
  // The previous visible row (the heading) takes focus, never the body.
  await expect(
    page.getByRole('button', { name: 'Menü für Markt' }),
  ).toBeFocused();
});

test('the filter is an eye in the header at 320px', async ({ page }) => {
  await setup(page, 320);
  await page.goto('/');
  await openOnlyStream(page);
  const filter = page.getByRole('checkbox', { name: 'Abgehakte anzeigen' });
  await expect(filter).toBeVisible();
  const toggle = page.getByRole('button', { name: 'Suche öffnen' });
  const back = page.getByRole('button', { name: 'Zurück zur Streamliste' });
  const label = page.locator('label.filter-toggle');
  const [toggleBox, backBox, header, labelBox] = await Promise.all([
    toggle.boundingBox(),
    back.boundingBox(),
    page.locator('.titleline').boundingBox(),
    label.boundingBox(),
  ]);
  // #420: one header line with back, search and the eye; the account button
  // is one step away in the overview.
  expect(Math.abs(toggleBox!.y - backBox!.y)).toBeLessThan(2);
  expect(Math.abs(toggleBox!.y - labelBox!.y)).toBeLessThan(2);
  expect(header!.height).toBeLessThanOrEqual(56);
  await expect(page.getByRole('button', { name: 'Konto öffnen' })).toHaveCount(
    0,
  );
  expect(labelBox!.x + labelBox!.width).toBeLessThanOrEqual(320);
  expect(labelBox!.width).toBeGreaterThanOrEqual(44);
  expect(labelBox!.height).toBeGreaterThanOrEqual(44);
  // The eye is crossed out while checked entries are hidden.
  await expect(label.locator('circle')).toHaveCount(1);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await filter.uncheck();
  await expect(rows(page)).toHaveCount(3);
  await expect(page.locator('label.filter-toggle circle')).toHaveCount(0);
  // #187: the filter row holds only the checkbox, no hint or reset button.
  await expect(page.locator('.view-filter')).toHaveText('Abgehakte anzeigen');
  await expect(
    page.getByRole('button', { name: 'Anzeigen', exact: true }),
  ).toHaveCount(0);
  await page.screenshot({
    path: test.info().outputPath('hide-checked-320.png'),
  });
});

/**
 * #187: records every text that becomes visible after the call (sr-only
 * live regions and hidden elements excluded) and how long it stayed.
 * `flashes()` lists texts removed again in under a second (unreadable),
 * `seen()` all visible texts that appeared.
 */
async function recordVisibleText(page: Page) {
  await page.evaluate(() => {
    interface Shown {
      text: string;
      at: number;
      gone?: number;
    }
    const shown = new Map<Text, Shown>();
    const log: Shown[] = [];
    (window as unknown as { visibleText: Shown[] }).visibleText = log;
    const visible = (node: Text) => {
      const element = node.parentElement;
      if (!element || element.closest('.sr-only')) return false;
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height) return false;
      const style = getComputedStyle(element);
      return style.visibility !== 'hidden' && style.display !== 'none';
    };
    const textsIn = (node: Node): Text[] => {
      if (node instanceof Text) return [node];
      const found: Text[] = [];
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) found.push(walker.currentNode as Text);
      return found;
    };
    const add = (node: Text) => {
      const text = node.data.replace(/\s+/g, ' ').trim();
      if (!text || !visible(node)) return;
      const entry = { text, at: performance.now() };
      shown.set(node, entry);
      log.push(entry);
    };
    const remove = (node: Text) => {
      const entry = shown.get(node);
      if (entry) entry.gone = performance.now();
      shown.delete(node);
    };
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'characterData' && record.target instanceof Text) {
          remove(record.target);
          add(record.target);
        }
        record.removedNodes.forEach((node) => textsIn(node).forEach(remove));
        record.addedNodes.forEach((node) => textsIn(node).forEach(add));
      }
    }).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  const read = () =>
    page.evaluate(
      () =>
        (
          window as unknown as {
            visibleText: { text: string; at: number; gone?: number }[];
          }
        ).visibleText,
    );
  return {
    flashes: async () =>
      (await read())
        .filter(
          (entry) => entry.gone !== undefined && entry.gone - entry.at < 1_000,
        )
        .map((entry) => entry.text),
    seen: async () => (await read()).map((entry) => entry.text),
  };
}

for (const width of [320, 390, 1200]) {
  for (const showChecked of [true, false]) {
    test(`checking an item flashes no visible message at ${width}px with checked items ${showChecked ? 'shown' : 'hidden'}`, async ({
      page,
    }) => {
      await setup(page, width);
      // Hold the save until its pending state is on screen (no sleeps).
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route('**/v1/streams/s/mutations', async (route) => {
        await held;
        await route.fallback();
      });
      await page.goto('/');
      await openOnlyStream(page);
      const filter = page.getByRole('checkbox', { name: 'Abgehakte anzeigen' });
      if (!showChecked) await filter.uncheck();
      await expect(rows(page)).toHaveCount(showChecked ? 4 : 3);
      const text = await recordVisibleText(page);
      const apples = page.getByRole('checkbox', { name: 'Äpfel kaufen' });
      await apples.focus();
      await expect(apples).toBeFocused();
      await page.keyboard.press('Space');
      await expect(page.getByTestId('write-status')).toHaveText(
        'Speicherung ausstehend …',
      );
      release();
      await expect(page.getByTestId('write-status')).toHaveText(
        'Gespeichert – vom Server bestätigt.',
      );
      if (showChecked) {
        // Focus stays on the checked row's checkbox.
        await expect(apples).toBeChecked();
        await expect(apples).toBeFocused();
      } else {
        await expect(
          page.getByRole('checkbox', { name: 'Birnen kaufen' }),
        ).toBeFocused();
        await expect(rows(page)).toHaveCount(2);
        await expect(page.getByTestId('announcement')).toHaveText(
          'Eintrag abgehakt und ausgeblendet',
        );
      }
      await expect(page.locator('[data-leaving-id]')).toHaveCount(0);
      // Nothing appeared only to vanish before it could be read, and the
      // check never opened the editor (#271: the edit dialog).
      expect(await text.flashes()).toEqual([]);
      expect(await text.seen()).not.toContain('Eintrag bearbeiten');
      await expect(page.locator('dialog.edit-dialog')).not.toBeVisible();
    });
  }
}
