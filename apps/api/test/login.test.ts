import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { buildApp } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import { createLoginService, hashSessionToken } from '../src/auth/session.js';
import { openStorage, type Storage } from '../src/storage/index.js';

const applicationOrigin = 'https://dream-stream.invalid';

const account = {
  userId: 'user-login',
  username: 'LoginUser',
  usernameNormalized: 'loginuser',
  password: ' preserved login password ',
  streamId: 'stream-login',
  createdAt: '2026-10-26T00:00:00.000Z',
};

async function createLoginFixture(): Promise<{
  readonly databasePath: string;
  readonly storage: Storage;
  readonly app: ReturnType<typeof buildApp>;
  dispose(): Promise<void>;
}> {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-dsl014-'));
  const databasePath = join(directory, 'stream.sqlite');
  const storage = openStorage({ databasePath });
  storage.createUserWithStandardStream({
    userId: account.userId,
    username: account.username,
    usernameNormalized: account.usernameNormalized,
    passwordHash: await hashPassword(account.password),
    streamId: account.streamId,
    createdAt: account.createdAt,
  });
  const clock = { now: () => new Date('2026-10-26T00:00:00.000Z') };
  const app = buildApp({
    storage,
    loginService: createLoginService(storage, { clock }),
    sessionClock: clock,
  });

  return {
    databasePath,
    storage,
    app,
    async dispose() {
      await app.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

describe('login and opaque cookie sessions', () => {
  it('returns only valid current session identity without extending or setting cookies', async () => {
    const fixture = await createLoginFixture();
    try {
      const anonymous = await fixture.app.inject({
        method: 'GET',
        url: '/v1/auth/session',
      });
      expect(anonymous.statusCode).toBe(401);
      const login = await fixture.app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        headers: { origin: applicationOrigin },
        payload: { username: account.username, password: account.password },
      });
      const cookie = asCookieList(login.headers['set-cookie'])
        .find((value) => value.startsWith('dream_stream_session='))!
        .split(';', 1)[0]!;
      const current = await fixture.app.inject({
        method: 'GET',
        url: '/v1/auth/session',
        headers: { cookie },
      });
      expect(current.statusCode).toBe(200);
      expect(current.json()).toEqual(login.json());
      expect(current.headers['cache-control']).toBe('no-store');
      expect(current.headers['set-cookie']).toBeUndefined();
      const db = new Database(fixture.databasePath);
      db.prepare('UPDATE sessions SET expires_at = ?').run(
        '2026-10-26T00:00:00.000Z',
      );
      expect(
        (
          await fixture.app.inject({
            method: 'GET',
            url: '/v1/auth/session',
            headers: { cookie },
          })
        ).statusCode,
      ).toBe(401);
      db.prepare('UPDATE sessions SET expires_at = ?').run(
        '2027-01-24T00:00:00.000Z',
      );
      db.prepare('UPDATE sessions SET revoked_at = ?').run(
        '2026-10-26T00:00:00.000Z',
      );
      expect(
        (
          await fixture.app.inject({
            method: 'GET',
            url: '/v1/auth/session',
            headers: { cookie },
          })
        ).statusCode,
      ).toBe(401);
      db.prepare('UPDATE sessions SET revoked_at = NULL').run();
      db.prepare(
        'UPDATE users SET auth_generation = auth_generation + 1',
      ).run();
      db.close();
      const stale = await fixture.app.inject({
        method: 'GET',
        url: '/v1/auth/session',
        headers: { cookie },
      });
      expect(stale.statusCode).toBe(401);
    } finally {
      await fixture.dispose();
    }
  });
  it('authenticates case-insensitively and issues no session token in JSON', async () => {
    const fixture = await createLoginFixture();
    try {
      const response = await fixture.app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        headers: { origin: applicationOrigin },
        payload: { username: 'loginuser', password: account.password },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        accountId: account.userId,
        defaultStreamId: account.streamId,
        authenticationGeneration: '1',
        sessionExpiresAt: '2027-01-24T00:00:00.000Z',
        username: account.username,
      });
      const cookies = asCookieList(response.headers['set-cookie']);
      const sessionCookie = cookies.find((value) =>
        value.startsWith('dream_stream_session='),
      );
      const csrfCookie = cookies.find((value) =>
        value.startsWith('dream_stream_csrf='),
      );
      expect(sessionCookie).toContain('HttpOnly');
      expect(sessionCookie).toContain('Secure');
      expect(sessionCookie).toContain('SameSite=Strict');
      expect(sessionCookie).toContain('Path=/');
      expect(sessionCookie).toContain('Max-Age=7776000');
      expect(csrfCookie).not.toContain('HttpOnly');
      expect(csrfCookie).toContain('Secure');
      expect(csrfCookie).toContain('SameSite=Strict');
      expect(csrfCookie).toContain('Path=/');
      expect(csrfCookie).toContain('Max-Age=7776000');
      expect(response.body).not.toContain(account.password);
      expect(fixture.storage.countRows('sessions')).toBe(1);

      const sessionPair = sessionCookie!.split(';', 1)[0];
      expect(sessionPair).toBeDefined();
      const sessionToken = sessionPair!.split('=', 2)[1];
      expect(sessionToken).toBeDefined();
      const database = new Database(fixture.databasePath, { readonly: true });
      try {
        const row = database
          .prepare('SELECT session_token_hash FROM sessions')
          .get() as { session_token_hash: string };
        expect(row.session_token_hash).not.toBe(sessionToken);
        expect(row.session_token_hash).toBe(hashSessionToken(sessionToken!));
      } finally {
        database.close();
      }
    } finally {
      await fixture.dispose();
    }
  });

  it('returns one generic unauthenticated response for unknown accounts and incorrect passwords', async () => {
    const fixture = await createLoginFixture();
    try {
      const responses = await Promise.all([
        fixture.app.inject({
          method: 'POST',
          url: '/v1/auth/login',
          headers: { origin: applicationOrigin },
          payload: { username: 'missing', password: account.password },
        }),
        fixture.app.inject({
          method: 'POST',
          url: '/v1/auth/login',
          headers: { origin: applicationOrigin },
          payload: { username: account.username, password: 'wrong password' },
        }),
      ]);

      for (const response of responses) {
        expect(response.statusCode).toBe(401);
        expect(response.json()).toEqual({
          error: {
            code: 'UNAUTHENTICATED',
            message: 'Invalid username or password.',
          },
        });
      }
      expect(fixture.storage.countRows('sessions')).toBe(0);
    } finally {
      await fixture.dispose();
    }
  });

  it('rejects an invalid login request before creating a session', async () => {
    const fixture = await createLoginFixture();
    try {
      const response = await fixture.app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        headers: { origin: applicationOrigin },
        payload: { username: 'ab', password: account.password, extra: true },
      });

      expect(response.statusCode).toBe(400);
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.json()).toEqual({
        error: { code: 'INVALID_REQUEST', message: 'Invalid request.' },
      });
      expect(fixture.storage.countRows('sessions')).toBe(0);
    } finally {
      await fixture.dispose();
    }
  });

  it('performs a password verification with a fixed dummy hash for an unknown username', async () => {
    const fixture = await createLoginFixture();
    const verifiedHashes: string[] = [];
    const loginService = createLoginService(fixture.storage, {
      passwordVerifier: {
        verify: (passwordHash) => {
          verifiedHashes.push(passwordHash);
          return Promise.resolve(false);
        },
      },
    });
    try {
      await expect(
        loginService.login({ username: 'missing', password: account.password }),
      ).rejects.toMatchObject({ name: 'InvalidCredentialsError' });

      expect(verifiedHashes).toHaveLength(1);
      expect(verifiedHashes[0]).toMatch(/^\$argon2id\$/u);
    } finally {
      await fixture.dispose();
    }
  });

  it('revokes and clears only the current opaque cookie session on logout', async () => {
    const fixture = await createLoginFixture();
    try {
      const login = await fixture.app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        headers: { origin: applicationOrigin },
        payload: { username: account.username, password: account.password },
      });
      const cookies = asCookieList(login.headers['set-cookie']);
      const sessionCookie = cookies.find((value) =>
        value.startsWith('dream_stream_session='),
      );
      const csrfCookie = cookies.find((value) =>
        value.startsWith('dream_stream_csrf='),
      );
      expect(sessionCookie).toBeDefined();
      expect(csrfCookie).toBeDefined();
      const logout = await fixture.app.inject({
        method: 'POST',
        url: '/v1/auth/logout',
        headers: {
          cookie: `${sessionCookie!.split(';', 1)[0]}; ${csrfCookie!.split(';', 1)[0]}`,
          origin: applicationOrigin,
          'x-dream-stream-csrf': csrfCookie!.split('=', 2)[1]!.split(';', 1)[0],
        },
        payload: {},
      });

      expect(logout.statusCode).toBe(200);
      expect(logout.json()).toEqual({ loggedOut: true });
      const clearedCookies = asCookieList(logout.headers['set-cookie']);
      const clearedSessionCookie = clearedCookies.find((value) =>
        value.startsWith('dream_stream_session='),
      );
      const clearedCsrfCookie = clearedCookies.find((value) =>
        value.startsWith('dream_stream_csrf='),
      );
      expect(clearedSessionCookie).toContain('Max-Age=0');
      expect(clearedSessionCookie).toContain('HttpOnly');
      expect(clearedSessionCookie).toContain('Secure');
      expect(clearedSessionCookie).toContain('SameSite=Strict');
      expect(clearedSessionCookie).toContain('Path=/');
      expect(clearedCsrfCookie).toContain('Max-Age=0');
      expect(clearedCsrfCookie).not.toContain('HttpOnly');
      const database = new Database(fixture.databasePath, { readonly: true });
      try {
        const row = database
          .prepare('SELECT revoked_at FROM sessions')
          .get() as { revoked_at: string | null };
        expect(row.revoked_at).not.toBeNull();
      } finally {
        database.close();
      }
    } finally {
      await fixture.dispose();
    }
  });
});

function asCookieList(header: string | string[] | undefined): string[] {
  if (header === undefined) {
    return [];
  }
  return Array.isArray(header) ? header : [header];
}
