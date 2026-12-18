import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  OnlineResult,
  StreamEntriesResponse,
} from '@dream-stream/contracts';
import { buildApp } from '../src/app.js';
import {
  DEFAULT_MIGRATIONS,
  StorageSchemaError,
  openStorage,
} from '../src/storage/index.js';

/**
 * ADR-30 schema 6: forward-only, additive migration of a real populated
 * schema-5 SQLite file (streams, entries with prices, receipts, agent
 * tokens with and without selection). Reads, writes, resolve/undo and the
 * agent scope keep working after the upgrade.
 */

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
const hash = (value: string) =>
  createHash('sha256').update(value).digest('base64url');
const origin = 'https://dream-stream.invalid';

function schemaFiveDatabase() {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-schema6-'));
  const path = join(directory, 'data.sqlite');
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const old = openStorage({
    databasePath: path,
    migrations: DEFAULT_MIGRATIONS.slice(0, 5),
  });
  expect(old.schemaVersion).toBe(5);
  old.close();
  const sessionToken = randomBytes(32).toString('base64url');
  const allToken = `dsl_at_${randomBytes(32).toString('base64url')}`;
  const selectedToken = `dsl_at_${randomBytes(32).toString('base64url')}`;
  const db = new Database(path);
  try {
    db.exec(`BEGIN;
      INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture-hash', 1, 'default', '2026-01-01T00:00:00.000Z');
      INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at, precondition, name)
        VALUES ('default', 'owner', 3, 3, '["head","milk"]', '2026-01-01T00:00:00.000Z', 'old-precondition', 'Standardstream');
      INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at, precondition, name)
        VALUES ('films', 'owner', 0, 0, '[]', '2026-01-02T00:00:00.000Z', 'old-films', 'Filme');
      INSERT INTO stream_members VALUES ('default', 'owner', 'owner', '2026-01-01T00:00:00.000Z');
      INSERT INTO stream_members VALUES ('films', 'owner', 'owner', '2026-01-02T00:00:00.000Z');
      INSERT INTO agent_tokens (id, user_id, name, token_hash, scopes, all_streams, auth_generation, created_at)
        VALUES ('tok_all', 'owner', 'Alle', '${hash(allToken)}', '["read","create"]', 1, 1, '2026-01-03T00:00:00.000Z');
      INSERT INTO agent_tokens (id, user_id, name, token_hash, scopes, all_streams, auth_generation, created_at)
        VALUES ('tok_sel', 'owner', 'Filme', '${hash(selectedToken)}', '["read"]', 0, 1, '2026-01-03T00:00:00.000Z');
      INSERT INTO agent_token_streams VALUES ('tok_sel', 'films');
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, changed_revision)
        VALUES ('head', 'default', 'heading', '2026-01-01', 'owner', 'Einkauf', NULL, 1);
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, changed_revision, price_amount_minor, price_currency, created_by_token_id)
        VALUES ('milk', 'default', 'item', '2026-01-01', 'owner', 'Milch', 0, 2, 199, 'EUR', 'tok_all');
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, is_deleted, deleted_at, text_content, is_completed, changed_revision)
        VALUES ('gone', 'default', 'item', '2026-01-01', 'owner', 1, '2026-01-02', 'Weg', 0, 3);
      INSERT INTO online_results (user_id, stream_id, actor_key, token_id, operation_id, request_digest, result_json, undo_json, command_kind, created_at)
        VALUES ('owner', 'default', '', NULL, 'op-app', 'digest-1', '{"operationId":"op-app","outcome":"applied","precondition":"p","undo":null}', NULL, 'create', '2026-01-01');
      INSERT INTO online_results (user_id, stream_id, actor_key, token_id, operation_id, request_digest, result_json, undo_json, command_kind, created_at)
        VALUES ('owner', 'default', 'tok_all', 'tok_all', 'op-agent', 'digest-2', '{"operationId":"op-agent","outcome":"applied","precondition":"p","undo":null}', NULL, 'create', '2026-01-01');
      COMMIT;`);
    db.prepare(
      `INSERT INTO sessions VALUES ('session', 'owner', ?, 1, '2999-01-01T00:00:00.000Z', '2026-01-01', NULL, '2026-01-01')`,
    ).run(hash(sessionToken));
  } finally {
    db.close();
  }
  return { path, sessionToken, allToken, selectedToken };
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
  'entries',
  'sync_writers',
  'online_results',
  'agent_tokens',
  'agent_token_streams',
];

