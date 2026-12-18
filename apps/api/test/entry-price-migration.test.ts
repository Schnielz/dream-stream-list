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
 * #202 schema 5: forward-only, additive migration of a real populated
 * schema-4 SQLite file (entries, receipts, agent token, sync writer).
 */

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
const hash = (value: string) =>
  createHash('sha256').update(value).digest('base64url');

function schemaFourDatabase() {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-schema5-'));
  const path = join(directory, 'data.sqlite');
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const old = openStorage({
    databasePath: path,
    migrations: DEFAULT_MIGRATIONS.slice(0, 4),
  });
  expect(old.schemaVersion).toBe(4);
  old.close();
  const sessionToken = randomBytes(32).toString('base64url');
  const db = new Database(path);
  try {
    db.exec(`BEGIN;
      INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture-hash', 1, 'default', '2026-01-01');
      INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at, precondition, name)
        VALUES ('default', 'owner', 4, 4, '["head","open","done"]', '2026-01-01', 'old-precondition', 'Standardstream');
      INSERT INTO stream_members VALUES ('default', 'owner', 'owner', '2026-01-01');
      INSERT INTO agent_tokens (id, user_id, name, token_hash, scopes, all_streams, auth_generation, created_at)
        VALUES ('tok_a', 'owner', 'Agent', 'hash-a', '["read","edit"]', 1, 1, '2026-01-01T00:00:00.000Z');
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, changed_revision, created_by_token_id)
        VALUES ('head', 'default', 'heading', '2026-01-01', 'owner', 'Einkauf', NULL, 1, NULL);
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, changed_revision, created_by_token_id)
        VALUES ('open', 'default', 'item', '2026-01-01', 'owner', 'Milch 1,99 €', 0, 2, 'tok_a');
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, changed_revision)
        VALUES ('done', 'default', 'item', '2026-01-01', 'owner', 'Brot', 1, 3);
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, is_deleted, deleted_at, text_content, is_completed, changed_revision)
        VALUES ('gone', 'default', 'item', '2026-01-01', 'owner', 1, '2026-01-02', 'Weg', 0, 4);
      INSERT INTO online_results (user_id, stream_id, actor_key, token_id, operation_id, request_digest, result_json, undo_json, command_kind, created_at)
        VALUES ('owner', 'default', '', NULL, 'op-app', 'digest-1', '{"operationId":"op-app","outcome":"applied","precondition":"p","undo":null}', NULL, 'create', '2026-01-01');
      INSERT INTO online_results (user_id, stream_id, actor_key, token_id, operation_id, request_digest, result_json, undo_json, command_kind, created_at)
        VALUES ('owner', 'default', 'tok_a', 'tok_a', 'op-agent', 'digest-2', '{"operationId":"op-agent","outcome":"applied","precondition":"p","undo":null}', NULL, 'edit', '2026-01-01');
      INSERT INTO sync_writers VALUES ('owner', 'default', 'writer', '2', 'fixture-digest', '{}', 4);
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

describe('schema 5 migration (#202)', () => {
  it('migrates a populated schema-4 file forward without changing any existing row', () => {
    const { path } = schemaFourDatabase();
    const tables = [
      'users',
      'streams',
      'stream_members',
      'sessions',
      'entries',
      'sync_writers',
      'online_results',
      'agent_tokens',
      'agent_token_streams',
    ];
    const before = tables.map((table) =>
      rows(path, `SELECT * FROM ${table} ORDER BY rowid`),
    );
    expect(before[4]).toHaveLength(4);

    for (let attempt = 0; attempt < 2; attempt++) {
      const storage = openStorage({ databasePath: path });
      expect(storage.schemaVersion).toBe(14);
      storage.close();
    }
    const after = tables.map((table) =>
      rows(path, `SELECT * FROM ${table} ORDER BY rowid`),
    );
    // Opening rotates each stream's write precondition (ADR-18); nothing else
    // about the existing rows may change.
    for (const stream of after[1]!) delete stream['precondition'];
    for (const stream of before[1]!) delete stream['precondition'];
    // Existing entries only gain the two NULL price columns.
    const entries = after[4]!;
    expect(
      entries.map((entry) => [
        entry['price_amount_minor'],
        entry['price_currency'],
      ]),
    ).toEqual([
      [null, null],
      [null, null],
      [null, null],
      [null, null],
    ]);
    for (const entry of entries) {
      delete entry['price_amount_minor'];
      delete entry['price_currency'];
      // Schema 7 (#125) due columns start empty as well.
      expect([entry['due_date'], entry['due_at'], entry['due_tz']]).toEqual([
        null,
        null,
        null,
      ]);
      delete entry['due_date'];
      delete entry['due_at'];
      delete entry['due_tz'];
      // #262 schema 9: new reminder columns start NULL as well.
      for (const column of [
        'remind_value',
        'remind_unit',
        'remind_tz',
        'due_remind_changed_at',
      ]) {
        expect(entry[column]).toBeNull();
        delete entry[column];
      }
    }
    for (const user of after[tables.indexOf('users')]!)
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

  it('serves migrated entries unchanged (no price) through the API', async () => {
    const { path, sessionToken } = schemaFourDatabase();
    const app = buildApp({ storage: openStorage({ databasePath: path }) });
    cleanups.push(() => app.close());
    const response = await app.inject({
      method: 'GET',
      url: '/v1/streams/default/entries',
      headers: { cookie: `dream_stream_session=${sessionToken}` },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json<StreamEntriesResponse>();
    expect(body.entries.map((entry) => entry.content)).toEqual([
      { text: 'Einkauf' },
      // Existing text is never reinterpreted: no auto-detection in storage.
      { text: 'Milch 1,99 €', checked: false },
      { text: 'Brot', checked: true },
    ]);
  });

  describe('CHECK constraints with explicit IS NOT NULL (SQLite accepts NULL results)', () => {
    const migrated = () => {
      const { path } = schemaFourDatabase();
      openStorage({ databasePath: path }).close();
      const db = new Database(path);
      db.pragma('foreign_keys = ON');
      cleanups.push(() => {
        if (db.open) db.close();
      });
      return db;
    };
    const insertEntry = (
      db: Database.Database,
      type: 'item' | 'heading',
      amount: unknown,
      currency: unknown,
    ) =>
      db
        .prepare(
          `INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, price_amount_minor, price_currency)
           VALUES (?, 'default', ?, '2026-01-02', 'owner', 'x', ?, ?, ?)`,
        )
        .run(
          `e-${Math.random().toString(36).slice(2)}`,
          type,
          type === 'item' ? 0 : null,
          amount,
          currency,
        );

    it('accepts no price and a valid pair on an item', () => {
      const db = migrated();
      expect(() => insertEntry(db, 'item', null, null)).not.toThrow();
      expect(() => insertEntry(db, 'item', 0, 'EUR')).not.toThrow();
      expect(() => insertEntry(db, 'item', 99_999_999, 'CHF')).not.toThrow();
    });

    it.each([
      ['amount without currency', 100, null],
      ['currency without amount', null, 'EUR'],
      ['negative amount', -1, 'EUR'],
      ['amount above the range', 100_000_000, 'EUR'],
      ['fractional amount', 1.5, 'EUR'],
      ['non-numeric text amount', 'abc', 'EUR'],
      ['lower-case currency', 100, 'eur'],
      ['two-letter currency', 100, 'EU'],
      ['four-letter currency', 100, 'EURO'],
      ['empty currency', 100, ''],
      ['numeric currency', 100, 123],
    ])('rejects %s', (_name, amount, currency) => {
      const db = migrated();
      expect(() => insertEntry(db, 'item', amount, currency)).toThrow(/CHECK/);
    });

    it('rejects a price on a heading', () => {
      const db = migrated();
      expect(() => insertEntry(db, 'heading', null, null)).not.toThrow();
      expect(() => insertEntry(db, 'heading', 100, 'EUR')).toThrow(/CHECK/);
    });

    it('rejects an update that breaks the pair', () => {
      const db = migrated();
      expect(() =>
        db
          .prepare(
            "UPDATE entries SET price_amount_minor = 100 WHERE id = 'open'",
          )
          .run(),
      ).toThrow(/CHECK/);
      db.prepare(
        "UPDATE entries SET price_amount_minor = 100, price_currency = 'EUR' WHERE id = 'open'",
      ).run();
      expect(() =>
        db
          .prepare("UPDATE entries SET price_currency = NULL WHERE id = 'open'")
          .run(),
      ).toThrow(/CHECK/);
    });
  });
});
