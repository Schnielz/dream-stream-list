import { randomBytes, createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { PreferencesResponse } from '@dream-stream/contracts';
import { buildApp } from '../src/app.js';
import { DEFAULT_MIGRATIONS, openStorage } from '../src/storage/index.js';

/**
 * ADR-39 §2 schema 14 (#352): forward-only, additive migration of a real
 * populated schema-13 SQLite file. Existing accounts and users
 * inserted after the migration start `NULL` (browser decides); `'fr'` is rejected by CHECK.
 */

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
const hash = (value: string) =>
  createHash('sha256').update(value).digest('base64url');
const origin = 'https://dream-stream.invalid';

function schemaThirteenDatabase() {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-schema14-'));
  const path = join(directory, 'data.sqlite');
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const old = openStorage({
    databasePath: path,
    migrations: DEFAULT_MIGRATIONS.slice(0, 13),
  });
  expect(old.schemaVersion).toBe(13);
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

describe('schema 14 migration (ADR-39 §2)', () => {
  it('migrates a populated schema-13 file to schema 14, existing users start without a language', () => {
    const { path } = schemaThirteenDatabase();
    const storage = openStorage({ databasePath: path });
    expect(storage.schemaVersion).toBe(15);
    storage.close();
    const db = new Database(path);
    cleanups.push(() => {
      db.close();
    });
    expect(
      db.prepare('SELECT language FROM users WHERE id = ?').get('owner'),
    ).toEqual({ language: null });
    expect(db.prepare('SELECT schema_version FROM schema_meta').get()).toEqual({
      schema_version: DEFAULT_MIGRATIONS.length,
    });
    expect(db.pragma('foreign_key_check')).toEqual([]);
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
  });

  it('starts a user inserted after the migration with a NULL language', () => {
    const { path } = schemaThirteenDatabase();
    const storage = openStorage({ databasePath: path });
    storage.close();
    const db = new Database(path);
    db.exec(
      `INSERT INTO users (id, username, username_normalized, password_hash, created_at)
       VALUES ('new-user', 'New', 'new', 'hash', '2026-12-18T00:00:00.000Z')`,
    );
    expect(
      db.prepare('SELECT language FROM users WHERE id = ?').get('new-user'),
    ).toEqual({ language: null });
    db.close();
  });

  it('rejects an unsupported language value via the CHECK constraint', () => {
    const { path } = schemaThirteenDatabase();
    const storage = openStorage({ databasePath: path });
    storage.close();
    const db = new Database(path);
    expect(() =>
      db.prepare("UPDATE users SET language = 'fr' WHERE id = ?").run('owner'),
    ).toThrow();
    db.close();
  });

  it('serves the preferences routes immediately after the upgrade', async () => {
    const { path, sessionToken } = schemaThirteenDatabase();
    const app = buildApp({
      storage: openStorage({ databasePath: path }),
      applicationOrigin: origin,
    });
    cleanups.push(() => app.close());
    const cookie = `dream_stream_session=${sessionToken}`;
    const get = await app.inject({
      method: 'GET',
      url: '/v1/preferences',
      headers: { cookie },
    });
    expect(get.statusCode, get.body).toBe(200);
    expect(get.json<PreferencesResponse>()).toEqual({ language: null });
  });
});
