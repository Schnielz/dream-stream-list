import { randomBytes, createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_MIGRATIONS, openStorage } from '../src/storage/index.js';

/**
 * ADR-38 §7 schema 13 (#282 PR 2): forward-only, additive migration of a
 * real schema-12 SQLite file that already has an icon (emoji) row. The
 * new `image_id` column must be `NULL` on that row and the unique index
 * must reject two icons pointing at the same image.
 */

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
const hash = (value: string) =>
  createHash('sha256').update(value).digest('base64url');

function schemaTwelveDatabaseWithIcon() {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-schema13-'));
  const path = join(directory, 'data.sqlite');
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const old = openStorage({
    databasePath: path,
    migrations: DEFAULT_MIGRATIONS.slice(0, 12),
  });
  expect(old.schemaVersion).toBe(12);
  old.close();
  const sessionToken = randomBytes(32).toString('base64url');
  const db = new Database(path);
  try {
    db.exec(`BEGIN;
      INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture-hash', 1, 'default', '2026-01-01T00:00:00.000Z');
      INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at, precondition, name)
        VALUES ('default', 'owner', 0, 0, '[]', '2026-01-01T00:00:00.000Z', 'old-precondition', 'Standardstream');
      INSERT INTO stream_members VALUES ('default', 'owner', 'owner', '2026-01-01T00:00:00.000Z');
      INSERT INTO stream_icons (stream_id, emoji, color, updated_at, updated_by_user_id)
        VALUES ('default', '🛒', 'blue', '2026-01-01T00:00:00.000Z', 'owner');
      COMMIT;`);
    db.prepare(
      `INSERT INTO sessions VALUES ('session', 'owner', ?, 1, '2999-01-01T00:00:00.000Z', '2026-01-01', NULL, '2026-01-01')`,
    ).run(hash(sessionToken));
  } finally {
    db.close();
  }
  return { path, sessionToken };
}

describe('schema 13 migration (ADR-38 §7)', () => {
  it('migrates a schema-12 file with an existing icon forward, leaving image_id NULL on it', () => {
    const { path } = schemaTwelveDatabaseWithIcon();
    const storage = openStorage({ databasePath: path });
    expect(storage.schemaVersion).toBe(13);
    storage.close();
    const db = new Database(path);
    cleanups.push(() => {
      db.close();
    });
    expect(
      db
        .prepare('SELECT stream_id, emoji, color, image_id FROM stream_icons')
        .all(),
    ).toEqual([
      { stream_id: 'default', emoji: '🛒', color: 'blue', image_id: null },
    ]);
    expect(db.prepare('SELECT schema_version FROM schema_meta').get()).toEqual({
      schema_version: DEFAULT_MIGRATIONS.length,
    });
    expect(db.pragma('foreign_key_check')).toEqual([]);
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
  });

  it('enforces the unique index: two icons cannot reference the same image', () => {
    const { path } = schemaTwelveDatabaseWithIcon();
    const storage = openStorage({ databasePath: path });
    storage.close();
    const db = new Database(path);
    cleanups.push(() => {
      db.close();
    });
    db.exec(`
      INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at, precondition, name)
        VALUES ('second', 'owner', 0, 0, '[]', '2026-01-01T00:00:00.000Z', 'second-precondition', 'Zweiter Stream');
      INSERT INTO entry_images (id, stream_id, state, uploader_user_id, width, height, full_bytes, thumb_bytes, source_sha256, created_at)
        VALUES ('11111111-1111-1111-1111-111111111111', 'default', 'staged', 'owner', 10, 10, 100, 10, '${'a'.repeat(64)}', '2026-01-01T00:00:00.000Z');
      UPDATE stream_icons SET emoji = NULL, image_id = '11111111-1111-1111-1111-111111111111' WHERE stream_id = 'default';
    `);
    expect(() =>
      db.exec(`
        INSERT INTO stream_icons (stream_id, emoji, color, image_id, updated_at, updated_by_user_id)
          VALUES ('second', NULL, 'blue', '11111111-1111-1111-1111-111111111111', '2026-01-01T00:00:00.000Z', 'owner');
      `),
    ).toThrow(/UNIQUE constraint failed/i);
  });
});
