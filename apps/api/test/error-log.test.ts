import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { DEFAULT_APPLICATION_ORIGIN } from '../src/auth/security.js';
import { SESSION_COOKIE_NAME } from '../src/auth/session.js';
import { openStorage, type Storage } from '../src/storage/index.js';

const NOW = '2026-12-30T10:00:00.000Z';
const internalError = {
  error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' },
};
const origin = { origin: DEFAULT_APPLICATION_ORIGIN };

let directory: string;
let databasePath: string;
let storage: Storage;
let apps: ReturnType<typeof buildApp>[];

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'dream-stream-error-log-'));
  databasePath = join(directory, 'stream.sqlite');
  storage = openStorage({ databasePath });
  apps = [];
});

afterEach(async () => {
  for (const app of apps) await app.close();
  rmSync(directory, { recursive: true, force: true });
});

function setup(options: Partial<BuildAppOptions> = {}) {
  const lines: string[] = [];
  const app = buildApp({
    storage,
    sessionClock: { now: () => new Date(NOW) },
    logError: (line) => lines.push(line),
    ...options,
  });
  apps.push(app);
  return { app, lines };
}

function failingRoute(app: ReturnType<typeof buildApp>, error: () => unknown) {
  app.post('/test/:itemId', () => {
    throw error();
  });
}

const postFailing = {
  method: 'POST',
  url: '/test/1',
  headers: origin,
} as const;

describe('server error log', () => {
  it('writes one line with the route pattern and no request data', async () => {
    const { app, lines } = setup();
    failingRoute(app, () =>
      Object.assign(new Error('bait-message'), { code: 'SQLITE_BUSY' }),
    );

    const response = await app.inject({
      method: 'POST',
      url: '/test/bait-param?q=bait-query',
      headers: {
        ...origin,
        cookie: 'other=bait-cookie',
        'x-custom': 'bait-header',
      },
      payload: { text: 'bait-body' },
    });

    expect(response.statusCode).toBe(500);
    expect(response.body).toBe(JSON.stringify(internalError));
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('\n');
    expect(lines[0]).not.toContain('bait');
    const entry = JSON.parse(lines[0]!) as { error: { at: string[] } };
    expect(entry).toEqual({
      error: {
        time: NOW,
        method: 'POST',
        route: '/test/:itemId',
        name: 'Error',
        code: 'SQLITE_BUSY',
        at: entry.error.at,
      },
    });
    expect(entry.error.at.length).toBeGreaterThan(0);
  });

  it('names the pattern of a real route with a parameter', async () => {
    storage.readScopedStreamEntriesForSession = () => {
      throw new TypeError('bait-message');
    };
    const { app, lines } = setup();

    const response = await app.inject({
      method: 'GET',
      url: '/v1/streams/bait-param/scoped-entries',
      headers: { cookie: `${SESSION_COOKIE_NAME}=bait-token` },
    });

    expect(response.statusCode).toBe(500);
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('bait');
    expect(JSON.parse(lines[0]!)).toMatchObject({
      error: {
        method: 'GET',
        route: '/v1/streams/:streamId/scoped-entries',
        name: 'TypeError',
      },
    });
  });

  it('never names the URL of an unmatched request', async () => {
    const { app, lines } = setup();
    app.addHook('onRequest', () => Promise.reject(new Error('bait-message')));

    const response = await app.inject({ method: 'GET', url: '/bait-path' });

    expect(response.statusCode).toBe(500);
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('bait');
    expect(JSON.parse(lines[0]!)).toMatchObject({
      error: { route: '(unmatched)' },
    });
  });

  it('keeps a fake frame from a multi-line message out', async () => {
    const { app, lines } = setup();
    failingRoute(app, () => new Error('boom\n    at hunter2 (/apps/x.js:1:2)'));

    await app.inject(postFailing);

    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('hunter2');
    expect(lines[0]).not.toContain('x.js');
  });

  it('stays silent for expected client errors', async () => {
    const { app, lines } = setup({ loginAttemptLimit: 1 });
    const account = {
      username: 'log-user',
      password: 'correct horse battery staple',
    };
    const post = (url: string, payload: object, headers = origin) =>
      app.inject({ method: 'POST', url, headers, payload });

    const statuses = [
      (await post('/v1/auth/login', {})).statusCode,
      (await app.inject({ method: 'GET', url: '/v1/auth/session' })).statusCode,
      (
        await post('/v1/auth/login', account, {
          origin: 'https://evil.example',
        })
      ).statusCode,
      (await app.inject({ method: 'GET', url: '/nothing' })).statusCode,
    ];
    await post('/v1/auth/register', account);
    // The limit of one attempt is per address, so use a second address.
    statuses.push(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/auth/register',
          headers: origin,
          payload: account,
          remoteAddress: '192.0.2.2',
        })
      ).statusCode,
    );
    statuses.push((await post('/v1/auth/register', account)).statusCode);

    expect(statuses).toEqual([400, 401, 403, 404, 409, 429]);
    expect(lines).toEqual([]);
  });

  it('keeps the answer when the logger throws', async () => {
    const logError = vi.fn(() => {
      throw new Error('log sink is gone');
    });
    const { app } = setup({ logError });
    failingRoute(app, () => new Error('boom'));

    const response = await app.inject(postFailing);

    expect(logError).toHaveBeenCalledOnce();
    expect(response.statusCode).toBe(500);
    expect(response.body).toBe(JSON.stringify(internalError));
  });

  it('shows class and code of a real SQLite error without its message', async () => {
    const other = new Database(databasePath);
    other.exec('DROP TABLE sessions');
    other.close();
    const { app, lines } = setup();

    const response = await app.inject({
      method: 'GET',
      url: '/v1/auth/session',
      headers: { cookie: `${SESSION_COOKIE_NAME}=bait-token` },
    });

    expect(response.statusCode).toBe(500);
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('no such table');
    expect(JSON.parse(lines[0]!)).toMatchObject({
      error: { name: 'SqliteError', code: 'SQLITE_ERROR' },
    });
  });
});

