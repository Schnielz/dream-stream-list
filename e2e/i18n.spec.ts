import { expect, test, type Page } from '@playwright/test';
import { closeSettings, openSettings } from './settings.js';

/**
 * #352 (ADR-39 §1/§5): the account's language, resolved from the browser on
 * first load and switchable in „Einstellungen“. Unmocked `/v1/*` routes
 * answer 404 from the static server (verified for `e2e/stream-icons.spec.ts`
 * and `e2e/folder-management.spec.ts`); only the routes the app actually
 * needs for these scenarios (session, streams, preferences) are mocked here.
 */

interface MockOptions {
  /** `null`: no session (login page). */
  readonly account?: 'default' | null;
  /** The account's stored preference, answered by the first `GET`. */
  readonly initialLanguage?: 'de' | 'en' | null;
  /** `PUT /v1/preferences` answers `500` instead of applying the change. */
  readonly putFails?: boolean;
}

interface Mock {
  /** Every accepted/attempted `PUT /v1/preferences` body, in order. */
  readonly puts: { language: string }[];
}

async function mock(page: Page, options: MockOptions = {}): Promise<Mock> {
  const puts: { language: string }[] = [];
  // The account's current language; a successful PUT updates it, so a
  // later reload's GET reflects the change without re-specifying it.
  let language = options.initialLanguage ?? null;

  await page.route('**/v1/auth/session', (route) =>
    route.fulfill(
      options.account === null
        ? { status: 401, json: {} }
        : {
            json: {
              accountId: 'a',
              defaultStreamId: 's',
              authenticationGeneration: '1',
              sessionExpiresAt: '2030-01-01T00:00:00Z',
              username: 'nils',
            },
          },
    ),
  );
  await page.route('**/v1/streams', (route) =>
    route.fulfill({
      json: {
        streams: [
          {
            streamId: 's',
            name: 'Einkauf',
            createdAt: '2026-11-01T00:00:00Z',
            role: 'owner',
            revision: '1',
            orderRevision: '1',
          },
        ],
      },
    }),
  );
  await page.route('**/v1/preferences', (route) => {
    const method = route.request().method();
    if (method === 'GET') return route.fulfill({ json: { language } });
    if (method === 'PUT') {
      const body = route.request().postDataJSON() as { language: string };
      puts.push(body);
      if (options.putFails)
        return route.fulfill({
          status: 500,
          json: { error: { code: 'INTERNAL', message: 'fail' } },
        });
      language = body.language as 'de' | 'en';
      return route.fulfill({ json: { language } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  return { puts };
}

test.describe('(a) en-US browser, no stored preference', () => {
  test.use({ locale: 'en-US' });

  test('PUTs the resolved English language once; settings shows English text', async ({
    page,
  }) => {
    const { puts } = await mock(page, { initialLanguage: null });
    const put = page.waitForResponse(
      (response) =>
        response.url().includes('/v1/preferences') &&
        response.request().method() === 'PUT',
    );
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await put;
    expect(puts).toEqual([{ language: 'en' }]);
    const dialog = await openSettings(page);
    await expect(dialog).toContainText('Settings');
    await expect(dialog).toContainText('Language');
    // Still exactly one PUT after interacting with the (already open) dialog.
    expect(puts).toHaveLength(1);
  });
});

test.describe('(b) fr-FR browser, no stored preference', () => {
  test.use({ locale: 'fr-FR' });

  test('falls back to English (no supported match)', async ({ page }) => {
    await mock(page, { initialLanguage: null });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });
});

test.describe('(c) en-US browser, stored German preference', () => {
  test.use({ locale: 'en-US' });

  test('uses the account language and never PUTs', async ({ page }) => {
    const { puts } = await mock(page, { initialLanguage: 'de' });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await openSettings(page);
    await closeSettings(page);
    expect(puts).toEqual([]);
  });
});

test.describe('(d) switching in settings and reloading', () => {
  test.use({ locale: 'en-US' });

  test('switches immediately without reload, persists, and survives a reload', async ({
    page,
    browser,
    baseURL,
  }) => {
    const { puts } = await mock(page, { initialLanguage: null });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    const dialog = await openSettings(page);
    await expect(
      dialog.getByRole('heading', { name: 'Settings' }),
    ).toBeVisible();
    const putDeutsch = page.waitForResponse(
      (response) =>
        response.url().includes('/v1/preferences') &&
        response.request().method() === 'PUT' &&
        (response.request().postDataJSON() as { language?: string })
          ?.language === 'de',
    );
    await dialog.getByRole('radio', { name: 'Deutsch', exact: true }).check();
    // Immediate, no reload: the heading switches language in place.
    await expect(
      dialog.getByRole('heading', { name: 'Einstellungen' }),
    ).toBeVisible();
    await putDeutsch;
    expect(puts.at(-1)).toEqual({ language: 'de' });
    await closeSettings(page);
    // A fresh load elsewhere (new context: no device cache, English
    // browser) gets German from the stored account language alone. A
    // `page.reload()` here raced the dialog's `history.back()` and could
    // hang (#352 CI).
    const other = await browser.newContext({
      ...(baseURL ? { baseURL } : {}),
      locale: 'en-US',
      serviceWorkers: 'block',
    });
    try {
      const second = await other.newPage();
      const { puts: secondPuts } = await mock(second, {
        initialLanguage: puts.at(-1)?.language as 'de',
      });
      await second.goto('/');
      await expect(second.locator('html')).toHaveAttribute('lang', 'de');
      const reopened = await openSettings(second);
      await expect(
        reopened.getByRole('heading', { name: 'Einstellungen' }),
      ).toBeVisible();
      expect(secondPuts).toEqual([]);
    } finally {
      await other.close();
    }
  });
});

test.describe('(e) a failed save keeps the local switch and shows an error', () => {
  test.use({ locale: 'en-US' });

  test('switches locally, shows the catalog error text, no success text', async ({
    page,
  }) => {
    await mock(page, { initialLanguage: null, putFails: true });
    await page.goto('/');
    const dialog = await openSettings(page);
    await dialog.getByRole('radio', { name: 'Deutsch', exact: true }).check();
    // The switch itself applied despite the failed PUT.
    await expect(
      dialog.getByRole('heading', { name: 'Einstellungen' }),
    ).toBeVisible();
    const error = dialog.locator('.language-error');
    await expect(error).toBeVisible();
    await expect(error).toHaveText('Sprache konnte nicht gespeichert werden.');
    // No success wording anywhere in the dialog.
    await expect(dialog).not.toContainText('gespeichert.');
  });
});

test.describe('(f) login page, no session', () => {
  test.use({ locale: 'en-US' });

  test('still resolves the browser language for <html lang>', async ({
    page,
  }) => {
    await mock(page, { account: null, initialLanguage: null });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });
});
