import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { OnlineMutationRequest } from '@dream-stream/contracts';
import { buildApp } from '../src/app.js';
import { DEFAULT_MIGRATIONS, openStorage } from '../src/storage/index.js';

const origin = 'https://dream-stream.invalid';
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const hash = (value: string) =>
  createHash('sha256').update(value).digest('base64url');
const digest = (input: OnlineMutationRequest) =>
  createHash('sha256').update(JSON.stringify(input)).digest('hex');

/** The app request that produced the stored schema-3 receipt `op-applied`. */
const appliedRequest: OnlineMutationRequest = {
  operationId: 'op-applied',
  precondition: 'old-precondition',
  command: {
    kind: 'create',
    type: 'item',
    content: { text: 'fixture item', checked: false },
  },
};
const appliedResult = {
  operationId: 'op-applied',
  outcome: 'applied',
  precondition: 'after-create',
  undo: null,
};
const cancelledResult = {
  operationId: 'op-sealed',
  outcome: 'cancelled',
  precondition: 'old-precondition',
  undo: null,
};

/** A populated schema-3 file with live data and existing receipts. */
function schemaThreeDatabase() {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-schema4-'));
  const path = join(directory, 'data.sqlite');
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const old = openStorage({
    databasePath: path,
    migrations: DEFAULT_MIGRATIONS.slice(0, 3),
  });
  expect(old.schemaVersion).toBe(3);
  old.close();
  const sessionToken = randomBytes(32).toString('base64url');
  const db = new Database(path);
  try {
    db.exec(`BEGIN;
      INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture-hash', 1, 'default', '2026-01-01');
      INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at, precondition, name)
        VALUES ('default', 'owner', 1, 1, '["entry"]', '2026-01-01', 'old-precondition', 'Standardstream');
      INSERT INTO stream_members VALUES ('default', 'owner', 'owner', '2026-01-01');
      INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, changed_revision)
        VALUES ('entry', 'default', 'item', '2026-01-01', 'owner', 'fixture item', 0, 1);
      COMMIT;`);
    db.prepare(
      `INSERT INTO sessions VALUES ('session', 'owner', ?, 1, '2999-01-01T00:00:00.000Z', '2026-01-01', NULL, '2026-01-01')`,
    ).run(hash(sessionToken));
    const insert = db.prepare(
      'INSERT INTO online_results (user_id, stream_id, operation_id, request_digest, result_json, undo_json) VALUES (?, ?, ?, ?, ?, ?)',
    );
    insert.run(
      'owner',
      'default',
      'op-applied',
      digest(appliedRequest),
      JSON.stringify(appliedResult),
      null,
    );
    insert.run(
      'owner',
      'default',
      'op-sealed',
      null,
      JSON.stringify(cancelledResult),
      null,
    );
    insert.run(
      'owner',
      'default',
      'op-delete',
      'delete-digest',
      JSON.stringify({ ...appliedResult, operationId: 'op-delete' }),
      JSON.stringify({ entryIds: ['gone'], order: ['gone', 'entry'] }),
    );
  } finally {
    db.close();
  }
  return { path, sessionToken };
}

function readReceipts(path: string) {
  const db = new Database(path, { readonly: true });
  try {
    return db
      .prepare('SELECT * FROM online_results ORDER BY operation_id, actor_key')
      .all();
  } finally {
    db.close();
  }
}

