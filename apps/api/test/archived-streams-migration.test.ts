import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { ArchivedStreamsResponse } from '@dream-stream/contracts';
import { buildApp } from '../src/app.js';
import { DEFAULT_MIGRATIONS, openStorage } from '../src/storage/index.js';

/**
 * ADR-40 schema 15 (#284): forward-only, additive migration of a real
 * populated schema-14 SQLite file. Existing rows are untouched and the
 * archive routes work immediately after the upgrade.
 */

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
const hash = (value: string) =>
  createHash('sha256').update(value).digest('base64url');
const origin = 'https://dream-stream.invalid';

function schemaFourteenDatabase() {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-schema15-'));
  const path = join(directory, 'data.sqlite');
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const old = openStorage({
    databasePath: path,
    migrations: DEFAULT_MIGRATIONS.slice(0, 14),
  });
  expect(old.schemaVersion).toBe(14);
  old.close();
  const sessionToken = randomBytes(32).toString('base64url');
  const db = new Database(path);
  try {
    db.exec(`BEGIN;
      INSERT INTO users (id, username, username_normalized, password_hash, auth_generation, standard_stream_id, created_at, language)
        VALUES ('owner', 'Owner', 'owner', 'fixture-hash', 1, 'default', '2026-01-01T00:00:00.000Z', 'de');
      INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at, precondition, name)
        VALUES ('default', 'owner', 0, 0, '[]', '2026-01-01T00:00:00.000Z', 'old-precondition', 'Standardstream'),
               ('second', 'owner', 0, 0, '[]', '2026-01-02T00:00:00.000Z', 'second-precondition', 'Einkauf');
      INSERT INTO stream_members VALUES ('default', 'owner', 'owner', '2026-01-01T00:00:00.000Z'),
        ('second', 'owner', 'owner', '2026-01-02T00:00:00.000Z');
      INSERT INTO folders VALUES ('folder-1', 'owner', 'Haushalt', '2026-01-03T00:00:00.000Z');
      INSERT INTO folder_assignments VALUES ('owner', 'second', 'folder-1');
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
const TABLES = [
  'users',
  'streams',
  'stream_members',
  'sessions',
  'folders',
  'folder_assignments',
];

describe('schema 15 migration (ADR-40)', () => {
  it('migrates a populated schema-14 file forward without changing any existing row, adding an empty archive', () => {
    const { path } = schemaFourteenDatabase();
    const read = () =>
      TABLES.map((table) =>
        rows(path, `SELECT * FROM ${table} ORDER BY rowid`).map((row) => {
          // Every writer start rotates the stream preconditions.
          if (table === 'streams') delete row['precondition'];
          return row;
        }),
      );
    const before = read();
    const storage = openStorage({ databasePath: path });
    expect(storage.schemaVersion).toBe(15);
    expect(storage.countRows('archived_streams')).toBe(0);
    storage.close();
    expect(read()).toEqual(before);
    expect(rows(path, 'SELECT schema_version FROM schema_meta')).toEqual([
      { schema_version: 15 },
    ]);
    expect(rows(path, 'PRAGMA foreign_key_check')).toEqual([]);
    expect(rows(path, 'PRAGMA integrity_check')).toEqual([
      { integrity_check: 'ok' },
    ]);
  });

  it('serves the archive routes immediately after the upgrade', async () => {
    const { path, sessionToken } = schemaFourteenDatabase();
    const app = buildApp({
      storage: openStorage({ databasePath: path }),
      applicationOrigin: origin,
    });
    cleanups.push(() => app.close());
    const csrf = randomBytes(16).toString('base64url');
    const cookie = `dream_stream_session=${sessionToken}; dream_stream_csrf=${csrf}`;
    const headers = { cookie, origin, 'x-dream-stream-csrf': csrf };
    const archived = await app.inject({
      method: 'PUT',
      url: '/v1/archived-streams/second',
      headers,
      payload: { archived: true },
    });
    expect(archived.statusCode, archived.body).toBe(200);
    const list = await app.inject({
      method: 'GET',
      url: '/v1/archived-streams',
      headers: { cookie },
    });
    expect(list.json<ArchivedStreamsResponse>()).toEqual({
      streamIds: ['second'],
    });
  });
});
