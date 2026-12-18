import { randomBytes, createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { StreamIconsResponse } from '@dream-stream/contracts';
import { buildApp } from '../src/app.js';
import { DEFAULT_MIGRATIONS, openStorage } from '../src/storage/index.js';

/**
 * ADR-38 schema 12 (#282 PR 1): forward-only, additive migration of a
 * real populated schema-11 SQLite file. Existing rows are untouched and
 * the new stream-icon routes work immediately after the upgrade.
 */

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
const hash = (value: string) =>
  createHash('sha256').update(value).digest('base64url');
const origin = 'https://dream-stream.invalid';

function schemaElevenDatabase() {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-schema12-'));
  const path = join(directory, 'data.sqlite');
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const old = openStorage({
    databasePath: path,
    migrations: DEFAULT_MIGRATIONS.slice(0, 11),
  });
  expect(old.schemaVersion).toBe(11);
  old.close();
  const sessionToken = randomBytes(32).toString('base64url');
  const db = new Database(path);
  try {
    db.exec(`BEGIN;
      INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture-hash', 1, 'default', '2026-01-01T00:00:00.000Z');
      INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at, precondition, name)
        VALUES ('default', 'owner', 0, 0, '[]', '2026-01-01T00:00:00.000Z', 'old-precondition', 'Standardstream');
      INSERT INTO stream_members VALUES ('default', 'owner', 'owner', '2026-01-01T00:00:00.000Z');
      COMMIT;`);
    db.prepare(
      `INSERT INTO sessions VALUES ('session', 'owner', ?, 1, '2999-01-01T00:00:00.000Z', '2026-01-01', NULL, '2026-01-01')`,
    ).run(hash(sessionToken));
  } finally {
    db.close();
  }
  return { path, sessionToken };
}

const rows = (path: string, sql: string) => {
  const db = new Database(path, { readonly: true });
  try {
    return db.prepare(sql).all() as Record<string, unknown>[];
  } finally {
    db.close();
  }
};
const TABLES = ['users', 'streams', 'stream_members', 'sessions'];

describe('schema 12 migration (ADR-38)', () => {
  it('migrates a populated schema-11 file forward without changing any existing row, adding an empty stream_icons table', () => {
    const { path } = schemaElevenDatabase();
    const before = TABLES.map((table) =>
      rows(path, `SELECT * FROM ${table} ORDER BY rowid`),
    );
    const storage = openStorage({ databasePath: path });
    expect(storage.schemaVersion).toBe(14);
    expect(storage.countRows('stream_icons')).toBe(0);
    storage.close();
    const after = TABLES.map((table) =>
      rows(path, `SELECT * FROM ${table} ORDER BY rowid`),
    );
    for (const stream of [...after[1]!, ...before[1]!])
      delete stream['precondition'];
    for (const user of after[TABLES.indexOf('users')]!)
      delete user['language'];
    expect(after).toEqual(before);
    const db = new Database(path);
    cleanups.push(() => {
      db.close();
    });
    expect(db.prepare('SELECT schema_version FROM schema_meta').get()).toEqual({
      schema_version: DEFAULT_MIGRATIONS.length,
    });
    expect(db.pragma('foreign_key_check')).toEqual([]);
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
  });

  it('serves the stream-icon routes immediately after the upgrade', async () => {
    const { path, sessionToken } = schemaElevenDatabase();
    const app = buildApp({
      storage: openStorage({ databasePath: path }),
      applicationOrigin: origin,
    });
    cleanups.push(() => app.close());
    const csrf = randomBytes(16).toString('base64url');
    const cookie = `dream_stream_session=${sessionToken}; dream_stream_csrf=${csrf}`;
    const headers = { cookie, origin, 'x-dream-stream-csrf': csrf };
    const list = await app.inject({
      method: 'GET',
      url: '/v1/stream-icons',
      headers: { cookie },
    });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json<StreamIconsResponse>()).toEqual({ icons: [] });
    const created = await app.inject({
      method: 'PUT',
      url: '/v1/stream-icons/default',
      headers,
      payload: { emoji: '🛒', color: 'blue' },
    });
    expect(created.statusCode, created.body).toBe(200);
    expect(created.json<StreamIconsResponse['icons'][number]>()).toEqual({
      streamId: 'default',
      emoji: '🛒',
      color: 'blue',
      imageId: null,
    });
  });
});
