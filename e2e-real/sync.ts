import { expect, type Page, type Request } from '@playwright/test';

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
 * #340: the manual „Aktuellen Stand laden“ button is gone. Returning to the
 * app (`focus`) makes `BackgroundSync` poll `GET /v1/streams` at once
 * (`background-sync.ts` `wake()` → `pollNow()` → `SessionState.pollStreams()`);
 * that reloads the OPEN stream's entries only when its revision moved
 * (`refreshInBackground()`). So this helper waits for the list poll and,
 * if the poll started an entries read, for that read too – it never waits
 * for a read that will not come when nothing changed. Then it waits for an
 * idle composer (the textarea is enabled before any load has finished).
 */
export async function reloadAndWaitComposerIdle(page: Page): Promise<void> {
  const list = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' &&
      new URL(response.url()).pathname === '/v1/streams',
  );
  const entries: { read: Promise<unknown> | null } = { read: null };
  const onRequest = (request: Request) => {
    if (
      request.method() === 'GET' &&
      ENTRIES_READ.test(new URL(request.url()).pathname)
    )
      entries.read ??= request.response();
  };
  page.on('request', onRequest);
  try {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await list;
    // A read triggered by this poll starts right after the list arrived.
    await page.waitForTimeout(300);
    if (entries.read) await entries.read;
  } finally {
    page.off('request', onRequest);
  }
  await composerIdle(page);
}
