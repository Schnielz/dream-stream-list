import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { StreamEntriesResponse } from '@dream-stream/contracts';
import { buildApp } from '../src/app.js';
import { DEFAULT_MIGRATIONS, openStorage } from '../src/storage/index.js';

/**
 * ADR-31 §3 schema 8: forward-only, additive migration of a real populated
 * schema-7 SQLite file (entries with price and due date, a deleted entry,
 * receipts, an agent token, a shared stream). Then the state machine CHECKs
 * of `entry_images` against hand-written rows.
 */

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
const hash = (value: string) =>
  createHash('sha256').update(value).digest('base64url');

function schemaSevenDatabase() {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-schema8-'));
  const path = join(directory, 'data.sqlite');
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const old = openStorage({
    databasePath: path,
    migrations: DEFAULT_MIGRATIONS.slice(0, 7),
  });
  expect(old.schemaVersion).toBe(7);
  old.close();
  const ownerSession = randomBytes(32).toString('base64url');
  const db = new Database(path);
  try {
    db.exec(`BEGIN;
      INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture-hash', 1, 'default', '2026-01-01T00:00:00.000Z');
      INSERT INTO users VALUES ('member', 'Member', 'member', 'fixture-hash', 1, 'member-default', '2026-01-01T00:00:00.000Z');
      INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at, precondition, name)
        VALUES ('default', 'owner', 3, 3, '["milk","bread"]', '2026-01-01T00:00:00.000Z', 'old-precondition', 'Standardstream');
      INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at, precondition, name)
        VALUES ('member-default', 'member', 0, 0, '[]', '2026-01-01T00:00:00.000Z', 'old-member', 'Standardstream');
      INSERT INTO stream_members VALUES ('default', 'owner', 'owner', '2026-01-01T00:00:00.000Z');
      INSERT INTO stream_members VALUES ('default', 'member', 'editor', '2026-01-02T00:00:00.000Z');
      INSERT INTO stream_members VALUES ('member-default', 'member', 'owner', '2026-01-01T00:00:00.000Z');
      INSERT INTO agent_tokens (id, user_id, name, token_hash, scopes, all_streams, auth_generation, created_at)
        VALUES ('tok_a', 'owner', 'Agent', 'hash-a', '["read"]', 1, 1, '2026-01-01T00:00:00.000Z');
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, changed_revision, price_amount_minor, price_currency, due_date)
        VALUES ('milk', 'default', 'item', '2026-01-01', 'owner', 'Milch', 0, 1, 199, 'EUR', '2026-11-17');
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, changed_revision)
        VALUES ('bread', 'default', 'item', '2026-01-02', 'member', 'Brot', 1, 2);
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, is_deleted, deleted_at, text_content, is_completed, changed_revision)
        VALUES ('gone', 'default', 'item', '2026-01-01', 'owner', 1, '2026-01-02', 'Weg', 0, 3);
      INSERT INTO online_results (user_id, stream_id, actor_key, token_id, operation_id, request_digest, result_json, undo_json, command_kind, created_at)
        VALUES ('owner', 'default', '', NULL, 'op-app', 'digest-1', '{"operationId":"op-app","outcome":"applied","precondition":"p","undo":null}', NULL, 'create', '2026-01-01');
      COMMIT;`);
    db.prepare(
      `INSERT INTO sessions VALUES ('owner-session', 'owner', ?, 1, '2999-01-01T00:00:00.000Z', '2026-01-01', NULL, '2026-01-01')`,
    ).run(hash(ownerSession));
  } finally {
    db.close();
  }
  return { path, ownerSession };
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
  'stream_invitations',
  'sessions',
  'entries',
  'online_results',
  'agent_tokens',
  'agent_token_streams',
];

