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
 * #340: the manual „Aktuellen Stand laden“ button is gone. `BackgroundSync`
 * already polls `GET /v1/streams` on `focus`/`visibilitychange`/`online`
 * (`background-sync.ts` `wake()` → `pollNow()` → `poll()` →
 * `SessionState.pollStreams()`), which refreshes the OPEN stream's entries
 * (`refreshInBackground()`) whenever its `revision`/`orderRevision` moved
 * since the last load — exactly the deterministic trigger the button used
 * to force by hand. A real concurrent write from another session changes
 * that revision, so dispatching a `focus` event reproduces the same
 * refresh; `waitForResponse` is registered before the dispatch so a
 * response that resolves faster than the assertion is still observed.
 */
export async function reloadAndWaitComposerIdle(page: Page): Promise<void> {
  const read = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' &&
      ENTRIES_READ.test(new URL(response.url()).pathname),
  );
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await read;
  await composerIdle(page);
}