describe('schema 6 migration (ADR-30)', () => {
  it('migrates a populated schema-5 file forward without changing any existing row', () => {
    const { path } = schemaFiveDatabase();
    const before = TABLES.map((table) =>
      rows(path, `SELECT * FROM ${table} ORDER BY rowid`),
    );
    for (let attempt = 0; attempt < 2; attempt++) {
      const storage = openStorage({ databasePath: path });
      expect(storage.schemaVersion).toBe(DEFAULT_MIGRATIONS.length);
      expect(storage.countRows('stream_invitations')).toBe(0);
      storage.close();
    }
    const after = TABLES.map((table) =>
      rows(path, `SELECT * FROM ${table} ORDER BY rowid`),
    );
    // Opening rotates write preconditions (ADR-18); nothing else changes.
    for (const stream of [...after[1]!, ...before[1]!])
      delete stream['precondition'];
    // Schema 7 (#125) adds the empty due columns to every entry.
    for (const entry of after[TABLES.indexOf('entries')]!) {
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
    // The owner partial index now allows at most one owner per stream.
    expect(() =>
      db
        .prepare(
          "INSERT INTO users VALUES ('second', 'Second', 'second', 'h', 1, NULL, '2026-01-01', 'de')",
        )
        .run(),
    ).not.toThrow();
    expect(() =>
      db
        .prepare(
          "INSERT INTO stream_members VALUES ('default', 'second', 'owner', '2026-01-04')",
        )
        .run(),
    ).toThrow(/UNIQUE/u);
  });

  it('keeps reads, writes, resolve, undo and the agent scope working after the upgrade', async () => {
    const { path, sessionToken, allToken, selectedToken } =
      schemaFiveDatabase();
    const app = buildApp({
      storage: openStorage({ databasePath: path }),
      applicationOrigin: origin,
    });
    cleanups.push(() => app.close());
    const csrf = randomBytes(16).toString('base64url');
    const cookie = `dream_stream_session=${sessionToken}; dream_stream_csrf=${csrf}`;
    const headers = { cookie, origin, 'x-dream-stream-csrf': csrf };
    const read = async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/v1/streams/default/entries',
        headers: { cookie },
      });
      expect(response.statusCode).toBe(200);
      return response.json<StreamEntriesResponse>();
    };
    const before = await read();
    expect(before.entries.map((entry) => entry.content)).toEqual([
      { text: 'Einkauf' },
      {
        text: 'Milch',
        checked: false,
        price: { amountMinor: 199, currency: 'EUR' },
      },
    ]);
    const mutate = (payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: '/v1/streams/default/mutations',
        headers,
        payload,
      });
    const deleteId = randomUUID();
    const deleted = await mutate({
      operationId: deleteId,
      precondition: before.precondition,
      command: { kind: 'delete', entryId: 'milk' },
    });
    expect(deleted.statusCode).toBe(200);
    const undone = await mutate({
      operationId: randomUUID(),
      precondition: deleted.json<OnlineResult>().precondition,
      command: { kind: 'undo', deleteOperationId: deleteId },
    });
    expect(undone.statusCode).toBe(200);
    const resolved = await app.inject({
      method: 'POST',
      url: '/v1/streams/default/mutations/resolve',
      headers,
      payload: { operationId: 'op-app' },
    });
    expect(resolved.json<OnlineResult>().operationId).toBe('op-app');
    expect((await read()).entries).toHaveLength(2);
    const agent = (token: string, url: string) =>
      app.inject({
        method: 'GET',
        url,
        headers: { authorization: `Bearer ${token}` },
      });
    const listed = (token: string) =>
      agent(token, '/v1/agent/streams').then((response) =>
        response
          .json<{ streams: { streamId: string }[] }>()
          .streams.map((s) => s.streamId),
      );
    expect(await listed(allToken)).toEqual(['default', 'films']);
    // An existing selection keeps working: membership began before the token.
    expect(await listed(selectedToken)).toEqual(['films']);
    expect(
      (await agent(selectedToken, '/v1/agent/whoami')).json<{
        streamIds: string[];
      }>().streamIds,
    ).toEqual(['films']);
    expect(
      (await agent(selectedToken, '/v1/agent/streams/default/entries'))
        .statusCode,
    ).toBe(403);
  });

  it('refuses a schema-6 file with a schema-5 binary', () => {
    const { path } = schemaFiveDatabase();
    openStorage({ databasePath: path }).close();
    expect(() =>
      openStorage({
        databasePath: path,
        migrations: DEFAULT_MIGRATIONS.slice(0, 5),
      }),
    ).toThrow(StorageSchemaError);
  });

  describe('CHECK constraints with explicit IS NOT NULL', () => {
    const migrated = () => {
      const { path } = schemaFiveDatabase();
      openStorage({ databasePath: path }).close();
      const db = new Database(path);
      db.pragma('foreign_keys = ON');
      cleanups.push(() => {
        if (db.open) db.close();
      });
      db.prepare(
        "INSERT INTO users VALUES ('ben', 'Ben', 'ben', 'h', 1, NULL, '2026-01-01', 'de')",
      ).run();
      return db;
    };
    const insert = (db: Database.Database, values: Record<string, unknown>) =>
      db
        .prepare(
          `INSERT INTO stream_invitations (id, stream_id, inviter_user_id, token_hash, status,
             created_at, expires_at, redeemed_by_user_id, decided_at, ended_at, end_reason)
           VALUES (@id, 'default', 'owner', @token_hash, @status, @created_at, @expires_at,
             @redeemed_by_user_id, @decided_at, @ended_at, @end_reason)`,
        )
        .run({
          id: `inv_${randomUUID()}`,
          token_hash: randomUUID(),
          status: 'pending',
          created_at: '2026-01-01T00:00:00.000Z',
          expires_at: '2026-01-15T00:00:00.000Z',
          redeemed_by_user_id: null,
          decided_at: null,
          ended_at: null,
          end_reason: null,
          ...values,
        });
    const decided = '2026-01-02T00:00:00.000Z';

    it('accepts the valid states', () => {
      const db = migrated();
      expect(() => insert(db, {})).not.toThrow();
      expect(() =>
        insert(db, { status: 'revoked', decided_at: decided }),
      ).not.toThrow();
      expect(() =>
        insert(db, {
          status: 'declined',
          decided_at: decided,
          redeemed_by_user_id: 'ben',
        }),
      ).not.toThrow();
      expect(() =>
        insert(db, {
          status: 'accepted',
          decided_at: decided,
          redeemed_by_user_id: 'ben',
          ended_at: decided,
          end_reason: 'left',
        }),
      ).not.toThrow();
    });

    it.each([
      ['pending with decision time', { decided_at: decided }],
      ['decided without decision time', { status: 'revoked' }],
      [
        'accepted without redeemer',
        { status: 'accepted', decided_at: decided },
      ],
      [
        'revoked with redeemer',
        { status: 'revoked', decided_at: decided, redeemed_by_user_id: 'ben' },
      ],
      [
        'end time without reason',
        {
          status: 'accepted',
          decided_at: decided,
          redeemed_by_user_id: 'ben',
          ended_at: decided,
        },
      ],
      [
        'reason on a declined link',
        {
          status: 'declined',
          decided_at: decided,
          redeemed_by_user_id: 'ben',
          ended_at: decided,
          end_reason: 'left',
        },
      ],
      ['unknown status', { status: 'expired', decided_at: decided }],
      [
        'unknown end reason',
        {
          status: 'accepted',
          decided_at: decided,
          redeemed_by_user_id: 'ben',
          ended_at: decided,
          end_reason: 'kicked',
        },
      ],
      ['expiry not after creation', { expires_at: '2026-01-01T00:00:00.000Z' }],
      ['empty hash', { token_hash: '' }],
    ])('rejects %s', (_name, values) => {
      const db = migrated();
      expect(() => insert(db, values)).toThrow(/CHECK/u);
    });

    it('allows only one active accepted link per stream and person', () => {
      const db = migrated();
      const accepted = {
        status: 'accepted',
        decided_at: decided,
        redeemed_by_user_id: 'ben',
      };
      insert(db, accepted);
      expect(() => insert(db, accepted)).toThrow(/UNIQUE/u);
      db.prepare(
        "UPDATE stream_invitations SET ended_at = ?, end_reason = 'removed' WHERE status = 'accepted'",
      ).run(decided);
      expect(() => insert(db, accepted)).not.toThrow();
      expect(
        () =>
          insert(db, { token_hash: 'same' }) &&
          insert(db, { token_hash: 'same' }),
      ).toThrow(/UNIQUE/u);
    });
  });
});
