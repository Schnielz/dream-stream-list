import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanups,
  fixture,
  origin,
  password,
  sha256,
} from './agent-fixture.js';

const DAY = 24 * 60 * 60 * 1_000;
const LOGIN = Date.parse('2026-01-01T00:00:00.000Z');
const SESSION = 'dream_stream_session';
const CSRF = 'dream_stream_csrf';
const RENEWING_ROUTES = ['/v1/auth/session', '/v1/streams'] as const;

const iso = (elapsed: number) => new Date(LOGIN + elapsed).toISOString();

afterEach(() => {
  vi.useRealTimers();
});

async function setup() {
  // Login uses the system clock, so the whole test runs on a faked date.
  vi.useFakeTimers({ toFake: ['Date'], now: LOGIN });
  const lines: string[] = [];
  const context = fixture({
    logError: (line) => lines.push(line),
  });
  const account = await context.account('sliding-user');
  const db = context.raw();
  const [token, csrf] = account.cookie
    .split('; ')
    .map((part) => part.slice(part.indexOf('=') + 1)) as [string, string];
  const row = () =>
    db
      .prepare('SELECT * FROM sessions WHERE session_token_hash = ?')
      .get(sha256(token)) as { last_seen_at: string; expires_at: string };
  const get = (url: string, cookie: string = account.cookie) =>
    context.app.inject({ method: 'GET', url, headers: { cookie } });
  return {
    ...context,
    account,
    db,
    token,
    csrf,
    lines,
    row,
    get,
    at: (elapsed: number) => {
      vi.setSystemTime(LOGIN + elapsed);
    },
  };
}

describe.each(RENEWING_ROUTES)('sliding session on GET %s', (url) => {
  it('renews row and both cookies only after 24 hours', async () => {
    const t = await setup();
    const login = await t.app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: { origin },
      payload: { username: 'sliding-user', password },
    });
    const before = t.row();

    t.at(DAY - 60_000);
    const early = await t.get(url);
    expect(early.statusCode).toBe(200);
    expect(early.headers['set-cookie']).toBeUndefined();
    expect(t.row()).toEqual(before);

    t.at(DAY);
    const due = await t.get(url);
    expect(due.statusCode).toBe(200);
    const expires = new Date(LOGIN + 91 * DAY);
    // Same attributes as login; only value and expiry differ.
    const renewed = (name: string, value: string) => ({
      ...login.cookies.find((cookie) => cookie.name === name),
      value,
      expires,
    });
    expect(due.cookies).toEqual([
      renewed(SESSION, t.token),
      renewed(CSRF, t.csrf),
    ]);
    expect(due.cookies[0]).toMatchObject({ maxAge: 90 * 24 * 60 * 60 });
    expect(t.row()).toEqual({
      ...before,
      last_seen_at: iso(DAY),
      expires_at: expires.toISOString(),
    });
    if (url === '/v1/auth/session')
      expect(due.json()).toMatchObject({
        sessionExpiresAt: expires.toISOString(),
      });

    const extended = t.row();
    t.at(DAY + 5_000);
    const again = await t.get(url);
    expect(again.statusCode).toBe(200);
    expect(again.headers['set-cookie']).toBeUndefined();
    expect(t.row()).toEqual(extended);
  });

  it.each([
    ['revoked', "UPDATE sessions SET revoked_at = '2026-01-02'", 2 * DAY],
    ['expired', undefined, 90 * DAY],
    [
      'obsolete generation',
      'UPDATE users SET auth_generation = auth_generation + 1',
      2 * DAY,
    ],
  ])('never renews a %s session', async (_name, sql, elapsed) => {
    const t = await setup();
    if (sql) t.db.prepare(sql).run();
    const before = t.row();
    t.at(elapsed);

    const response = await t.get(url);

    expect(response.statusCode).toBe(401);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(t.row()).toEqual(before);
  });

  it('sends no cookie for a logged-out token', async () => {
    const t = await setup();
    t.at(2 * DAY);
    expect((await t.account.logout()).statusCode).toBe(200);
    const before = t.row();

    const response = await t.get(url);

    expect(response.statusCode).toBe(401);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(t.row()).toEqual(before);
  });

  it('renews only the session cookie without a CSRF cookie', async () => {
    const t = await setup();
    t.at(DAY);

    const response = await t.get(url, `${SESSION}=${t.token}`);

    expect(response.statusCode).toBe(200);
    expect(response.cookies.map((cookie) => cookie.name)).toEqual([SESSION]);
  });

  it('answers normally, logs and retries when the extension cannot be written', async () => {
    const t = await setup();
    const blocker = t.raw();
    const before = t.row();
    t.at(DAY);
    blocker.exec('BEGIN IMMEDIATE');
    cleanups.push(() => {
      if (blocker.open && blocker.inTransaction) blocker.exec('ROLLBACK');
    });

    const started = performance.now();
    const response = await t.get(url);

    // No busy wait: the synchronous driver would stall every other request.
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject(
      url === '/v1/streams'
        ? { streams: [{ streamId: t.account.defaultId }] }
        : { sessionExpiresAt: iso(90 * DAY) },
    );
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(t.lines).toHaveLength(1);
    expect(t.lines[0]).toContain('SQLITE_BUSY');
    expect(t.lines[0]).not.toContain(t.token);
    expect(t.lines[0]).not.toContain(t.csrf);

    blocker.exec('ROLLBACK');
    expect(t.row()).toEqual(before);
    const retry = await t.get(url);
    expect(retry.cookies).toHaveLength(2);
    expect(t.row().expires_at).toBe(iso(91 * DAY));
    expect(t.lines).toHaveLength(1);
  });
});

describe('sliding session lifetime', () => {
  it('stays valid past 200 days when used every few weeks', async () => {
    const t = await setup();
    for (let day = 21; day <= 210; day += 21) {
      t.at(day * DAY);
      expect((await t.get('/v1/streams')).statusCode).toBe(200);
    }
    expect(t.row().expires_at).toBe(iso(300 * DAY));
  });

  it('ends an unused session after exactly 90 days without reviving it', async () => {
    const t = await setup();
    const before = t.row();
    for (const elapsed of [90 * DAY, 91 * DAY]) {
      t.at(elapsed);
      for (const url of RENEWING_ROUTES) {
        const response = await t.get(url);
        expect(response.statusCode).toBe(401);
        expect(response.headers['set-cookie']).toBeUndefined();
      }
    }
    expect(t.row()).toEqual(before);
  });

  it('accepts an unused session just before 90 days', async () => {
    const t = await setup();
    t.at(90 * DAY - 1);
    expect((await t.get('/v1/streams')).statusCode).toBe(200);
  });

  it('never renews cookies on other routes', async () => {
    const t = await setup();
    const { token: agentToken } = await t.account.createToken();
    const before = t.row();
    t.at(2 * DAY);

    const responses = [
      await t.get(`/v1/streams/${t.account.defaultId}/entries`),
      await t.get(`/v1/streams/${t.account.defaultId}/scoped-entries`),
      await t.get('/v1/account/agent-tokens'),
      await t.app.inject({
        method: 'POST',
        url: '/v1/streams',
        headers: t.account.headers,
        payload: { name: 'Another stream' },
      }),
      await t.app.inject({
        method: 'GET',
        url: '/v1/agent/streams',
        headers: { authorization: `Bearer ${agentToken}` },
      }),
    ];

    expect(responses.map((response) => response.statusCode)).toEqual([
      200, 200, 200, 201, 200,
    ]);
    for (const response of responses)
      expect(response.headers['set-cookie']).toBeUndefined();
    expect(t.row()).toEqual(before);
  });
});
