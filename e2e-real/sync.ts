import { expect, type Page } from '@playwright/test';

// #311: a GET to either the ADR-30 `scoped-entries` route or the legacy
// `entries` route is an entries read; `include=creators` and other query
// parameters stay out of the match since this tests the pathname only.
const ENTRIES_READ = /\/(?:scoped-)?entries$/u;

/**
 * #311/#134: `write-status` can still show the previous write's
 * „Gespeichert“ until Angular renders the next state, and the composer
 * textarea discards any input typed while it is busy without disabling
 * itself (the phone keyboard must stay open; only `aria-busy` reflects
 * `saving() || !composerReady()`). Wait two animation frames so Angular
 * has rendered the latest state, then confirm the textarea itself is not
 * `aria-busy` before any fill/click on it.
 */
export async function composerIdle(page: Page): Promise<void> {
  const textarea = page
    .getByRole('region', { name: 'Composer' })
    .locator('textarea');
  await textarea.waitFor();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect(textarea).not.toHaveAttribute('aria-busy', 'true');
}

/**
 * Clicks „Aktuellen Stand laden“ and waits for the entries GET it triggers
 * to resolve, then for the composer to be idle again. `waitForResponse` is
 * registered before the click so a response that resolves faster than the
 * assertion is still observed. Use this instead of clicking the button and
 * checking `toBeEnabled()` on the composer textarea: the textarea is
 * enabled immediately, before `loadEntries()` has even started.
 */
export async function reloadAndWaitComposerIdle(page: Page): Promise<void> {
  const read = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' &&
      ENTRIES_READ.test(new URL(response.url()).pathname),
  );
  await page
    .getByRole('button', { name: 'Aktuellen Stand laden', exact: true })
    .click();
  await read;
  await composerIdle(page);
}