describe('database health', () => {
  const health = { method: 'GET', url: '/health' } as const;
  const unavailable = {
    error: { code: 'INTERNAL_ERROR', message: 'Service unavailable.' },
  };

  it('stays ok without the optional services', async () => {
    const { app, lines } = setup({
      linkPreview: {
        preview: () => Promise.reject(new Error('down')),
        image: () => Promise.reject(new Error('down')),
      },
    });

    const response = await app.inject(health);

    expect(response.statusCode).toBe(200);
    expect(response.body).toBe('{"status":"ok"}');
    expect(lines).toEqual([]);
  });

  it('answers 503 without details and logs once while unreadable', async () => {
    const { app, lines } = setup();
    storage.close();

    const first = await app.inject(health);
    const second = await app.inject(health);

    for (const response of [first, second]) {
      expect(response.statusCode).toBe(503);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json<unknown>()).toEqual(unavailable);
    }
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('not open');
    expect(JSON.parse(lines[0]!)).toMatchObject({
      error: { method: 'GET', route: '/health', name: 'TypeError' },
    });
  });

  it('fails when schema metadata cannot be read', async () => {
    const { app } = setup();
    const other = new Database(databasePath);
    other.exec('DELETE FROM schema_meta');
    other.close();

    expect((await app.inject(health)).statusCode).toBe(503);
  });

  it('logs again after a recovery', async () => {
    const { app, lines } = setup();
    let readable = false;
    storage.checkReadable = () => {
      if (!readable) throw new Error('down');
    };

    await app.inject(health);
    readable = true;
    expect((await app.inject(health)).statusCode).toBe(200);
    readable = false;
    await app.inject(health);

    expect(lines).toHaveLength(2);
  });
});