describe('schema 8 migration (ADR-31)', () => {
  it('migrates a populated schema-7 file forward without changing any existing row', () => {
    const { path } = schemaSevenDatabase();
    const before = TABLES.map((table) =>
      rows(path, `SELECT * FROM ${table} ORDER BY rowid`),
    );
    for (let attempt = 0; attempt < 2; attempt++) {
      // Schema 8 alone; #262 schema 9 follows in entry-reminder-migration.
      const storage = openStorage({
        databasePath: path,
        migrations: DEFAULT_MIGRATIONS.slice(0, 8),
      });
      expect(storage.schemaVersion).toBe(8);
      expect(storage.countRows('entry_images')).toBe(0);
      storage.close();
    }
    const after = TABLES.map((table) =>
      rows(path, `SELECT * FROM ${table} ORDER BY rowid`),
    );
    // Opening rotates write preconditions (ADR-18); nothing else changes.
    for (const stream of [
      ...after[TABLES.indexOf('streams')]!,
      ...before[TABLES.indexOf('streams')]!,
    ])
      delete stream['precondition'];
    expect(after).toEqual(before);

    const db = new Database(path);
    cleanups.push(() => {
      db.close();
    });
    expect(db.prepare('SELECT schema_version FROM schema_meta').get()).toEqual({
      schema_version: 8,
    });
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE tbl_name = 'entry_images' ORDER BY name",
        )
        .all(),
    ).toEqual([
      { name: 'entry_images' },
      { name: 'entry_images_by_stream' },
      { name: 'entry_images_by_uploader' },
      { name: 'entry_images_position' },
      { name: 'sqlite_autoindex_entry_images_1' },
    ]);
    expect(db.pragma('foreign_key_check')).toEqual([]);
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
  });

  it('serves migrated entries byte-identically', async () => {
    const { path, ownerSession } = schemaSevenDatabase();
    const app = buildApp({ storage: openStorage({ databasePath: path }) });
    cleanups.push(() => app.close());
    const response = await app.inject({
      method: 'GET',
      url: '/v1/streams/default/entries',
      headers: { cookie: `dream_stream_session=${ownerSession}` },
    });
    expect(response.statusCode).toBe(200);
    expect(
      response.json<StreamEntriesResponse>().entries.map((e) => e.content),
    ).toEqual([
      {
        text: 'Milch',
        checked: false,
        price: { amountMinor: 199, currency: 'EUR' },
        due: { date: '2026-11-17' },
      },
      { text: 'Brot', checked: true },
    ]);
  });

  describe('state machine CHECKs (explicit IS NULL / IS NOT NULL)', () => {
    const migrated = () => {
      const { path } = schemaSevenDatabase();
      openStorage({ databasePath: path }).close();
      const db = new Database(path);
      db.pragma('foreign_keys = ON');
      cleanups.push(() => {
        if (db.open) db.close();
      });
      return db;
    };
    type Row = Record<string, unknown>;
    const base: Row = {
      id: 'img',
      stream_id: 'default',
      state: 'staged',
      entry_id: null,
      uploader_user_id: 'owner',
      position: null,
      width: 640,
      height: 480,
      full_bytes: 1000,
      thumb_bytes: 100,
      source_sha256: 'a'.repeat(64),
      created_at: '2026-11-19T10:00:00.000Z',
      attached_at: null,
      detached_at: null,
      purged_at: null,
    };
    const insert = (db: Database.Database, row: Row) => {
      const full = { ...base, id: `img-${Math.random()}`, ...row };
      const columns = Object.keys(full);
      return db
        .prepare(
          `INSERT INTO entry_images (${columns.join(', ')}) VALUES (${columns.map((c) => `@${c}`).join(', ')})`,
        )
        .run(full);
    };
    const attached: Row = {
      state: 'attached',
      entry_id: 'milk',
      position: 0,
      attached_at: '2026-11-19T10:01:00.000Z',
    };
    const detached: Row = {
      state: 'detached',
      entry_id: 'milk',
      attached_at: '2026-11-19T10:01:00.000Z',
      detached_at: '2026-11-19T10:02:00.000Z',
    };
    const purged: Row = {
      state: 'purged',
      entry_id: 'milk',
      attached_at: '2026-11-19T10:01:00.000Z',
      purged_at: '2026-11-26T10:02:00.000Z',
    };

    it('accepts every state in its allowed shape', () => {
      const db = migrated();
      for (const row of [
        {},
        attached,
        { ...attached, position: 3 },
        detached,
        purged,
        { ...purged, detached_at: '2026-11-19T10:02:00.000Z' },
      ])
        expect(() => insert(db, row)).not.toThrow();
    });

    it.each([
      ['unknown state', { state: 'deleted' }],
      ['staged with entry', { entry_id: 'milk' }],
      ['staged with position', { position: 0 }],
      ['staged with attached_at', { attached_at: '2026-11-19' }],
      ['staged with purged_at', { purged_at: '2026-11-19' }],
      ['attached without entry', { ...attached, entry_id: null }],
      ['attached without position', { ...attached, position: null }],
      ['attached without attached_at', { ...attached, attached_at: null }],
      ['attached with detached_at', { ...attached, detached_at: '2026-11-19' }],
      ['attached with purged_at', { ...attached, purged_at: '2026-11-19' }],
      ['detached with position', { ...detached, position: 0 }],
      ['detached without detached_at', { ...detached, detached_at: null }],
      ['detached without entry', { ...detached, entry_id: null }],
      ['detached with purged_at', { ...detached, purged_at: '2026-11-26' }],
      ['purged without purged_at', { ...purged, purged_at: null }],
      ['purged with position', { ...purged, position: 0 }],
      ['purged without entry', { ...purged, entry_id: null }],
      ['purged without attached_at', { ...purged, attached_at: null }],
      ['zero width', { width: 0 }],
      ['zero height', { height: 0 }],
      ['zero full bytes', { full_bytes: 0 }],
      ['zero thumb bytes', { thumb_bytes: 0 }],
      ['negative position', { ...attached, position: -1 }],
      ['position 4', { ...attached, position: 4 }],
      ['text width', { width: 'wide' }],
      ['short hash', { source_sha256: 'abc' }],
    ])('rejects %s', (_name, row) => {
      const db = migrated();
      expect(() => insert(db, row)).toThrow(/CHECK/);
    });

    it('enforces foreign keys, the global ID and one image per slot', () => {
      const db = migrated();
      expect(() => insert(db, { stream_id: 'nope' })).toThrow(/FOREIGN KEY/);
      expect(() => insert(db, { uploader_user_id: 'nope' })).toThrow(
        /FOREIGN KEY/,
      );
      expect(() => insert(db, { ...attached, entry_id: 'nope' })).toThrow(
        /FOREIGN KEY/,
      );
      insert(db, { id: 'same' });
      expect(() =>
        insert(db, { id: 'same', stream_id: 'member-default' }),
      ).toThrow(/UNIQUE|PRIMARY/);
      insert(db, attached);
      expect(() => insert(db, attached)).toThrow(/UNIQUE/);
      // A detached image frees its slot (no renumbering).
      expect(() => insert(db, { ...detached })).not.toThrow();
      expect(() => insert(db, { ...attached, position: 1 })).not.toThrow();
    });
  });
});
