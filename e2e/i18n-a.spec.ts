import { expect, test, type Page } from '@playwright/test';

/**
 * #352 (ADR-39 §1/§5, leaf A/shell): English for the shell outside
 * settings (already covered by `e2e/i18n.spec.ts`) — the login page with no
 * session, and the signed-in account menu. Own mocks per the area brief;
 * unmocked `/v1/*` routes answer 404 from the static server (harmless
 * here, see `e2e/i18n.spec.ts`).
 */

interface MockOptions {
  /** `null`: no session (login page). */
  readonly account?: 'default' | null;
}

async function mock(page: Page, options: MockOptions = {}): Promise<void> {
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
  await page.route('**/v1/preferences', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { language: 'en' } })
      : route.fulfill({ json: { language: 'en' } }),
  );
}

test.describe('(a) login page, en-US browser, no session', () => {
  test.use({ locale: 'en-US' });

  test('shows English heading, labels and buttons', async ({ page }) => {
    await mock(page, { account: null });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByLabel('Username')).toBeVisible();
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Sign in', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Sign up', exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Benutzername')).toHaveCount(0);
    await expect(page.getByText('Passwort', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Anmelden' })).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Registrieren' }),
    ).toHaveCount(0);
  });
});

test.describe('(b) signed-in account menu, en-US browser', () => {
  test.use({ locale: 'en-US' });

  test('opens with English Settings, Agent tokens and Sign out', async ({
    page,
  }) => {
    await mock(page);
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.getByRole('button', { name: 'Open account menu' }).click();
    const panel = page.locator('#account-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByText('Account', { exact: true })).toBeVisible();
    await expect(
      panel.getByRole('button', { name: 'Settings', exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByRole('button', { name: 'Agent tokens', exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByRole('button', { name: "What's new?", exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByRole('button', { name: 'Sign out', exact: true }),
    ).toBeVisible();
    await expect(panel.getByText('Konto', { exact: true })).toHaveCount(0);
    await expect(
      panel.getByRole('button', { name: 'Einstellungen' }),
    ).toHaveCount(0);
    await expect(
      panel.getByRole('button', { name: 'Agenten-Tokens' }),
    ).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Abmelden' })).toHaveCount(
      0,
    );
  });
});
