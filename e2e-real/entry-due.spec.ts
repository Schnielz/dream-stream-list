import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';
import { expandEditRow } from './helpers/edit-dialog.js';
import { openOnlyStream } from './open.js';

/**
 * #125 (ADR-32, E1 = B, E2/E3 = A) against the real API and a real SQLite
 * file: set a due date by typing or via the native picker input, add and
 * change a time, remove it both ways; the badge survives a reload and is
 * shown per device zone. The browser clock starts at a fixed instant and
 * then runs on, so "Heute"/"Morgen" are deterministic.
 */

// Monday 16.11.2026, 10:00 in Berlin / 04:00 in New York.
const START = new Date('2026-11-16T09:00:00Z');
const PASSWORD = 'test password';

async function context(
  browser: Browser,
  timezoneId: string,
  width = 390,
): Promise<{ context: BrowserContext; page: Page }> {
  const baseURL = test.info().project.use.baseURL;
  if (!baseURL) throw new Error('baseURL missing');
  const ctx = await browser.newContext({
    baseURL,
    ignoreHTTPSErrors: true,
    serviceWorkers: 'block',
    timezoneId,
    locale: 'de-DE',
    viewport: { width, height: 844 },
  });
  const page = await ctx.newPage();
  await page.clock.install({ time: START });
  return { context: ctx, page };
}

async function register(page: Page, username: string) {
  await page.goto('/');
  await page.getByLabel('Benutzername').fill(username);
  await page.getByLabel('Passwort').fill(PASSWORD);
  await page.getByRole('button', { name: 'Registrieren' }).click();
  await expect(page.getByRole('status')).toContainText(
    'Registrierung erfolgreich',
  );
  await login(page, username, false);
}
async function login(page: Page, username: string, open = true) {
  if (open) {
    await page.goto('/');
    await page.getByLabel('Benutzername').fill(username);
  }
  await page.getByLabel('Passwort').fill(PASSWORD);
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await openOnlyStream(page);
  await expect(page.getByRole('region', { name: 'Composer' })).toBeVisible();
}

async function add(page: Page, text: string) {
  const composer = page.getByRole('region', { name: 'Composer' });
  const input = composer.locator('textarea');
  // The shell is visible before its entry read settles. Busy input is
  // deliberately refused without disabling the phone keyboard.
  await expect(input).not.toHaveAttribute('aria-busy', 'true');
  await input.fill(text);
  await expect(input).toHaveValue(text);
  await composer.locator('.composer-add').click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
}
const row = (page: Page, text: string): Locator =>
  page
    .getByRole('list', { name: 'Bestätigte Einträge' })
    .getByRole('listitem')
    .filter({ hasText: text });