describe('schema 4 migration (ADR-28)', () => {
  it('migrates populated schema 3 forward, copies every receipt for the app actor and reopens idempotently', () => {
    const { path } = schemaThreeDatabase();
    const legacy = new Database(path, { readonly: true });
    const before = legacy
      .prepare('SELECT * FROM online_results ORDER BY operation_id')
      .all();
    legacy.close();
    expect(before).toHaveLength(3);

    for (let attempt = 0; attempt < 2; attempt++) {
      const storage = openStorage({ databasePath: path });
      expect(storage.schemaVersion).toBe(11);
      storage.close();
    }
    const db = new Database(path);
    cleanups.push(() => {
      db.close();
    });
    expect(db.prepare('SELECT schema_version FROM schema_meta').get()).toEqual({
      schema_version: DEFAULT_MIGRATIONS.length,
    });

    const after = db
      .prepare('SELECT * FROM online_results ORDER BY operation_id, actor_key')
      .all();
    expect(after).toEqual(
      (before as Record<string, unknown>[]).map((row) => ({
        ...row,
        actor_key: '',
        token_id: null,
        command_kind: null,
        created_at: null,
      })),
    );
    // Primary key is (user_id, stream_id, actor_key, operation_id).
    const keyColumns = (
      db.pragma('table_info(online_results)') as { name: string; pk: number }[]
    )
      .filter((column) => column.pk > 0)
      .sort((left, right) => left.pk - right.pk)
      .map((column) => column.name);
    expect(keyColumns).toEqual([
      'user_id',
      'stream_id',
      'actor_key',
      'operation_id',
    ]);
    expect(
      db
        .prepare(
          'SELECT id, created_by_token_id, changed_by_token_id FROM entries',
        )
        .all(),
    ).toEqual([
      { id: 'entry', created_by_token_id: null, changed_by_token_id: null },
    ]);
    const columns = (table: string) =>
      (db.pragma(`table_info(${table})`) as { name: string }[]).map(
        (column) => column.name,
      );
    expect(columns('agent_tokens')).toEqual([
      'id',
      'user_id',
      'name',
      'token_hash',
      'scopes',
      'all_streams',
      'auth_generation',
      'created_at',
      'expires_at',
      'revoked_at',
      'last_used_at',
    ]);
    expect(columns('agent_token_streams')).toEqual(['token_id', 'stream_id']);
    expect(db.pragma('foreign_key_check')).toEqual([]);
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
  });

  it('enforces the actor/token CHECK and the token foreign key', () => {
    const { path } = schemaThreeDatabase();
    openStorage({ databasePath: path }).close();
    const db = new Database(path);
    cleanups.push(() => {
      db.close();
    });
    db.pragma('foreign_keys = ON');
    db.prepare(
      `INSERT INTO agent_tokens (id, user_id, name, token_hash, scopes, all_streams, auth_generation, created_at)
       VALUES ('tok_a', 'owner', 'Agent', 'hash-a', '["read"]', 1, 1, '2026-01-01T00:00:00.000Z')`,
    ).run();
    const insert = (actorKey: string, tokenId: string | null, op: string) =>
      db
        .prepare(
          `INSERT INTO online_results (user_id, stream_id, actor_key, token_id, operation_id, result_json)
           VALUES ('owner', 'default', ?, ?, ?, '{}')`,
        )
        .run(actorKey, tokenId, op);
    expect(() => insert('tok_a', null, 'op-1')).toThrow(/CHECK/);
    expect(() => insert('', 'tok_a', 'op-2')).toThrow(/CHECK/);
    expect(() => insert('tok_b', 'tok_a', 'op-3')).toThrow(/CHECK/);
    expect(() => insert('tok_missing', 'tok_missing', 'op-4')).toThrow(
      /FOREIGN KEY/,
    );
    insert('tok_a', 'tok_a', 'op-applied');
    // Same operation ID for app and agent coexist as separate rows.
    expect(
      db
        .prepare(
          "SELECT actor_key FROM online_results WHERE operation_id = 'op-applied' ORDER BY actor_key",
        )
        .all(),
    ).toEqual([{ actor_key: '' }, { actor_key: 'tok_a' }]);
  });

  it('keeps replay and resolve of migrated app receipts unchanged and separated from agent receipts', async () => {
    const { path, sessionToken } = schemaThreeDatabase();
    const storage = openStorage({ databasePath: path });
    const app = buildApp({ storage });
    cleanups.push(() => app.close());
    const headers = {
      origin,
      cookie: `dream_stream_session=${sessionToken}; dream_stream_csrf=csrf-fixture`,
      'x-dream-stream-csrf': 'csrf-fixture',
    };
    const resolve = async (operationId: string) => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/streams/default/mutations/resolve',
        headers,
        payload: { operationId },
      });
      expect(response.statusCode).toBe(200);
      return response.json<{ outcome: string; precondition: string }>();
    };
    const mutate = (input: OnlineMutationRequest) =>
      app.inject({
        method: 'POST',
        url: '/v1/streams/default/mutations',
        headers,
        payload: input,
      });

    // Migrated receipts answer exactly as before.
    expect(await resolve('op-applied')).toEqual(appliedResult);
    expect(await resolve('op-sealed')).toEqual(cancelledResult);
    const replay = await mutate(appliedRequest);
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual(appliedResult);
    // A sealed migrated ID stays sealed against a late original.
    const late = await mutate({ ...appliedRequest, operationId: 'op-sealed' });
    expect(late.statusCode).toBe(200);
    expect(late.json()).toEqual(cancelledResult);

    // A receipt of an agent actor with the same ID neither answers nor
    // blocks the app (ADR-28 §4).
    const raw = new Database(path);
    try {
      raw
        .prepare(
          `INSERT INTO agent_tokens (id, user_id, name, token_hash, scopes, all_streams, auth_generation, created_at)
           VALUES ('tok_a', 'owner', 'Agent', 'hash-a', '["read"]', 1, 1, '2026-01-01T00:00:00.000Z')`,
        )
        .run();
      raw
        .prepare(
          `INSERT INTO online_results (user_id, stream_id, actor_key, token_id, operation_id, result_json)
           VALUES ('owner', 'default', 'tok_a', 'tok_a', ?, ?)`,
        )
        .run(
          'agent-only',
          JSON.stringify({ ...cancelledResult, operationId: 'agent-only' }),
        );
    } finally {
      raw.close();
    }
    const entries = await app.inject({
      method: 'GET',
      url: '/v1/streams/default/entries',
      headers: { cookie: headers.cookie },
    });
    const precondition = entries.json<{ precondition: string }>().precondition;
    const fresh = await mutate({
      operationId: 'agent-only',
      precondition,
      command: {
        kind: 'create',
        type: 'item',
        content: { text: 'second item', checked: true },
      },
    });
    expect(fresh.statusCode).toBe(200);
    expect(fresh.json<{ outcome: string }>().outcome).toBe('applied');
    // The app's own seal of a new ID creates an app row, not the agent one.
    expect((await resolve('only-app-seal')).outcome).toBe('cancelled');
    const rows = readReceipts(path) as {
      operation_id: string;
      actor_key: string;
      token_id: string | null;
      command_kind: string | null;
      created_at: string | null;
    }[];
    expect(
      rows
        .filter((row) =>
          ['agent-only', 'only-app-seal'].includes(row.operation_id),
        )
        .map((row) => [
          row.operation_id,
          row.actor_key,
          row.token_id,
          row.command_kind,
          typeof row.created_at,
        ]),
    ).toEqual([
      ['agent-only', '', null, 'create', 'string'],
      ['agent-only', 'tok_a', 'tok_a', null, 'object'],
      ['only-app-seal', '', null, 'resolve', 'string'],
    ]);
  });

  it('lets an app edit clear changed_by_token_id but keep created_by_token_id', async () => {
    const { path, sessionToken } = schemaThreeDatabase();
    openStorage({ databasePath: path }).close();
    const raw = new Database(path);
    try {
      raw
        .prepare(
          `INSERT INTO agent_tokens (id, user_id, name, token_hash, scopes, all_streams, auth_generation, created_at)
           VALUES ('tok_a', 'owner', 'Agent', 'hash-a', '["read"]', 1, 1, '2026-01-01T00:00:00.000Z')`,
        )
        .run();
      raw
        .prepare(
          "UPDATE entries SET created_by_token_id = 'tok_a', changed_by_token_id = 'tok_a' WHERE id = 'entry'",
        )
        .run();
    } finally {
      raw.close();
    }
    const app = buildApp({ storage: openStorage({ databasePath: path }) });
    cleanups.push(() => app.close());
    const cookie = `dream_stream_session=${sessionToken}; dream_stream_csrf=csrf-fixture`;
    const entries = await app.inject({
      method: 'GET',
      url: '/v1/streams/default/entries',
      headers: { cookie },
    });
    const response = await app.inject({
      method: 'POST',
      url: '/v1/streams/default/mutations',
      headers: { origin, cookie, 'x-dream-stream-csrf': 'csrf-fixture' },
      payload: {
        operationId: 'op-edit',
        precondition: entries.json<{ precondition: string }>().precondition,
        command: {
          kind: 'edit',
          entryId: 'entry',
          type: 'item',
          content: { text: 'fixture item', checked: true },
        },
      },
    });
    expect(response.statusCode).toBe(200);
    const db = new Database(path, { readonly: true });
    try {
      expect(
        db
          .prepare(
            "SELECT created_by_token_id, changed_by_token_id FROM entries WHERE id = 'entry'",
          )
          .get(),
      ).toEqual({ created_by_token_id: 'tok_a', changed_by_token_id: null });
    } finally {
      db.close();
    }
  });
});
