import { expect, test, type Page } from '@playwright/test';
import { openOnlyStream } from './open.js';

// #216: Web Share Target against the real API and SQLite. The share URL is
// opened like the Android share sheet does (GET /share?title&text&url).
const SHARE =
  '/share?title=Kuchenrezept&text=https%3A%2F%2Fexample.com%2Fkuchen&url=';

async function register(page: Page, username: string) {
  await page.goto('/');
  await page.getByLabel('Benutzername').fill(username);
  await page.getByLabel('Passwort').fill('test password');
  await page.getByRole('button', { name: 'Registrieren' }).click();
  await expect(page.getByRole('status')).toContainText(
    'Registrierung erfolgreich',
  );
}

async function login(page: Page, username: string) {
  await page.getByLabel('Benutzername').fill(username);
  await page.getByLabel('Passwort').fill('test password');
  await page.getByRole('button', { name: 'Anmelden' }).click();
}

test('shared link becomes one confirmed entry in the chosen stream', async ({
  page,
}) => {
  await register(page, 'ShareReal');
  await login(page, 'ShareReal');
  await openOnlyStream(page);
  await expect(
    page.getByText('Keine Einträge.', { exact: true }),
  ).toBeVisible();
  await page.goto(SHARE);
  await expect(page.getByRole('textbox', { name: 'Eintragstext' })).toHaveValue(
    'Kuchenrezept\nhttps://example.com/kuchen',
  );
  await expect.poll(() => new URL(page.url()).search).toBe('');
  await page.getByRole('button', { name: 'Speichern' }).click();
  // One target: straight into the stream.
  await expect(page.getByText('Kuchenrezept')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Geteilter Inhalt' }),
  ).toHaveCount(0);
  // Reload: no share view, no second entry.
  await page.reload();
  await openOnlyStream(page);
  await expect(page.getByText('Kuchenrezept')).toHaveCount(1);
  await expect(
    page.getByRole('heading', { name: 'Geteilter Inhalt' }),
  ).toHaveCount(0);
});

test('shared link survives the login and is created after it', async ({
  page,
}) => {
  await register(page, 'ShareLogin');
  await page.goto(SHARE);
  await expect(page.getByText('Geteilter Inhalt wartet')).toBeVisible();
  await login(page, 'ShareLogin');
  await expect(page.getByRole('textbox', { name: 'Eintragstext' })).toHaveValue(
    'Kuchenrezept\nhttps://example.com/kuchen',
  );
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Kuchenrezept')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Geteilter Inhalt' }),
  ).toHaveCount(0);
});
