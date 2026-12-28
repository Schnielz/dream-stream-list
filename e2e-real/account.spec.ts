import { expect, test, type Page } from '@playwright/test';
import Database from 'better-sqlite3';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { openOnlyStream } from './open.js';

const password = 'test password';
async function credentials(page: Page, username: string) {
  await page.getByLabel('Benutzername').fill(username);
  await page.getByLabel('Passwort').fill(password);
}
async function register(page: Page, username: string) {
  await credentials(page, username);
  await page.getByRole('button', { name: 'Registrieren' }).click();
  await expect(page.getByRole('status')).toContainText(
    'Registrierung erfolgreich',
  );
}
async function login(page: Page, username: string) {
  await credentials(page, username);
  // The UI assertion measures rendering after authentication, not transport.
  // Register the response wait before clicking so fast replies cannot be lost.
  const [response] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/v1/auth/login' &&
        response.request().method() === 'POST',
    ),
    page.getByRole('button', { name: 'Anmelden' }).click(),
  ]);
  expect(response.status()).toBe(200);
  await expect(
    page.getByRole('button', { name: 'Konto öffnen' }),
  ).toBeVisible();
  await openOnlyStream(page);
}
function seed(username: string, text: string) {
  const db = new Database(
    join(process.env['DREAM_STREAM_E2E_DIR']!, 'test.sqlite'),
  );
  try {
    const user = db
      .prepare('SELECT id, standard_stream_id FROM users WHERE username = ?')
      .get(username) as { id: string; standard_stream_id: string };
    const id = `entry-${username}`;
    db.prepare(
      'INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, is_deleted, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      id,
      user.standard_stream_id,
      'item',
      '2026-01-01',
      user.id,
      text,
      0,
      0,
      null,
    );
    db.prepare('UPDATE streams SET active_order_json = ? WHERE id = ?').run(
      JSON.stringify([id]),
      user.standard_stream_id,
    );
    return user.standard_stream_id;
  } finally {
    db.close();
  }
}

test('real registration, session, stream isolation and logout through HTTPS proxy', async ({
  page,
}) => {
  await page.goto('/');
  await register(page, 'TestAccountA');
  const streamA = seed('TestAccountA', 'Nur Konto A');
  await login(page, 'TestAccountA');
  await expect(page.getByText('Nur Konto A')).toBeVisible();
  await page.reload();
  await openOnlyStream(page);
  await expect(
    page.getByRole('button', { name: 'Konto öffnen' }),
  ).toBeVisible();
  await expect(page.getByText('Nur Konto A')).toBeVisible();
  expect(
    await page.evaluate(async () => (await fetch('/v1/streams')).status),
  ).toBe(200);
  await page.getByRole('button', { name: 'Konto öffnen' }).click();
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.getByRole('button', { name: 'Anmelden' })).toBeVisible();
  await expect(
    page.locator('section[aria-label="Konto"] [role="status"]'),
  ).toHaveText('');
  await expect(page.getByText('Nur Konto A')).toHaveCount(0);
  expect(
    await page.evaluate(async () => (await fetch('/v1/streams')).status),
  ).toBe(401);
  await register(page, 'TestAccountB');
  const streamB = seed('TestAccountB', 'Nur Konto B');
  await login(page, 'TestAccountB');
  await expect(page.getByText('Nur Konto B')).toBeVisible();
  await expect(page.getByText('Nur Konto A')).toHaveCount(0);
  expect(streamB).not.toBe(streamA);
  const result = await page.evaluate(async (id) => {
    const list = (await (await fetch('/v1/streams')).json()) as {
      streams: { streamId: string }[];
    };
    const foreign = await fetch(`/v1/streams/${id}/entries`);
    return { list, status: foreign.status };
  }, streamA);
  expect(
    result.list.streams.map((s: { streamId: string }) => s.streamId),
  ).toEqual([streamB]);
  expect(result.status).toBe(403);
  await page.getByRole('button', { name: 'Konto öffnen' }).click();
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.getByRole('button', { name: 'Anmelden' })).toBeVisible();
  await expect(
    page.locator('section[aria-label="Konto"] [role="status"]'),
  ).toHaveText('');
});

test('login waits for a delayed real auth response before checking the account UI', async ({
  page,
}) => {
  await page.goto('/');
  await register(page, 'DelayedAccountLogin');
  await page.route('**/v1/auth/login', async (route) => {
    // Inject transport latency beyond the ordinary UI assertion budget.
    // Continue to the real HTTPS proxy/API; never synthesize an auth response.
    await sleep(6_500);
    await route.continue();
  });
  try {
    await login(page, 'DelayedAccountLogin');
    expect(
      await page.evaluate(async () => (await fetch('/v1/streams')).status),
    ).toBe(200);
  } finally {
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('recovers ambiguous login without CSRF cookie after reload via real logout', async ({
  page,
}) => {
  await page.goto('/');
  await page.route('**/v1/auth/login', (route) => route.abort('failed'));
  await credentials(page, 'RecoveryUser');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(page.getByRole('status')).toContainText('nicht bestätigt');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Anmelden' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.getByRole('button', { name: 'Anmelden' })).toBeVisible();
  await expect(
    page.locator('section[aria-label="Konto"] [role="status"]'),
  ).toHaveText('');
  await expect(page.getByRole('button', { name: 'Anmelden' })).toBeVisible();
  expect(
    await page.evaluate(async () => (await fetch('/v1/streams')).status),
  ).toBe(401);
});

test('missing CSRF cookie recovery revokes the actual server session', async ({
  page,
}) => {
  await page.goto('/');
  await register(page, 'RecoverySession');
  await login(page, 'RecoverySession');
  await expect
    .poll(
      async () =>
        await page.evaluate(async () => (await fetch('/v1/streams')).status),
    )
    .toBe(200);
  const cookies = await page.context().cookies();
  const session = cookies.find(
    (cookie) => cookie.name === 'dream_stream_session',
  );
  expect(session).toBeDefined();
  await page.context().clearCookies({ name: 'dream_stream_csrf' });
  expect(
    await page.evaluate(
      async () =>
        (
          await fetch('/v1/auth/logout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          })
        ).status,
    ),
  ).toBe(403);
  await page.reload();
  // Simulate the persisted uncertainty which also survives a reload.
  await page.evaluate(() =>
    localStorage.setItem('dream-stream-session-uncertain', '1'),
  );
  await page.reload();
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.getByRole('button', { name: 'Anmelden' })).toBeVisible();
  await expect(
    page.locator('section[aria-label="Konto"] [role="status"]'),
  ).toHaveText('');
  const replay = await page.context().request.get('/v1/streams', {
    headers: { Cookie: `dream_stream_session=${session!.value}` },
  });
  expect(replay.status()).toBe(401);
  expect(
    (await page.context().cookies()).some(
      (cookie) => cookie.name === 'dream_stream_session',
    ),
  ).toBe(false);
});
