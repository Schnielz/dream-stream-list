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
 * #125 schema 7 (ADR-32): forward-only, additive migration of a real
 * populated schema-6 SQLite file (entries with prices, a heading, a deleted
 * entry, receipts, an agent token and a stream shared with a member).
 */

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
const hash = (value: string) =>
  createHash('sha256').update(value).digest('base64url');

function schemaSixDatabase() {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-schema7-'));
  const path = join(directory, 'data.sqlite');
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const old = openStorage({
    databasePath: path,
    migrations: DEFAULT_MIGRATIONS.slice(0, 6),
  });
  expect(old.schemaVersion).toBe(6);
  old.close();
  const ownerSession = randomBytes(32).toString('base64url');
  const memberSession = randomBytes(32).toString('base64url');
  const db = new Database(path);
  try {
    db.exec(`BEGIN;
      INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture-hash', 1, 'default', '2026-01-01T00:00:00.000Z');
      INSERT INTO users VALUES ('member', 'Member', 'member', 'fixture-hash', 1, 'member-default', '2026-01-01T00:00:00.000Z');
      INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at, precondition, name)
        VALUES ('default', 'owner', 4, 4, '["head","milk","bread"]', '2026-01-01T00:00:00.000Z', 'old-precondition', 'Standardstream');
      INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at, precondition, name)
        VALUES ('member-default', 'member', 0, 0, '[]', '2026-01-01T00:00:00.000Z', 'old-member', 'Standardstream');
      INSERT INTO stream_members VALUES ('default', 'owner', 'owner', '2026-01-01T00:00:00.000Z');
      INSERT INTO stream_members VALUES ('default', 'member', 'editor', '2026-01-02T00:00:00.000Z');
      INSERT INTO stream_members VALUES ('member-default', 'member', 'owner', '2026-01-01T00:00:00.000Z');
      INSERT INTO stream_invitations (id, stream_id, inviter_user_id, token_hash, status, created_at, expires_at, redeemed_by_user_id, decided_at)
        VALUES ('inv', 'default', 'owner', 'invitation-hash', 'accepted', '2026-01-02T00:00:00.000Z', '2026-01-09T00:00:00.000Z', 'member', '2026-01-02T00:00:00.000Z');
      INSERT INTO agent_tokens (id, user_id, name, token_hash, scopes, all_streams, auth_generation, created_at)
        VALUES ('tok_a', 'owner', 'Agent', 'hash-a', '["read","edit"]', 1, 1, '2026-01-01T00:00:00.000Z');
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, changed_revision)
        VALUES ('head', 'default', 'heading', '2026-01-01', 'owner', 'Einkauf', NULL, 1);
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, changed_revision, price_amount_minor, price_currency, created_by_token_id)
        VALUES ('milk', 'default', 'item', '2026-01-01', 'owner', 'Milch am 17.11.', 0, 2, 199, 'EUR', 'tok_a');
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, changed_revision)
        VALUES ('bread', 'default', 'item', '2026-01-02', 'member', 'Brot', 1, 3);
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, is_deleted, deleted_at, text_content, is_completed, changed_revision)
        VALUES ('gone', 'default', 'item', '2026-01-01', 'owner', 1, '2026-01-02', 'Weg', 0, 4);
      INSERT INTO online_results (user_id, stream_id, actor_key, token_id, operation_id, request_digest, result_json, undo_json, command_kind, created_at)
        VALUES ('owner', 'default', '', NULL, 'op-app', 'digest-1', '{"operationId":"op-app","outcome":"applied","precondition":"p","undo":null}', NULL, 'create', '2026-01-01');
      INSERT INTO online_results (user_id, stream_id, actor_key, token_id, operation_id, request_digest, result_json, undo_json, command_kind, created_at)
        VALUES ('owner', 'default', 'tok_a', 'tok_a', 'op-agent', 'digest-2', '{"operationId":"op-agent","outcome":"applied","precondition":"p","undo":null}', NULL, 'edit', '2026-01-01');
      COMMIT;`);
    const session = db.prepare(
      `INSERT INTO sessions VALUES (?, ?, ?, 1, '2999-01-01T00:00:00.000Z', '2026-01-01', NULL, '2026-01-01')`,
    );
    session.run('owner-session', 'owner', hash(ownerSession));
    session.run('member-session', 'member', hash(memberSession));
  } finally {
    db.close();
  }
  return { path, ownerSession, memberSession };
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

describe('schema 7 migration (#125)', () => {
  it('migrates a populated schema-6 file forward without changing any existing row', () => {
    const { path } = schemaSixDatabase();
    const before = TABLES.map((table) =>
      rows(path, `SELECT * FROM ${table} ORDER BY rowid`),
    );
    expect(before[TABLES.indexOf('entries')]).toHaveLength(4);
    for (let attempt = 0; attempt < 2; attempt++) {
      const storage = openStorage({ databasePath: path });
      expect(storage.schemaVersion).toBe(14);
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
    const entries = after[TABLES.indexOf('entries')]!;
    expect(
      entries.map((entry) => [
        entry['due_date'],
        entry['due_at'],
        entry['due_tz'],
      ]),
    ).toEqual([
      [null, null, null],
      [null, null, null],
      [null, null, null],
      [null, null, null],
    ]);
    for (const entry of entries) {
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

  it('serves migrated entries unchanged (no due, text never reinterpreted) to owner and member', async () => {
    const { path, ownerSession, memberSession } = schemaSixDatabase();
    const app = buildApp({ storage: openStorage({ databasePath: path }) });
    cleanups.push(() => app.close());
    for (const session of [ownerSession, memberSession]) {
      const response = await app.inject({
        method: 'GET',
        url: '/v1/streams/default/entries',
        headers: { cookie: `dream_stream_session=${session}` },
      });
      expect(response.statusCode).toBe(200);
      expect(
        response.json<StreamEntriesResponse>().entries.map((e) => e.content),
      ).toEqual([
        { text: 'Einkauf' },
        {
          text: 'Milch am 17.11.',
          checked: false,
          price: { amountMinor: 199, currency: 'EUR' },
        },
        { text: 'Brot', checked: true },
      ]);
    }
  });

  describe('CHECK constraints with explicit IS NULL / IS NOT NULL (SQLite accepts NULL results)', () => {
    const migrated = () => {
      const { path } = schemaSixDatabase();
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
      date: unknown,
      at: unknown,
      zone: unknown,
    ) =>
      db
        .prepare(
          `INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, due_date, due_at, due_tz)
           VALUES (?, 'default', ?, '2026-01-02', 'owner', 'x', ?, ?, ?, ?)`,
        )
        .run(
          `e-${Math.random().toString(36).slice(2)}`,
          type,
          type === 'item' ? 0 : null,
          date,
          at,
          zone,
        );

    it('accepts no due, a calendar day and an instant with zone on an item', () => {
      const db = migrated();
      expect(() => insertEntry(db, 'item', null, null, null)).not.toThrow();
      for (const date of [
        '2026-11-17',
        '2024-02-29',
        '2000-01-01',
        '2099-12-31',
      ])
        expect(() => insertEntry(db, 'item', date, null, null)).not.toThrow();
      for (const [at, zone] of [
        ['2026-11-17T13:30:00Z', 'Europe/Berlin'],
        ['2099-12-31T23:59:00Z', 'UTC'],
        ['2026-11-17T13:30:00Z', 'America/Port-au-Prince'],
        ['2026-11-17T13:30:00Z', 'Etc/GMT+5'],
      ])
        expect(() => insertEntry(db, 'item', null, at, zone)).not.toThrow();
    });

    it.each([
      ['day and instant together', '2026-11-17', '2026-11-17T13:30:00Z', 'UTC'],
      ['instant without zone', null, '2026-11-17T13:30:00Z', null],
      ['zone without instant', null, null, 'UTC'],
      ['zone with a day', '2026-11-17', null, 'UTC'],
      ['30 February', '2026-02-30', null, null],
      ['29 February 2025', '2025-02-29', null, null],
      ['month 13', '2026-13-01', null, null],
      ['year 1999', '1999-12-31', null, null],
      ['year 2100', '2100-01-01', null, null],
      ['day with time', '2026-11-17T14:30', null, null],
      ['short day', '2026-1-7', null, null],
      ['numeric day', 20261117, null, null],
      ['empty day', '', null, null],
      ['24:00', null, '2026-11-17T24:00:00Z', 'UTC'],
      ['seconds not 00', null, '2026-11-17T13:30:15Z', 'UTC'],
      ['minute 60', null, '2026-11-17T13:60:00Z', 'UTC'],
      ['instant on 30 February', null, '2026-02-30T10:00:00Z', 'UTC'],
      ['instant without Z', null, '2026-11-17T13:30:00', 'UTC'],
      ['instant with offset', null, '2026-11-17T13:30:00+01:00', 'UTC'],
      ['instant in 1999', null, '1999-12-31T23:00:00Z', 'UTC'],
      ['instant in 2100', null, '2100-01-01T00:00:00Z', 'UTC'],
      ['empty zone', null, '2026-11-17T13:30:00Z', ''],
      ['zone with space', null, '2026-11-17T13:30:00Z', 'Europe/Ber lin'],
      ['zone with quote', null, '2026-11-17T13:30:00Z', "Europe/Berlin'"],
      ['zone too long', null, '2026-11-17T13:30:00Z', 'A'.repeat(65)],
      ['numeric zone', null, '2026-11-17T13:30:00Z', 123],
    ])('rejects %s', (_name, date, at, zone) => {
      const db = migrated();
      expect(() => insertEntry(db, 'item', date, at, zone)).toThrow(/CHECK/);
    });

    it('rejects a due on a heading', () => {
      const db = migrated();
      expect(() => insertEntry(db, 'heading', null, null, null)).not.toThrow();
      expect(() =>
        insertEntry(db, 'heading', '2026-11-17', null, null),
      ).toThrow(/CHECK/);
      expect(() =>
        insertEntry(db, 'heading', null, '2026-11-17T13:30:00Z', 'UTC'),
      ).toThrow(/CHECK/);
    });

    it('rejects updates that break the shape', () => {
      const db = migrated();
      db.prepare(
        "UPDATE entries SET due_at = '2026-11-17T13:30:00Z', due_tz = 'UTC' WHERE id = 'milk'",
      ).run();
      expect(() =>
        db.prepare("UPDATE entries SET due_tz = NULL WHERE id = 'milk'").run(),
      ).toThrow(/CHECK/);
      expect(() =>
        db
          .prepare(
            "UPDATE entries SET due_date = '2026-11-17' WHERE id = 'milk'",
          )
          .run(),
      ).toThrow(/CHECK/);
      expect(() =>
        db
          .prepare(
            "UPDATE entries SET due_date = '2026-11-17' WHERE id = 'head'",
          )
          .run(),
      ).toThrow(/CHECK/);
    });
  });
});
