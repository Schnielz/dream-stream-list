import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { FolderState } from '@dream-stream/contracts';
import { buildApp } from '../src/app.js';
import { DEFAULT_MIGRATIONS, openStorage } from '../src/storage/index.js';

/**
 * ADR-36 schema 11 (#283 part 2): forward-only, additive migration of a
 * real populated schema-10 SQLite file. Existing rows are untouched and
 * the new folder routes work immediately after the upgrade.
 */

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
const hash = (value: string) =>
  createHash('sha256').update(value).digest('base64url');
const origin = 'https://dream-stream.invalid';

function schemaTenDatabase() {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-schema11-'));
  const path = join(directory, 'data.sqlite');
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const old = openStorage({
    databasePath: path,
    migrations: DEFAULT_MIGRATIONS.slice(0, 10),
  });
  expect(old.schemaVersion).toBe(10);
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

describe('schema 11 migration (ADR-36)', () => {
  it('migrates a populated schema-10 file forward without changing any existing row, adding empty folder tables', () => {
    const { path } = schemaTenDatabase();
    const before = TABLES.map((table) =>
      rows(path, `SELECT * FROM ${table} ORDER BY rowid`),
    );
    const storage = openStorage({ databasePath: path });
    expect(storage.schemaVersion).toBe(14);
    expect(storage.countRows('folders')).toBe(0);
    expect(storage.countRows('folder_assignments')).toBe(0);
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

  it('serves the folder routes immediately after the upgrade', async () => {
    const { path, sessionToken } = schemaTenDatabase();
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
      url: '/v1/folders',
      headers: { cookie },
    });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json<FolderState>()).toEqual({
      revision: '0',
      folders: [],
      assignments: [],
    });
    const created = await app.inject({
      method: 'PUT',
      url: '/v1/folders/folder-1',
      headers,
      payload: { name: 'Einkauf', revision: '0' },
    });
    expect(created.statusCode, created.body).toBe(200);
    expect(created.json<FolderState>().revision).toBe('1');
  });
});
