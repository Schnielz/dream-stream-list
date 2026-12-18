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
 * #262 schema 9 (ADR-33 §8, after ADR-31's schema 8): forward-only, additive
 * migration of a real populated schema-7 SQLite file (prices, both due
 * shapes, a heading, a deleted entry, receipts, an agent token, a shared
 * stream with a member) through 8 and 9, and of a schema-8 file that already
 * holds `entry_images` rows.
 */

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
const hash = (value: string) =>
  createHash('sha256').update(value).digest('base64url');

function schemaSevenDatabase() {
  const directory = mkdtempSync(join(tmpdir(), 'dsl-schema9-'));
  const path = join(directory, 'data.sqlite');
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const old = openStorage({
    databasePath: path,
    migrations: DEFAULT_MIGRATIONS.slice(0, 7),
  });
  expect(old.schemaVersion).toBe(7);
  old.close();
  const ownerSession = randomBytes(32).toString('base64url');
  const memberSession = randomBytes(32).toString('base64url');
  const db = new Database(path);
  try {
    db.exec(`BEGIN;
      INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture-hash', 1, 'default', '2026-01-01T00:00:00.000Z');
      INSERT INTO users VALUES ('member', 'Member', 'member', 'fixture-hash', 1, 'member-default', '2026-01-01T00:00:00.000Z');
      INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at, precondition, name)
        VALUES ('default', 'owner', 5, 5, '["head","milk","bread","dentist"]', '2026-01-01T00:00:00.000Z', 'old-precondition', 'Standardstream');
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
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, changed_revision, price_amount_minor, price_currency, created_by_token_id, due_date)
        VALUES ('milk', 'default', 'item', '2026-01-01', 'owner', 'Milch', 0, 2, 199, 'EUR', 'tok_a', '2026-11-17');
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, changed_revision)
        VALUES ('bread', 'default', 'item', '2026-01-02', 'member', 'Brot', 1, 3);
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, changed_revision, due_at, due_tz)
        VALUES ('dentist', 'default', 'item', '2026-01-02', 'member', 'Zahnarzt', 0, 4, '2026-11-17T13:30:00Z', 'Europe/Berlin');
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, is_deleted, deleted_at, text_content, is_completed, changed_revision, due_date)
        VALUES ('gone', 'default', 'item', '2026-01-01', 'owner', 1, '2026-01-02', 'Weg', 0, 5, '2026-12-24');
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
const NEW_COLUMNS = [
  'remind_value',
  'remind_unit',
  'remind_tz',
  'due_remind_changed_at',
];

const LATEST = DEFAULT_MIGRATIONS.length;
const IMAGE_ROWS = `SELECT * FROM entry_images ORDER BY id`;

/** A schema-8 file (ADR-31) with image rows in every state. */
function schemaEightDatabaseWithImages() {
  const seeded = schemaSevenDatabase();
  const eight = openStorage({
    databasePath: seeded.path,
    migrations: DEFAULT_MIGRATIONS.slice(0, 8),
  });
  expect(eight.schemaVersion).toBe(8);
  eight.close();
  const db = new Database(seeded.path);
  try {
    db.exec(`BEGIN;
      INSERT INTO entry_images (id, stream_id, state, entry_id, uploader_user_id, position, width, height, full_bytes, thumb_bytes, source_sha256, created_at, attached_at, detached_at, purged_at)
        VALUES ('11111111-1111-4111-8111-111111111111', 'default', 'attached', 'milk', 'owner', 0, 2048, 1536, 250000, 25000, '${'a'.repeat(64)}', '2026-11-19T10:00:00.000Z', '2026-11-19T10:01:00.000Z', NULL, NULL);
      INSERT INTO entry_images (id, stream_id, state, entry_id, uploader_user_id, position, width, height, full_bytes, thumb_bytes, source_sha256, created_at, attached_at, detached_at, purged_at)
        VALUES ('22222222-2222-4222-8222-222222222222', 'default', 'attached', 'dentist', 'member', 1, 640, 480, 9000, 900, '${'b'.repeat(64)}', '2026-11-19T10:00:00.000Z', '2026-11-19T10:01:00.000Z', NULL, NULL);
      INSERT INTO entry_images (id, stream_id, state, entry_id, uploader_user_id, position, width, height, full_bytes, thumb_bytes, source_sha256, created_at, attached_at, detached_at, purged_at)
        VALUES ('33333333-3333-4333-8333-333333333333', 'default', 'detached', 'milk', 'owner', NULL, 640, 480, 9000, 900, '${'c'.repeat(64)}', '2026-11-19T10:00:00.000Z', '2026-11-19T10:01:00.000Z', '2026-11-19T10:02:00.000Z', NULL);
      INSERT INTO entry_images (id, stream_id, state, entry_id, uploader_user_id, position, width, height, full_bytes, thumb_bytes, source_sha256, created_at, attached_at, detached_at, purged_at)
        VALUES ('44444444-4444-4444-8444-444444444444', 'default', 'purged', 'gone', 'owner', NULL, 640, 480, 9000, 900, '${'d'.repeat(64)}', '2026-11-19T10:00:00.000Z', '2026-11-19T10:01:00.000Z', NULL, '2026-11-26T10:00:00.000Z');
      INSERT INTO entry_images (id, stream_id, state, entry_id, uploader_user_id, position, width, height, full_bytes, thumb_bytes, source_sha256, created_at, attached_at, detached_at, purged_at)
        VALUES ('55555555-5555-4555-8555-555555555555', 'member-default', 'staged', NULL, 'member', NULL, 640, 480, 9000, 900, '${'e'.repeat(64)}', '2026-11-19T10:00:00.000Z', NULL, NULL, NULL);
      COMMIT;`);
  } finally {
    db.close();
  }
  return seeded;
}

describe('schema 9 migration (#262, after ADR-31 schema 8)', () => {
  it('runs reminders as the last migration, right after the images', () => {
    expect(LATEST).toBe(14);
    expect(
      DEFAULT_MIGRATIONS.map(({ version, name }) => [version, name]).slice(
        7,
        9,
      ),
    ).toEqual([
      [8, 'entry-images'],
      [9, 'entry-reminders'],
    ]);
  });

  it('migrates a populated schema-7 file through 8 and 9 without changing any existing row', () => {
    const { path } = schemaSevenDatabase();
    const before = TABLES.map((table) =>
      rows(path, `SELECT * FROM ${table} ORDER BY rowid`),
    );
    expect(before[TABLES.indexOf('entries')]).toHaveLength(5);
    expect(before[TABLES.indexOf('online_results')]).toHaveLength(2);
    const eight = openStorage({
      databasePath: path,
      migrations: DEFAULT_MIGRATIONS.slice(0, 8),
    });
    expect(eight.schemaVersion).toBe(8);
    expect(eight.countRows('entry_images')).toBe(0);
    eight.close();
    for (let attempt = 0; attempt < 2; attempt++) {
      const storage = openStorage({ databasePath: path });
      expect(storage.schemaVersion).toBe(14);
      expect(storage.countRows('entry_images')).toBe(0);
      storage.close();
    }
    const after = TABLES.map((table) =>
      rows(path, `SELECT * FROM ${table} ORDER BY rowid`),
    );
    for (const stream of [
      ...after[TABLES.indexOf('streams')]!,
      ...before[TABLES.indexOf('streams')]!,
    ])
      delete stream['precondition'];
    const entries = after[TABLES.indexOf('entries')]!;
    for (const entry of entries) {
      expect(NEW_COLUMNS.map((column) => entry[column])).toEqual([
        null,
        null,
        null,
        null,
      ]);
      for (const column of NEW_COLUMNS) delete entry[column];
    }
    for (const user of after[TABLES.indexOf('users')]!)
      delete user['language'];
    expect(after).toEqual(before);
    for (const table of [
      'personal_reminders',
      'push_subscriptions',
      'reminder_deliveries',
      'push_vapid_keys',
    ])
      expect(rows(path, `SELECT * FROM ${table}`), table).toEqual([]);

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

  it('migrates a schema-8 file with entry_images rows to 9 and keeps every image row', () => {
    const { path, ownerSession } = schemaEightDatabaseWithImages();
    const before = TABLES.map((table) =>
      rows(path, `SELECT * FROM ${table} ORDER BY rowid`),
    );
    const imagesBefore = rows(path, IMAGE_ROWS);
    expect(imagesBefore).toHaveLength(5);
    for (let attempt = 0; attempt < 2; attempt++) {
      const storage = openStorage({ databasePath: path });
      expect(storage.schemaVersion).toBe(14);
      expect(storage.countRows('entry_images')).toBe(5);
      expect(storage.countRows('personal_reminders')).toBe(0);
      storage.close();
    }
    expect(rows(path, IMAGE_ROWS)).toEqual(imagesBefore);
    const after = TABLES.map((table) =>
      rows(path, `SELECT * FROM ${table} ORDER BY rowid`),
    );
    for (const stream of [
      ...after[TABLES.indexOf('streams')]!,
      ...before[TABLES.indexOf('streams')]!,
    ])
      delete stream['precondition'];
    for (const entry of after[TABLES.indexOf('entries')]!) {
      expect(NEW_COLUMNS.map((column) => entry[column])).toEqual([
        null,
        null,
        null,
        null,
      ]);
      for (const column of NEW_COLUMNS) delete entry[column];
    }
    for (const user of after[TABLES.indexOf('users')]!)
      delete user['language'];
    expect(after).toEqual(before);
    const db = new Database(path, { readonly: true });
    try {
      expect(db.pragma('foreign_key_check')).toEqual([]);
      expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    } finally {
      db.close();
    }

    // The migrated image index still serves exactly the attached images,
    // and a reminder can now be stored next to an entry with images.
    const migrated = openStorage({ databasePath: path });
    try {
      expect(
        migrated.readImageIndexForSession(
          hash(ownerSession),
          '2026-11-20T00:00:00.000Z',
          'default',
        ).images,
      ).toEqual([
        {
          entryId: 'milk',
          imageId: '11111111-1111-4111-8111-111111111111',
          position: 0,
          width: 2048,
          height: 1536,
        },
        {
          entryId: 'dentist',
          imageId: '22222222-2222-4222-8222-222222222222',
          position: 1,
          width: 640,
          height: 480,
        },
      ]);
    } finally {
      migrated.close();
    }
    const write = new Database(path);
    try {
      expect(() =>
        write
          .prepare(
            "UPDATE entries SET remind_value = 1, remind_unit = 'days', remind_tz = 'Europe/Berlin', due_remind_changed_at = '2026-11-20T00:00:00.000Z' WHERE id = 'milk'",
          )
          .run(),
      ).not.toThrow();
    } finally {
      write.close();
    }
    expect(rows(path, IMAGE_ROWS)).toEqual(imagesBefore);
  });

  it('serves migrated entries byte-identically (no remind) to owner and member', async () => {
    const { path, ownerSession, memberSession } = schemaSevenDatabase();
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
          text: 'Milch',
          checked: false,
          price: { amountMinor: 199, currency: 'EUR' },
          due: { date: '2026-11-17' },
        },
        { text: 'Brot', checked: true },
        {
          text: 'Zahnarzt',
          checked: false,
          due: { at: '2026-11-17T13:30:00Z', zone: 'Europe/Berlin' },
        },
      ]);
    }
  });

  describe('CHECK constraints (explicit IS NULL / IS NOT NULL)', () => {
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
    const setRemind = (
      db: Database.Database,
      id: string,
      value: unknown,
      unit: unknown,
      zone: unknown,
      changed: unknown = '2026-11-01T00:00:00.000Z',
    ) =>
      db
        .prepare(
          'UPDATE entries SET remind_value = ?, remind_unit = ?, remind_tz = ?, due_remind_changed_at = ? WHERE id = ?',
        )
        .run(value, unit, zone, changed, id);

    it('accepts the documented shapes', () => {
      const db = migrated();
      for (const [value, unit, zone] of [
        [1, 'days', 'Europe/Berlin'],
        [0, 'minutes', 'Etc/GMT+5'],
        [999, 'hours', 'America/Los_Angeles'],
        [365, 'days', 'A'.repeat(64)],
      ] as const) {
        expect(() => setRemind(db, 'milk', value, unit, zone)).not.toThrow();
        expect(() => setRemind(db, 'dentist', value, unit, zone)).not.toThrow();
      }
      // A due may carry the changed-at stamp without a reminder.
      expect(() =>
        setRemind(db, 'milk', null, null, null, '2026-11-01T00:00:00.000Z'),
      ).not.toThrow();
      // Removing due, reminder and zone in one UPDATE.
      setRemind(db, 'milk', 2, 'hours', 'UTC');
      expect(() =>
        db
          .prepare(
            "UPDATE entries SET due_date = NULL, remind_value = NULL, remind_unit = NULL, remind_tz = NULL, due_remind_changed_at = NULL WHERE id = 'milk'",
          )
          .run(),
      ).not.toThrow();
    });

    it.each([
      ['reminder without due', 'bread', 1, 'days', 'UTC', '2026-11-01'],
      ['366 days', 'milk', 366, 'days', 'UTC', '2026-11-01'],
      ['0 hours', 'milk', 0, 'hours', 'UTC', '2026-11-01'],
      ['0 days', 'milk', 0, 'days', 'UTC', '2026-11-01'],
      ['1000 minutes', 'milk', 1000, 'minutes', 'UTC', '2026-11-01'],
      ['negative', 'milk', -1, 'minutes', 'UTC', '2026-11-01'],
      ['fraction', 'milk', 1.5, 'hours', 'UTC', '2026-11-01'],
      ['text value', 'milk', 'abc', 'hours', 'UTC', '2026-11-01'],
      ['unit weeks', 'milk', 1, 'weeks', 'UTC', '2026-11-01'],
      ['unit without value', 'milk', null, 'hours', 'UTC', '2026-11-01'],
      ['value without unit', 'milk', 1, null, 'UTC', '2026-11-01'],
      ['reminder without zone', 'milk', 1, 'hours', null, '2026-11-01'],
      ['zone without reminder', 'milk', null, null, 'UTC', '2026-11-01'],
      ['empty zone', 'milk', 1, 'hours', '', '2026-11-01'],
      ['zone 65', 'milk', 1, 'hours', 'A'.repeat(65), '2026-11-01'],
      ['zone with space', 'milk', 1, 'hours', 'Europe/Ber lin', '2026-11-01'],
      ['zone with dot', 'milk', 1, 'hours', 'Europe.Berlin', '2026-11-01'],
      ['reminder without changed-at', 'milk', 1, 'hours', 'UTC', null],
      ['changed-at without due', 'bread', null, null, null, '2026-11-01'],
      ['reminder on heading', 'head', 1, 'hours', 'UTC', '2026-11-01'],
    ])('rejects %s', (_name, id, value, unit, zone, changed) => {
      const db = migrated();
      expect(() => setRemind(db, id, value, unit, zone, changed)).toThrow(
        /CHECK/,
      );
    });

    it('rejects removing the due while a reminder stays', () => {
      const db = migrated();
      setRemind(db, 'milk', 1, 'days', 'UTC');
      expect(() =>
        db
          .prepare("UPDATE entries SET due_date = NULL WHERE id = 'milk'")
          .run(),
      ).toThrow(/CHECK/);
    });

    it('guards personal reminders, subscriptions, deliveries and the key row', () => {
      const db = migrated();
      const personal = db.prepare(
        `INSERT INTO personal_reminders (user_id, entry_id, stream_id, before_value, before_unit, zone, armed_at)
         VALUES (?, ?, 'default', ?, ?, ?, '2026-11-01')`,
      );
      expect(() =>
        personal.run('owner', 'milk', 1, 'days', 'Europe/Berlin'),
      ).not.toThrow();
      for (const [user, entry, value, unit, zone] of [
        ['owner', 'milk', 2, 'days', 'UTC'], // duplicate
        ['member', 'milk', 0, 'days', 'UTC'],
        ['member', 'milk', 366, 'days', 'UTC'],
        ['member', 'milk', 1.5, 'hours', 'UTC'],
        ['member', 'milk', 1, 'hours', ''],
        ['member', 'milk', 1, 'hours', 'A'.repeat(65)],
        ['member', 'milk', 1, 'hours', 'a b'],
        ['member', 'milk', 1, 'hours', null],
        ['nobody', 'milk', 1, 'hours', 'UTC'],
        ['member', 'nothing', 1, 'hours', 'UTC'],
      ] as const)
        expect(() => personal.run(user, entry, value, unit, zone)).toThrow();
      const subscription = db.prepare(
        `INSERT INTO push_subscriptions (id, user_id, session_id, endpoint, endpoint_hash, p256dh, auth, zone, created_at)
         VALUES (?, 'owner', ?, ?, ?, ?, ?, 'UTC', '2026-11-01')`,
      );
      const ok = [
        'sub-1',
        'owner-session',
        'https://fcm.googleapis.com/fcm/send/x',
        'a'.repeat(64),
        'B'.repeat(87),
        'c'.repeat(22),
      ] as const;
      expect(() => subscription.run(...ok)).not.toThrow();
      for (const bad of [
        ['sub-2', ...ok.slice(1)], // duplicate endpoint
        [
          'sub-3',
          'owner-session',
          'http://x.example/abc',
          'd'.repeat(64),
          'B'.repeat(87),
          'c'.repeat(22),
        ],
        [
          'sub-4',
          'owner-session',
          `https://${'x'.repeat(1017)}`,
          'e'.repeat(64),
          'B'.repeat(87),
          'c'.repeat(22),
        ],
        [
          'sub-5',
          'owner-session',
          'https://y.example/1',
          'f'.repeat(63),
          'B'.repeat(87),
          'c'.repeat(22),
        ],
        [
          'sub-6',
          'owner-session',
          'https://y.example/2',
          '1'.repeat(64),
          'B'.repeat(86),
          'c'.repeat(22),
        ],
        [
          'sub-7',
          'owner-session',
          'https://y.example/3',
          '2'.repeat(64),
          'B'.repeat(87),
          'c'.repeat(21),
        ],
        [
          'sub-8',
          'nope-session',
          'https://y.example/4',
          '3'.repeat(64),
          'B'.repeat(87),
          'c'.repeat(22),
        ],
      ])
        expect(() => subscription.run(...bad)).toThrow();
      const delivery = db.prepare(
        `INSERT INTO reminder_deliveries (endpoint_hash, entry_id, kind, reminder_user_id, fire_at, recipient_user_id,
           subscription_id, session_id, status, attempts, next_attempt_at, claimed_at)
         VALUES ('h', 'milk', ?, ?, ?, 'owner', 'sub-1', 'owner-session', ?, ?, ?, '2026-11-01')`,
      );
      expect(() =>
        delivery.run('shared', '', '2026-11-17T08:00:00Z', 'claimed', 1, null),
      ).not.toThrow();
      expect(() =>
        delivery.run(
          'personal',
          'owner',
          '2026-11-17T08:00:00Z',
          'retry',
          2,
          '2026-11-17T08:01:00Z',
        ),
      ).not.toThrow();
      for (const bad of [
        ['shared', '', '2026-11-17T08:00:00Z', 'claimed', 1, null], // same occasion
        ['shared', 'owner', 'x1', 'claimed', 1, null],
        ['personal', '', 'x2', 'claimed', 1, null],
        ['shared', '', 'x3', 'queued', 1, null],
        ['shared', '', 'x4', 'retry', 1, null],
        ['shared', '', 'x5', 'sent', 1, '2026-11-17T08:01:00Z'],
        ['shared', '', 'x6', 'claimed', 0, null],
        ['shared', '', 'x7', 'claimed', 4, null],
      ] as const)
        expect(() => delivery.run(...bad)).toThrow();
      db.prepare(
        `UPDATE reminder_deliveries SET status = 'claimed', attempts = attempts + 1, next_attempt_at = NULL
         WHERE status = 'retry'`,
      ).run();
      const keyRow = db.prepare(
        "INSERT INTO push_vapid_keys VALUES (?, ?, ?, '2026-11-01')",
      );
      expect(() => keyRow.run(1, 'B'.repeat(87), 'd'.repeat(43))).not.toThrow();
      expect(() => keyRow.run(2, 'B'.repeat(87), 'd'.repeat(43))).toThrow();
      expect(() => keyRow.run(1, 'B'.repeat(87), 'd'.repeat(42))).toThrow();
    });
  });
});
