import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  isOnlineResult,
  type ScopedStreamEntriesResponse,
} from '@dream-stream/contracts';
import { buildApp } from '../src/app.js';
import { DEFAULT_MIGRATIONS, openStorage } from '../src/storage/index.js';

/**
 * #273 schema 10 (ADR-34): forward-only, additive migration of a real
 * populated schema-9 SQLite file (receipts of app and agent, images in
 * several states, shared and personal reminders, a shared stream). Every
 * existing row survives unchanged; old receipts still replay and resolve,
 * and a transfer works on the upgraded file.
 */
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
const hash = (value: string) =>
  createHash('sha256').update(value).digest('base64url');
const origin = 'https://dream-stream.invalid';
const LATEST = DEFAULT_MIGRATIONS.length;
const TABLES = [
  'users',
  'streams',
  'stream_members',
  'sessions',
  'entries',
  'online_results',
  'agent_tokens',
  'entry_images',
  'personal_reminders',
];

function schemaNineDatabase() {
  const directory = mkdtempSync(join(tmpdir(), 'dsl-schema10-'));
  const path = join(directory, 'data.sqlite');
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const old = openStorage({
    databasePath: path,
    migrations: DEFAULT_MIGRATIONS.slice(0, 9),
  });
  expect(old.schemaVersion).toBe(9);
  old.close();
  const ownerSession = randomBytes(32).toString('base64url');
  const db = new Database(path);
  try {
    db.exec(`BEGIN;
      INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture-hash', 1, 'default', '2026-01-01T00:00:00.000Z');
      INSERT INTO users VALUES ('member', 'Member', 'member', 'fixture-hash', 1, 'member-default', '2026-01-01T00:00:00.000Z');
      INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at, precondition, name)
        VALUES ('default', 'owner', 5, 5, '["head","milk","dentist"]', '2026-01-01T00:00:00.000Z', 'old-precondition', 'Standardstream');
      INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at, precondition, name)
        VALUES ('second', 'owner', 0, 0, '[]', '2026-01-02T00:00:00.000Z', 'old-second', 'Zweiter');
      INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at, precondition, name)
        VALUES ('member-default', 'member', 0, 0, '[]', '2026-01-01T00:00:00.000Z', 'old-member', 'Standardstream');
      INSERT INTO stream_members VALUES ('default', 'owner', 'owner', '2026-01-01T00:00:00.000Z');
      INSERT INTO stream_members VALUES ('default', 'member', 'editor', '2026-01-02T00:00:00.000Z');
      INSERT INTO stream_members VALUES ('second', 'owner', 'owner', '2026-01-02T00:00:00.000Z');
      INSERT INTO stream_members VALUES ('member-default', 'member', 'owner', '2026-01-01T00:00:00.000Z');
      INSERT INTO agent_tokens (id, user_id, name, token_hash, scopes, all_streams, auth_generation, created_at)
        VALUES ('tok_a', 'owner', 'Agent', 'hash-a', '["read","edit"]', 1, 1, '2026-01-01T00:00:00.000Z');
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, changed_revision)
        VALUES ('head', 'default', 'heading', '2026-01-01', 'owner', 'Einkauf', NULL, 1);
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, changed_revision, price_amount_minor, price_currency, due_date, remind_value, remind_unit, remind_tz, due_remind_changed_at)
        VALUES ('milk', 'default', 'item', '2026-01-01', 'owner', 'Milch', 0, 2, 199, 'EUR', '2031-11-17', 1, 'days', 'Europe/Berlin', '2026-11-01T00:00:00.000Z');
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, changed_revision, due_at, due_tz, due_remind_changed_at)
        VALUES ('dentist', 'default', 'item', '2026-01-02', 'member', 'Zahnarzt', 0, 4, '2031-11-17T13:30:00Z', 'Europe/Berlin', '2026-11-01T00:00:00.000Z');
      INSERT INTO personal_reminders VALUES ('owner', 'milk', 'default', 2, 'hours', 'UTC', '2026-11-01T00:00:00.000Z');
      INSERT INTO personal_reminders VALUES ('member', 'milk', 'default', 3, 'hours', 'UTC', '2026-11-01T00:00:00.000Z');
      INSERT INTO entry_images (id, stream_id, state, entry_id, uploader_user_id, position, width, height, full_bytes, thumb_bytes, source_sha256, created_at, attached_at)
        VALUES ('11111111-1111-4111-8111-111111111111', 'default', 'attached', 'dentist', 'member', 0, 640, 480, 9000, 900, '${'a'.repeat(64)}', '2026-11-19T10:00:00.000Z', '2026-11-19T10:01:00.000Z');
      INSERT INTO entry_images (id, stream_id, state, uploader_user_id, width, height, full_bytes, thumb_bytes, source_sha256, created_at)
        VALUES ('22222222-2222-4222-8222-222222222222', 'default', 'staged', 'owner', 64, 48, 900, 90, '${'b'.repeat(64)}', '2026-11-19T10:00:00.000Z');
      INSERT INTO online_results (user_id, stream_id, actor_key, token_id, operation_id, request_digest, result_json, undo_json, command_kind, created_at)
        VALUES ('owner', 'default', '', NULL, 'op-app', 'digest-1', '{"operationId":"op-app","outcome":"applied","precondition":"p","undo":null}', NULL, 'create', '2026-01-01');
      INSERT INTO online_results (user_id, stream_id, actor_key, token_id, operation_id, request_digest, result_json, undo_json, command_kind, created_at)
        VALUES ('owner', 'default', 'tok_a', 'tok_a', 'op-agent', 'digest-2', '{"operationId":"op-agent","outcome":"applied","precondition":"p","undo":null}', NULL, 'edit', '2026-01-01');
      INSERT INTO online_results (user_id, stream_id, actor_key, token_id, operation_id, request_digest, result_json, undo_json, command_kind, created_at)
        VALUES ('owner', 'default', '', NULL, 'op-sealed', NULL, '{"operationId":"op-sealed","outcome":"cancelled","precondition":"p","undo":null}', NULL, 'resolve', '2026-01-01');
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

describe('schema 10 item transfer migration (#273)', () => {
  it('is the next forward-only migration after the reminders', () => {
    expect(LATEST).toBe(14);
    expect(
      DEFAULT_MIGRATIONS.map(({ version, name }) => [version, name]).slice(
        8,
        10,
      ),
    ).toEqual([
      [9, 'entry-reminders'],
      [10, 'item-transfers'],
    ]);
  });

  it('migrates a populated schema-9 file without changing any existing row', () => {
    const { path } = schemaNineDatabase();
    const before = TABLES.map((table) =>
      rows(path, `SELECT * FROM ${table} ORDER BY rowid`),
    );
    for (let attempt = 0; attempt < 2; attempt++) {
      const storage = openStorage({ databasePath: path });
      expect(storage.schemaVersion).toBe(LATEST);
      expect(storage.countRows('item_transfers')).toBe(0);
      expect(storage.countRows('item_transfer_images')).toBe(0);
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
    for (const user of after[TABLES.indexOf('users')]!)
      delete user['language'];
    expect(after).toEqual(before);
    const db = new Database(path, { readonly: true });
    try {
      expect(
        db.prepare('SELECT schema_version FROM schema_meta').get(),
      ).toEqual({ schema_version: LATEST });
      expect(db.pragma('foreign_key_check')).toEqual([]);
      expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    } finally {
      db.close();
    }
  });

  it('enforces the journal CHECKs, including nullable columns', () => {
    const { path } = schemaNineDatabase();
    openStorage({ databasePath: path }).close();
    const db = new Database(path);
    cleanups.push(() => {
      db.close();
    });
    const insert = (state: string, finishedAt: string | null, actor = '') =>
      db
        .prepare(
          `INSERT INTO item_transfers (user_id, source_stream_id, actor_key, operation_id, request_digest, state, writer_epoch, prepare_token, plan_json, created_at, expires_at, finished_at)
           VALUES ('owner', 'default', ?, ?, ?, ?, 'epoch', 'token-token-token-1', '{}', '2026-11-21T10:00:00.000Z', '2026-11-21T10:15:00.000Z', ?)`,
        )
        .run(actor, randomUUID(), 'd'.repeat(64), state, finishedAt);
    expect(() => insert('prepared', null)).not.toThrow();
    expect(() => insert('applied', '2026-11-21T10:01:00.000Z')).not.toThrow();
    // A final state needs `finished_at`, an open one must not have it.
    expect(() => insert('applied', null)).toThrow(/CHECK/);
    expect(() => insert('prepared', '2026-11-21T10:01:00.000Z')).toThrow(
      /CHECK/,
    );
    expect(() => insert('unknown', null)).toThrow(/CHECK/);
    // Only the app actor owns transfers.
    expect(() => insert('prepared', null, 'tok_a')).toThrow(/CHECK/);
  });

  it('keeps old receipts replayable and resolvable and runs a transfer after the upgrade', async () => {
    const { path, ownerSession } = schemaNineDatabase();
    const app = buildApp({ storage: openStorage({ databasePath: path }) });
    cleanups.push(() => app.close());
    const csrf = randomBytes(16).toString('base64url');
    const headers = {
      origin,
      cookie: `dream_stream_session=${ownerSession}; dream_stream_csrf=${csrf}`,
      'x-dream-stream-csrf': csrf,
    };
    const resolve = (operationId: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/streams/default/mutations/resolve',
        headers,
        payload: { operationId },
      });
    for (const [operationId, outcome] of [
      ['op-app', 'applied'],
      ['op-sealed', 'cancelled'],
    ] as const) {
      const response = await resolve(operationId);
      expect(response.statusCode).toBe(200);
      expect(isOnlineResult(response.json())).toBe(true);
      expect(response.json()).toMatchObject({ operationId, outcome });
    }
    // A transfer with the old, sealed operation ID never runs.
    const page = (
      await app.inject({
        method: 'GET',
        url: '/v1/streams/default/scoped-entries',
        headers: { cookie: headers.cookie },
      })
    ).json<ScopedStreamEntriesResponse>();
    const targets = (
      await app.inject({
        method: 'GET',
        url: '/v1/streams/default/item-transfers/targets',
        headers: { cookie: headers.cookie },
      })
    ).json<{ targets: { streamId: string; precondition: string }[] }>().targets;
    expect(targets.map((target) => target.streamId)).toEqual([
      'default',
      'second',
    ]);
    const envelope = (operationId: string) => ({
      operationId,
      entryIds: ['milk'],
      sourceOrderPrecondition: page.orderPrecondition,
      entryPreconditions: { milk: page.entryPreconditions['milk']! },
      includeSource: false,
      targets: [
        {
          streamId: 'second',
          precondition: targets.find((target) => target.streamId === 'second')!
            .precondition,
        },
      ],
    });
    const prepare = (operationId: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/streams/default/item-transfers/prepare',
        headers,
        payload: envelope(operationId),
      });
    expect((await prepare('op-sealed')).json()).toEqual({
      operationId: 'op-sealed',
      outcome: 'cancelled',
    });
    expect((await prepare('op-app')).statusCode).toBe(409);
    const operationId = randomUUID();
    const prepared = (await prepare(operationId)).json<{
      prepareToken: string;
    }>();
    const committed = await app.inject({
      method: 'POST',
      url: '/v1/streams/default/item-transfers/commit',
      headers,
      payload: { operationId, prepareToken: prepared.prepareToken },
    });
    expect(committed.json()).toEqual({ operationId, outcome: 'applied' });
    const copied = rows(
      path,
      "SELECT text_content, price_amount_minor, due_date, remind_value, creator_user_id FROM entries WHERE stream_id = 'second'",
    );
    expect(copied).toEqual([
      {
        text_content: 'Milch',
        price_amount_minor: 199,
        due_date: '2031-11-17',
        remind_value: 1,
        creator_user_id: 'owner',
      },
    ]);
    // Only the owner's own personal reminder came along.
    expect(
      rows(
        path,
        "SELECT user_id, before_value FROM personal_reminders WHERE stream_id = 'second'",
      ),
    ).toEqual([{ user_id: 'owner', before_value: 2 }]);
  });
});
