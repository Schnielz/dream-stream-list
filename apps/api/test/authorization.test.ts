import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import { openStorage, type Storage } from '../src/storage/index.js';

const applicationOrigin = 'https://dream-stream.invalid';
const account = {
  userId: 'authorization-user',
  username: 'AuthorizationUser',
  usernameNormalized: 'authorizationuser',
  password: 'correct password',
  streamId: 'authorization-stream',
  createdAt: '2026-10-26T00:00:00.000Z',
};

async function createAuthorizationFixture(
  options: Omit<BuildAppOptions, 'storage'> = {},
): Promise<{
  readonly databasePath: string;
  readonly storage: Storage;
  readonly app: ReturnType<typeof buildApp>;
  dispose(): Promise<void>;
}> {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-dsl015-'));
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
  const app = buildApp({ storage, ...options });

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

describe('authorization and CSRF boundary', () => {
  it('fails application bootstrap for a non-origin security configuration', async () => {
    const fixture = await createAuthorizationFixture();
    try {
      expect(() =>
        buildApp({
          storage: fixture.storage,
          applicationOrigin: 'https://dream-stream.invalid/not-an-origin',
        }),
      ).toThrow('Application origin must be an HTTPS origin without a path.');
    } finally {
      await fixture.dispose();
    }
  });

  it('rejects a state-changing request with no Origin before creating a session', async () => {
    const fixture = await createAuthorizationFixture();
    try {
      const response = await fixture.app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { username: account.username, password: account.password },
      });

      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({
        error: {
          code: 'FORBIDDEN',
          message: 'Request origin is not permitted.',
        },
      });
      expect(fixture.storage.countRows('sessions')).toBe(0);
    } finally {
      await fixture.dispose();
    }
  });

  it('rejects a cross-origin logout before revoking the current session', async () => {
    const fixture = await createAuthorizationFixture();
    try {
      const login = await fixture.app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        headers: { origin: applicationOrigin },
        payload: { username: account.username, password: account.password },
      });
      expect(login.statusCode).toBe(200);
      const sessionCookie = String(login.headers['set-cookie']).split(
        ';',
        1,
      )[0];

      const logout = await fixture.app.inject({
        method: 'POST',
        url: '/v1/auth/logout',
        headers: {
          cookie: sessionCookie,
          origin: 'https://attacker.invalid',
          'x-dream-stream-csrf': 'attacker-value',
        },
        payload: {},
      });

      expect(logout.statusCode).toBe(403);
      expect(logout.json()).toEqual({
        error: {
          code: 'FORBIDDEN',
          message: 'Request origin is not permitted.',
        },
      });
      const database = new Database(fixture.databasePath, { readonly: true });
      try {
        const row = database
          .prepare('SELECT revoked_at FROM sessions')
          .get() as { revoked_at: string | null };
        expect(row.revoked_at).toBeNull();
      } finally {
        database.close();
      }
    } finally {
      await fixture.dispose();
    }
  });

  it('rejects a logout whose CSRF header does not match its CSRF cookie', async () => {
    const fixture = await createAuthorizationFixture();
    try {
      const login = await fixture.app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        headers: { origin: applicationOrigin },
        payload: { username: account.username, password: account.password },
      });
      expect(login.statusCode).toBe(200);
      const cookies = String(login.headers['set-cookie']).split(',');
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
          'x-dream-stream-csrf': 'mismatched-value',
        },
        payload: {},
      });

      expect(logout.statusCode).toBe(403);
      expect(logout.json()).toEqual({
        error: { code: 'FORBIDDEN', message: 'CSRF token is not valid.' },
      });
      const database = new Database(fixture.databasePath, { readonly: true });
      try {
        const row = database
          .prepare('SELECT revoked_at FROM sessions')
          .get() as { revoked_at: string | null };
        expect(row.revoked_at).toBeNull();
      } finally {
        database.close();
      }
    } finally {
      await fixture.dispose();
    }
  });

  it('limits a client and username at the configured threshold, then expires the attempt window', async () => {
    let now = new Date('2026-10-26T00:00:00.000Z');
    const fixture = await createAuthorizationFixture({
      loginAttemptLimit: 2,
      loginAttemptWindowMilliseconds: 1_000,
      loginAttemptClock: { now: () => now },
    });
    try {
      const attempt = () =>
        fixture.app.inject({
          method: 'POST',
          url: '/v1/auth/login',
          headers: { origin: applicationOrigin },
          payload: { username: account.username, password: 'wrong password' },
        });

      expect((await attempt()).statusCode).toBe(401);
      expect((await attempt()).statusCode).toBe(401);
      const limited = await fixture.app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        headers: { origin: applicationOrigin },
        payload: { username: account.username, password: account.password },
      });
      expect(limited.statusCode).toBe(429);
      expect(limited.headers['set-cookie']).toBeUndefined();
      expect(fixture.storage.countRows('sessions')).toBe(0);
      expect(limited.json()).toEqual({
        error: { code: 'RATE_LIMITED', message: 'Too many requests.' },
      });

      now = new Date('2026-10-26T00:00:01.000Z');
      expect((await attempt()).statusCode).toBe(401);
    } finally {
      await fixture.dispose();
    }
  });

  it('does not accept a spoofed forwarded address from an untrusted direct peer', async () => {
    const fixture = await createAuthorizationFixture({ loginAttemptLimit: 1 });
    try {
      const attempt = (forwardedFor: string) =>
        fixture.app.inject({
          method: 'POST',
          url: '/v1/auth/login',
          remoteAddress: '198.51.100.7',
          headers: {
            origin: applicationOrigin,
            'x-forwarded-for': forwardedFor,
          },
          payload: { username: account.username, password: 'wrong password' },
        });

      expect((await attempt('203.0.113.10')).statusCode).toBe(401);
      const limited = await attempt('203.0.113.11');
      expect(limited.statusCode).toBe(429);
      expect(limited.json()).toEqual({
        error: { code: 'RATE_LIMITED', message: 'Too many requests.' },
      });
    } finally {
      await fixture.dispose();
    }
  });

  it('uses the forwarded client address from a configured immediate proxy', async () => {
    const fixture = await createAuthorizationFixture({
      loginAttemptLimit: 1,
      trustedProxyAddresses: ['198.51.100.7'],
    });
    try {
      const attempt = (forwardedFor: string) =>
        fixture.app.inject({
          method: 'POST',
          url: '/v1/auth/login',
          remoteAddress: '198.51.100.7',
          headers: {
            origin: applicationOrigin,
            'x-forwarded-for': forwardedFor,
          },
          payload: { username: account.username, password: 'wrong password' },
        });

      expect((await attempt('203.0.113.10')).statusCode).toBe(401);
      expect((await attempt('203.0.113.11')).statusCode).toBe(401);
    } finally {
      await fixture.dispose();
    }
  });

  it('stops at an untrusted intermediate hop instead of trusting a spoofed multi-hop address', async () => {
    const fixture = await createAuthorizationFixture({
      loginAttemptLimit: 1,
      trustedProxyAddresses: ['198.51.100.7'],
    });
    try {
      const attempt = (forwardedFor: string) =>
        fixture.app.inject({
          method: 'POST',
          url: '/v1/auth/login',
          remoteAddress: '198.51.100.7',
          headers: {
            origin: applicationOrigin,
            'x-forwarded-for': forwardedFor,
          },
          payload: { username: account.username, password: 'wrong password' },
        });

      expect((await attempt('203.0.113.10, 198.51.100.8')).statusCode).toBe(
        401,
      );
      expect((await attempt('203.0.113.11, 198.51.100.8')).statusCode).toBe(
        429,
      );
    } finally {
      await fixture.dispose();
    }
  });

  it('limits unauthenticated registration attempts by client address before hashing another password', async () => {
    const fixture = await createAuthorizationFixture();
    try {
      for (let index = 0; index < 5; index += 1) {
        const response = await fixture.app.inject({
          method: 'POST',
          url: '/v1/auth/register',
          headers: { origin: applicationOrigin },
          payload: { username: `NewUser${index}`, password: account.password },
        });
        expect(response.statusCode).toBe(201);
      }

      const limited = await fixture.app.inject({
        method: 'POST',
        url: '/v1/auth/register',
        headers: { origin: applicationOrigin },
        payload: { username: 'NewUser5', password: account.password },
      });

      expect(limited.statusCode).toBe(429);
      expect(limited.json()).toEqual({
        error: { code: 'RATE_LIMITED', message: 'Too many requests.' },
      });
      expect(fixture.storage.countRows('users')).toBe(6);
    } finally {
      await fixture.dispose();
    }
  });

  it('rejects an oversized JSON request before any session is created', async () => {
    const fixture = await createAuthorizationFixture();
    try {
      const response = await fixture.app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        headers: {
          'content-type': 'application/json',
          origin: applicationOrigin,
        },
        payload: JSON.stringify({
          username: account.username,
          password: 'p'.repeat(16 * 1_024),
        }),
      });

      expect(response.statusCode).toBe(413);
      expect(response.json()).toEqual({
        error: {
          code: 'INVALID_REQUEST',
          message: 'Request body is too large.',
        },
      });
      expect(fixture.storage.countRows('sessions')).toBe(0);
    } finally {
      await fixture.dispose();
    }
  });
});