async function edit(page: Page, text: string) {
  await row(page, text)
    .getByRole('button', { name: /^Menü für/ })
    .click();
  await page
    .getByRole('group', { name: 'Eintragsaktionen' })
    .getByRole('button', { name: 'Bearbeiten', exact: true })
    .click();
  await expandEditRow(page, 'Termin');
  await expect(page.getByLabel('Fällig am')).toBeVisible();
}
async function save(page: Page) {
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByLabel('Fällig am')).toHaveCount(0);
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
}
/** The picker path: what the native dialog does to its hidden input. */
async function pick(page: Page, kind: 'date' | 'time', value: string) {
  await page.getByTestId(`due-picker-${kind}`).evaluate((input, next) => {
    (input as HTMLInputElement).value = next;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
const badge = (page: Page, text: string) =>
  row(page, text).getByTestId('due-badge');

test('sets, changes and removes a due date by typing and via the picker; it survives a reload', async ({
  browser,
}) => {
  const { context: ctx, page } = await context(browser, 'Europe/Berlin');
  try {
    await register(page, 'EntryDueReal');
    await add(page, 'Arzttermin');
    await add(page, 'Brot');

    // Typed, year-less: next occurrence, shown resolved before saving.
    await edit(page, 'Arzttermin');
    await page.getByLabel('Fällig am').fill('17.11.');
    await expect(page.getByTestId('due-resolved')).toHaveText(
      'Dienstag, 17.11.2026',
    );
    await save(page);
    await expect(badge(page, 'Arzttermin')).toContainText('Morgen');
    await expect(badge(page, 'Arzttermin').locator('.sr-only')).toHaveText(
      'Fällig morgen',
    );
    await expect(badge(page, 'Brot')).toHaveCount(0);

    // Add a time; the edit field is prefilled with the year.
    await edit(page, 'Arzttermin');
    await expect(page.getByLabel('Fällig am')).toHaveValue('17.11.2026');
    await page.getByLabel('Uhrzeit (optional)').fill('1430');
    await expect(page.getByTestId('due-resolved')).toHaveText(
      'Dienstag, 17.11.2026, 14:30 Uhr',
    );
    await save(page);
    await expect(badge(page, 'Arzttermin')).toContainText('Morgen 14:30');

    await page.reload();
    await openOnlyStream(page);
    await expect(badge(page, 'Arzttermin')).toContainText('Morgen 14:30');
    await expect(badge(page, 'Brot')).toHaveCount(0);

    // Change through the picker path (hidden native input + change).
    await edit(page, 'Arzttermin');
    await pick(page, 'date', '2026-11-20');
    await expect(page.getByLabel('Fällig am')).toHaveValue('20.11.2026');
    await expect(page.getByLabel('Fällig am')).toBeFocused();
    await save(page);
    await expect(badge(page, 'Arzttermin')).toContainText('Fr 20.11. 14:30');

    // Remove via the picker („Löschen“ = empty value).
    await edit(page, 'Arzttermin');
    await pick(page, 'date', '');
    await expect(page.getByLabel('Fällig am')).toHaveValue('');
    await expect(page.getByLabel('Uhrzeit (optional)')).toHaveValue('');
    await save(page);
    await expect(badge(page, 'Arzttermin')).toHaveCount(0);

    // Set again by typing digits only, remove with the × (#271).
    await edit(page, 'Arzttermin');
    await page.getByLabel('Fällig am').fill('15112026');
    await save(page);
    await expect(badge(page, 'Arzttermin')).toContainText('So 15.11.');
    await expect(badge(page, 'Arzttermin')).toHaveClass(/overdue/);
    await expect(badge(page, 'Arzttermin').locator('.sr-only')).toHaveText(
      'Überfällig, fällig Sonntag, 15. November',
    );
    await edit(page, 'Arzttermin');
    await page.getByRole('button', { name: 'Fälligkeit entfernen' }).click();
    await save(page);
    await expect(badge(page, 'Arzttermin')).toHaveCount(0);
    await page.reload();
    await openOnlyStream(page);
    await expect(row(page, 'Arzttermin')).toBeVisible();
    await expect(
      page
        .getByRole('list', { name: 'Bestätigte Einträge' })
        .getByTestId('due-badge'),
    ).toHaveCount(0);

    // DST gap in Berlin: the resolved local time is shown before saving.
    await edit(page, 'Arzttermin');
    await page.getByLabel('Fällig am').fill('28.03.2027');
    await page.getByLabel('Uhrzeit (optional)').fill('0230');
    await expect(page.getByTestId('due-resolved')).toHaveText(
      'Sonntag, 28.03.2027, 03:30 Uhr (Zeitumstellung)',
    );
    await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    await expect(page.getByLabel('Fällig am')).toHaveCount(0);

    // Invalid input is refused with a message; nothing is saved.
    await edit(page, 'Arzttermin');
    await page.getByLabel('Fällig am').fill('31.02.2026');
    await page.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.locator('#due-error')).toContainText(
      'Dieses Datum gibt es nicht.',
    );
    await expect(page.getByLabel('Fällig am')).toBeVisible();
  } finally {
    await ctx.close();
  }
});

for (const width of [320, 390, 1200]) {
  test(`places the badge right-aligned before the price without overlap at ${width} px`, async ({
    browser,
  }) => {
    const { context: ctx, page } = await context(
      browser,
      'Europe/Berlin',
      width,
    );
    try {
      await register(page, `EntryDueLayout${width}`);
      await add(page, 'Milch 1,99 €');
      await add(
        page,
        'Ein sehr langer Eintrag, der auf schmalen Bildschirmen mehrere Zeilen braucht',
      );
      for (const text of ['Milch', 'Ein sehr langer']) {
        await edit(page, text);
        await page.getByLabel('Fällig am').fill('24.11.2026');
        await page.getByLabel('Uhrzeit (optional)').fill('9:30');
        await save(page);
      }
      const milk = row(page, 'Milch');
      const due = await badge(page, 'Milch').boundingBox();
      const chip = await milk.getByTestId('price-chip').boundingBox();
      const content = await milk.locator('.entry-content').boundingBox();
      expect(due && chip && content).toBeTruthy();
      // Date before price, both inside the text column, right-aligned.
      expect(due!.x + due!.width).toBeLessThanOrEqual(chip!.x + 0.5);
      expect(chip!.x + chip!.width).toBeLessThanOrEqual(
        content!.x + content!.width + 0.5,
      );
      expect(due!.x).toBeGreaterThanOrEqual(content!.x - 0.5);
      await expect(badge(page, 'Milch')).toContainText('Di 24.11. 09:30');
      // No overlap between the badge and the last line of a long text.
      const long = row(page, 'Ein sehr langer');
      const longBadge = await badge(page, 'Ein sehr langer').boundingBox();
      const words = await long
        .locator('.entry-text span')
        .evaluateAll((spans) =>
          spans.flatMap((span) =>
            [...span.getClientRects()].map((rect) => ({
              left: rect.left,
              right: rect.right,
              top: rect.top,
              bottom: rect.bottom,
            })),
          ),
        );
      for (const rect of words) {
        const overlaps =
          rect.left < longBadge!.x + longBadge!.width &&
          rect.right > longBadge!.x &&
          rect.top < longBadge!.y + longBadge!.height &&
          rect.bottom > longBadge!.y;
        expect(overlaps).toBe(false);
      }
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
    } finally {
      await ctx.close();
    }
  });
}

test('waits for a delayed initial entry read before composing', async ({
  browser,
}) => {
  const { context: ctx, page } = await context(browser, 'Europe/Berlin');
  const busyInputs: string[] = [];
  await page.exposeFunction('recordBusyComposerInput', (text: string) => {
    busyInputs.push(text);
  });
  await page.addInitScript(() => {
    document.addEventListener(
      'input',
      (event) => {
        const field = event.target;
        if (
          field instanceof HTMLTextAreaElement &&
          field.closest('[aria-label="Composer"]') &&
          field.getAttribute('aria-busy') === 'true'
        )
          void (
            window as unknown as {
              recordBusyComposerInput: (text: string) => Promise<void>;
            }
          ).recordBusyComposerInput(field.value);
      },
      true,
    );
  });
  // Fault injection, not a readiness sleep: retain the real server response
  // long enough to expose a fill that relies only on the visible shell.
  await page.route('**/scoped-entries?include=creators', async (route) => {
    const response = await route.fetch();
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await route.fulfill({ response });
  });
  try {
    await register(page, 'EntryDueDelayedRead');
    await add(page, 'Kein verlorener Entwurf');
    expect(busyInputs).toEqual([]);
    await expect(row(page, 'Kein verlorener Entwurf')).toBeVisible();
    await page.reload();
    await openOnlyStream(page);
    await expect(row(page, 'Kein verlorener Entwurf')).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test('shows a timed due in each device zone and names the original zone', async ({
  browser,
}) => {
  const berlin = await context(browser, 'Europe/Berlin');
  const newYork = await context(browser, 'America/New_York');
  try {
    await register(berlin.page, 'EntryDueZones');
    await add(berlin.page, 'Videoanruf');
    await edit(berlin.page, 'Videoanruf');
    await berlin.page.getByLabel('Fällig am').fill('17.11.2026');
    await berlin.page.getByLabel('Uhrzeit (optional)').fill('14:30');
    await save(berlin.page);
    await expect(badge(berlin.page, 'Videoanruf')).toContainText(
      'Morgen 14:30',
    );

    await login(newYork.page, 'EntryDueZones');
    // 13:30 UTC is 08:30 in New York, still "tomorrow" there at 04:00.
    await expect(badge(newYork.page, 'Videoanruf')).toContainText(
      'Morgen 08:30',
    );
    await expect(
      badge(newYork.page, 'Videoanruf').locator('.sr-only'),
    ).toHaveText('Fällig morgen, 08:30 Uhr, 14:30 Uhr Berlin-Zeit');
    // Editing in New York prefills the local time and names the original
    // zone; leaving day and time unchanged (even retyped as themselves)
    // keeps the stored zone, so Berlin still sees 14:30 without a note.
    await edit(newYork.page, 'Videoanruf');
    await expect(newYork.page.getByLabel('Uhrzeit (optional)')).toHaveValue(
      '08:30',
    );
    await expect(newYork.page.getByTestId('due-resolved')).toContainText(
      '08:30 Uhr, 14:30 Uhr Berlin-Zeit',
    );
    await newYork.page.getByLabel('Uhrzeit (optional)').fill('08:3');
    await newYork.page.getByLabel('Uhrzeit (optional)').fill('08:30');
    await newYork.page.getByLabel('Text bearbeiten').fill('Videoanruf Team');
    await save(newYork.page);
    await berlin.page.reload();
    await openOnlyStream(berlin.page);
    await expect(badge(berlin.page, 'Videoanruf Team')).toContainText(
      'Morgen 14:30',
    );
    await expect(
      badge(berlin.page, 'Videoanruf Team').locator('.sr-only'),
    ).toHaveText('Fällig morgen, 14:30 Uhr');
  } finally {
    await berlin.context.close();
    await newYork.context.close();
  }
});

test('detects a time without a date typed in the composer, „15 Uhr“ and „3:15 Uhr“ (#292)', async ({
  browser,
}) => {
  // Now Monday 10:00 in Berlin: 15:00 is today, 03:15 already past.
  const { context: ctx, page } = await context(browser, 'Europe/Berlin');
  try {
    await register(page, 'EntryDueTimeReal');
    await add(page, 'Termin 15 Uhr');
    await expect(row(page, 'Termin').locator('.entry-text')).toHaveText(
      'Termin',
    );
    await expect(badge(page, 'Termin').locator('.sr-only')).toHaveText(
      'Fällig heute, 15:00 Uhr',
    );
    await add(page, 'Anruf 3:15 Uhr');
    await expect(row(page, 'Anruf').locator('.entry-text')).toHaveText('Anruf');
    await expect(badge(page, 'Anruf').locator('.sr-only')).toHaveText(
      'Fällig morgen, 03:15 Uhr',
    );
    // Stored by the real API and SQLite.
    await page.reload();
    await openOnlyStream(page);
    await expect(badge(page, 'Termin').locator('.sr-only')).toHaveText(
      'Fällig heute, 15:00 Uhr',
    );
    await expect(badge(page, 'Anruf').locator('.sr-only')).toHaveText(
      'Fällig morgen, 03:15 Uhr',
    );
  } finally {
    await ctx.close();
  }
});

test('detects the due typed in the composer and lifts it out of the text (#247)', async ({
  browser,
}) => {
  const { context: ctx, page } = await context(browser, 'Europe/Berlin');
  try {
    await register(page, 'EntryDueDetectReal');
    await add(page, 'Zahnarzt morgen 14 Uhr');
    const entry = row(page, 'Zahnarzt');
    await expect(entry.locator('.entry-text')).toHaveText('Zahnarzt');
    await expect(
      badge(page, 'Zahnarzt').locator('span[aria-hidden]'),
    ).toHaveText('Morgen 14:00');
    await expect(badge(page, 'Zahnarzt').locator('.sr-only')).toHaveText(
      'Fällig morgen, 14:00 Uhr',
    );
    // Stored by the real API and SQLite: the badge survives a reload.
    await page.reload();
    await openOnlyStream(page);
    await expect(row(page, 'Zahnarzt').locator('.entry-text')).toHaveText(
      'Zahnarzt',
    );
    await expect(
      badge(page, 'Zahnarzt').locator('span[aria-hidden]'),
    ).toHaveText('Morgen 14:00');
    // Only the chip shows the date: the space reservation is never painted.
    const visibility = await row(page, 'Zahnarzt')
      .locator('.entry-text')
      .evaluate((element) => getComputedStyle(element, '::after').visibility);
    expect(visibility).toBe('hidden');

    // #250: the editor never detects. Writing the words back keeps them as
    // text, with the chip unchanged; also after a reload.
    await edit(page, 'Zahnarzt');
    await page
      .getByLabel('Text bearbeiten')
      .fill('Zahnarzt morgen 14 Uhr 20 €');
    await save(page);
    await page.reload();
    await openOnlyStream(page);
    await expect(row(page, 'Zahnarzt').locator('.entry-text')).toHaveText(
      'Zahnarzt morgen 14 Uhr 20 €',
    );
    await expect(
      badge(page, 'Zahnarzt').locator('span[aria-hidden]'),
    ).toHaveText('Morgen 14:00');
    await expect(row(page, 'Zahnarzt').getByTestId('price-chip')).toHaveCount(
      0,
    );
  } finally {
    await ctx.close();
  }
});
