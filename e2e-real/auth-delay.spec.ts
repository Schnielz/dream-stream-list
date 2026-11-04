import { expect, test } from '@playwright/test';
import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { access, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const dir = process.env['DREAM_STREAM_E2E_DIR']!;
const marker = (name: string) => join(dir, `auth-delay-${name}`);
async function exists(name: string): Promise<boolean> {
  try {
    await access(marker(name));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}
function sessions(): number {
  const db = new Database(join(dir, 'test.sqlite'), { readonly: true });
  try {
    return (
      db.prepare('SELECT count(*) AS n FROM sessions').get() as { n: number }
    ).n;
  } finally {
    db.close();
  }
}

test('two tabs retain the auth lock across separately delayed execution and response headers', async ({
  page,
  context,
}) => {
  for (const name of [
    'enable',
    'execution-waiting',
    'execution-release',
    'headers-waiting',
    'headers-release',
  ]) {
    await rm(marker(name), { force: true });
  }
  await page.goto('/');
  await page
    .getByLabel('Benutzername')
    .fill(`delay${randomUUID().slice(0, 8)}`);
  await page.getByLabel('Passwort').fill('test password');
  await page.getByRole('button', { name: 'Registrieren' }).click();
  await expect(page.getByRole('status')).toContainText(
    'Registrierung erfolgreich',
  );
  const other = await context.newPage();
  await other.goto('/');
  await writeFile(marker('enable'), '');
  const before = sessions();
  await page.getByLabel('Passwort').fill('test password');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect.poll(() => exists('execution-waiting')).toBe(true);
  expect(sessions()).toBe(before);
  await other.evaluate(() => {
    void navigator.locks.request('dream-stream-auth-cookie', () => {
      document.body.dataset['lockAcquired'] = 'yes';
    });
  });
  await expect
    .poll(async () =>
      other.evaluate(async () => {
        const state = await navigator.locks.query();
        return {
          held: state.held?.filter(
            (lock) => lock.name === 'dream-stream-auth-cookie',
          ).length,
          pending: state.pending?.filter(
            (lock) => lock.name === 'dream-stream-auth-cookie',
          ).length,
        };
      }),
    )
    .toEqual({ held: 1, pending: 1 });
  await writeFile(marker('execution-release'), '');
  await expect.poll(() => exists('headers-waiting')).toBe(true);
  expect(sessions()).toBe(before + 1);
  expect(
    (await context.cookies()).some(
      (cookie) => cookie.name === 'dream_stream_session',
    ),
  ).toBe(false);
  expect(
    await other.evaluate(() => document.body.dataset['lockAcquired']),
  ).toBeUndefined();
  await writeFile(marker('headers-release'), '');
  await expect(
    page.getByRole('button', { name: 'Konto öffnen' }),
  ).toBeVisible();
  await expect
    .poll(async () =>
      other.evaluate(() => document.body.dataset['lockAcquired']),
    )
    .toBe('yes');
  expect(
    (await context.cookies()).some(
      (cookie) => cookie.name === 'dream_stream_session',
    ),
  ).toBe(true);
  expect(
    await other.evaluate(async () => (await fetch('/v1/streams')).status),
  ).toBe(200);
});
