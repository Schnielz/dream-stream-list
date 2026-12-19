import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { DEFAULT_MIGRATIONS, openStorage } from '../src/storage/index.js';
import type {
  StreamEntriesResponse,
  StreamSummary,
} from '@dream-stream/contracts';

const origin = 'https://dream-stream.invalid';
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

it('migrates populated schema two without changing stream identity, entries or receipts', () => {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-migration-s1-'));
  const path = join(directory, 'data.sqlite');
  try {
    const old = openStorage({
      databasePath: path,
      migrations: DEFAULT_MIGRATIONS.slice(0, 2),
    });
    old.close();
    const before = new Database(path);
    try {
      before.exec(
        "BEGIN; INSERT INTO users VALUES ('owner', 'Owner', 'owner', 'fixture-hash', 1, 'default', '2026-01-01'); INSERT INTO streams (id, creator_user_id, revision, order_revision, active_order_json, created_at, precondition) VALUES ('default', 'owner', 0, 0, '[]', '2026-01-01', 'old-token'); INSERT INTO stream_members VALUES ('default', 'owner', 'owner', '2026-01-01'); COMMIT;",
      );
      before
        .prepare(
          "INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed) VALUES ('entry', 'default', 'item', '2026-01-01', 'owner', 'fixture', 0)",
        )
        .run();
      before
        .prepare(
          "UPDATE streams SET revision = 1, order_revision = 1, active_order_json = '[\"entry\"]' WHERE id = 'default'",
        )
        .run();
      before
        .prepare(
          "INSERT INTO online_results (user_id, stream_id, operation_id, request_digest, result_json) VALUES ('owner', 'default', 'op', 'digest', '{}')",
        )
        .run();
    } finally {
      before.close();
    }
    const upgraded = openStorage({ databasePath: path });
    expect(upgraded.schemaVersion).toBe(14);
    upgraded.close();
    const db = new Database(path);
    try {
      expect(
        db
          .prepare(
            'SELECT id, name, revision, order_revision, active_order_json FROM streams',
          )
          .all(),
      ).toEqual([
        {
          id: 'default',
          name: 'Standardstream',
          revision: 1,
          order_revision: 1,
          active_order_json: '["entry"]',
        },
      ]);
      expect(
        db.prepare('SELECT id, stream_id, text_content FROM entries').all(),
      ).toEqual([
        { id: 'entry', stream_id: 'default', text_content: 'fixture' },
      ]);
      expect(
        db.prepare('SELECT operation_id FROM online_results').all(),
      ).toEqual([{ operation_id: 'op' }]);
      expect(db.prepare('SELECT standard_stream_id FROM users').get()).toEqual({
        standard_stream_id: 'default',
      });
      expect(db.pragma('foreign_key_check')).toEqual([]);
    } finally {
      db.close();
    }
    const reopened = openStorage({ databasePath: path });
    expect(reopened.schemaVersion).toBe(14);
    reopened.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-mvp-s1-'));
  const path = join(directory, 'data.sqlite');
  const app = buildApp({ storage: openStorage({ databasePath: path }) });
  cleanups.push(async () => {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const login = async (username: string) => {
    const payload = { username, password: 'fixture password' };
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/auth/register',
          headers: { origin },
          payload,
        })
      ).statusCode,
    ).toBe(201);
    const response = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: { origin },
      payload,
    });
    expect(response.statusCode).toBe(200);
    const cookie = response.cookies
      .map((c) => `${c.name}=${c.value}`)
      .join('; ');
    const csrf = response.cookies.find(
      (c) => c.name === 'dream_stream_csrf',
    )!.value;
    return {
      headers: { origin, cookie, 'x-dream-stream-csrf': csrf },
      defaultId: response.json<{ defaultStreamId: string }>().defaultStreamId,
    };
  };
  return { app, path, login };
}

it('creates owned named streams atomically and preserves default identity, entries and per-stream revisions after restart', async () => {
  const { app, path, login } = fixture();
  const a = await login('S1AccountA');
  const b = await login('S1AccountB');
  const read = (streamId: string) =>
    app.inject({
      method: 'GET',
      url: `/v1/streams/${streamId}/entries`,
      headers: a.headers,
    });
  const mutate = async (streamId: string, text: string) =>
    app.inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/mutations`,
      headers: a.headers,
      payload: {
        operationId: randomUUID(),
        precondition: (await read(streamId)).json<StreamEntriesResponse>()
          .precondition,
        command: {
          kind: 'create',
          type: 'item',
          content: { text, checked: false },
        },
      },
    });
  expect((await mutate(a.defaultId, 'Default fixture')).statusCode).toBe(200);
  const before = (await read(a.defaultId)).json<StreamEntriesResponse>();
  const created = await app.inject({
    method: 'POST',
    url: '/v1/streams',
    headers: a.headers,
    payload: { name: 'Filme & Serien' },
  });
  expect(created.statusCode).toBe(201);
  expect(created.headers['cache-control']).toBe('no-store');
  const stream = created.json<{ stream: StreamSummary }>().stream;
  expect(stream.streamId).toMatch(/^stream-/);
  expect(Number.isNaN(Date.parse(stream.createdAt))).toBe(false);
  expect(stream).toEqual({
    streamId: stream.streamId,
    name: 'Filme & Serien',
    createdAt: stream.createdAt,
    lastActivityAt: stream.createdAt,
    role: 'owner',
    revision: '0',
    orderRevision: '0',
  });
  expect(stream.streamId).not.toBe(a.defaultId);
  expect((await mutate(stream.streamId, 'Other fixture')).statusCode).toBe(200);
  expect((await read(a.defaultId)).json<StreamEntriesResponse>()).toEqual(
    before,
  );
  const second = (await read(stream.streamId)).json<StreamEntriesResponse>();
  expect(second.entries).toMatchObject([
    { streamId: stream.streamId, content: { text: 'Other fixture' } },
  ]);
  expect(second.revision).toBe('1');
  expect(second.orderRevision).toBe('1');
  const list = await app.inject({
    method: 'GET',
    url: '/v1/streams',
    headers: a.headers,
  });
  const listed = list.json<{ streams: StreamSummary[] }>().streams;
  expect(Number.isNaN(Date.parse(listed[0]!.createdAt))).toBe(false);
  // #283 part 1: both streams got an entry after creation, so activity moved.
  expect(listed[0]!.lastActivityAt > listed[0]!.createdAt).toBe(true);
  expect(listed[1]!.lastActivityAt > listed[1]!.createdAt).toBe(true);
  expect(listed).toEqual([
    {
      streamId: a.defaultId,
      name: 'Standardstream',
      createdAt: listed[0]!.createdAt,
      // #283 part 1: the default's mutated entry is newer than the stream.
      lastActivityAt: listed[0]!.lastActivityAt,
      role: 'owner',
      revision: '1',
      orderRevision: '1',
    },
    {
      ...stream,
      lastActivityAt: listed[1]!.lastActivityAt,
      revision: '1',
      orderRevision: '1',
    },
  ]);
  const otherList = await app.inject({
    method: 'GET',
    url: '/v1/streams',
    headers: b.headers,
  });
  expect(
    otherList
      .json<{ streams: StreamSummary[] }>()
      .streams.map((s) => s.streamId),
  ).toEqual([b.defaultId]);
  await app.close();
  const restarted = buildApp({ storage: openStorage({ databasePath: path }) });
  cleanups.push(() => restarted.close());
  expect(
    (
      await restarted.inject({
        method: 'GET',
        url: '/v1/streams',
        headers: a.headers,
      })
    )
      .json<{ streams: StreamSummary[] }>()
      .streams.map((s) => [s.streamId, s.name]),
  ).toEqual([
    [a.defaultId, 'Standardstream'],
    [stream.streamId, 'Filme & Serien'],
  ]);
  const restoredDefault = (
    await restarted.inject({
      method: 'GET',
      url: `/v1/streams/${a.defaultId}/entries`,
      headers: a.headers,
    })
  ).json<StreamEntriesResponse>();
  expect(restoredDefault.entries).toEqual(before.entries);
  expect(restoredDefault.precondition).not.toBe(before.precondition);
  const restoredSecond = (
    await restarted.inject({
      method: 'GET',
      url: `/v1/streams/${stream.streamId}/entries`,
      headers: a.headers,
    })
  ).json<StreamEntriesResponse>();
  expect(restoredSecond.entries).toEqual(second.entries);
  expect(restoredSecond.precondition).not.toBe(second.precondition);
});

it('rejects malformed, unauthenticated, CSRF, cross-origin and stale sessions without inserting a stream or member', async () => {
  const { app, path, login } = fixture();
  const a = await login('S1Guard');
  const post = (
    headers: Record<string, string>,
    payload: object = { name: 'Guarded' },
  ) => app.inject({ method: 'POST', url: '/v1/streams', headers, payload });
  for (const name of [
    '',
    '  ',
    ' leading',
    'trailing ',
    'a\nb',
    'a\u0000b',
    'a\u007fb',
    'a\u0080b',
    'a\u009fb',
    'a\u0080',
    '\u009f',
    'x'.repeat(81),
  ]) {
    const response = await post(a.headers, { name });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: { code: 'INVALID_REQUEST' },
    });
  }
  expect(
    (await post(a.headers, { name: 'Valid', ownerUserId: 'other' })).statusCode,
  ).toBe(400);
  expect((await post({ origin })).statusCode).toBe(403);
  expect((await post({ ...a.headers, cookie: '' })).statusCode).toBe(403);
  expect(
    (
      await post({
        ...a.headers,
        cookie: `dream_stream_csrf=${a.headers['x-dream-stream-csrf']}`,
      })
    ).statusCode,
  ).toBe(401);
  expect(
    (await post({ ...a.headers, 'x-dream-stream-csrf': 'bad' })).statusCode,
  ).toBe(403);
  expect(
    (await post({ ...a.headers, origin: 'https://attacker.invalid' }))
      .statusCode,
  ).toBe(403);
  const db = new Database(path);
  try {
    expect(db.prepare('SELECT COUNT(*) AS count FROM streams').get()).toEqual({
      count: 1,
    });
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM stream_members').get(),
    ).toEqual({ count: 1 });
    db.prepare('UPDATE users SET auth_generation = auth_generation + 1').run();
    expect((await post(a.headers)).statusCode).toBe(401);
    expect(db.prepare('SELECT COUNT(*) AS count FROM streams').get()).toEqual({
      count: 1,
    });
  } finally {
    db.close();
  }
});

it('rejects cross-account reads, mutations, resolution and cross-stream entry/undo writes without partial changes', async () => {
  const { app, path, login } = fixture();
  const a = await login('S1IsolationA');
  const b = await login('S1IsolationB');
  const created = await app.inject({
    method: 'POST',
    url: '/v1/streams',
    headers: a.headers,
    payload: { name: 'Private' },
  });
  const streamId = created.json<{ stream: StreamSummary }>().stream.streamId;
  const page = async (stream: string) =>
    (
      await app.inject({
        method: 'GET',
        url: `/v1/streams/${stream}/entries`,
        headers: a.headers,
      })
    ).json<StreamEntriesResponse>();
  const command = (
    precondition: string,
    cmd: object,
    operationId = randomUUID(),
  ) => ({ precondition, command: cmd, operationId });
  const write = (stream: string, payload: object, headers = a.headers) =>
    app.inject({
      method: 'POST',
      url: `/v1/streams/${stream}/mutations`,
      headers,
      payload,
    });
  const start = await page(streamId);
  const op = randomUUID();
  expect(
    (
      await write(
        streamId,
        command(
          start.precondition,
          {
            kind: 'create',
            type: 'item',
            content: { text: 'Owned item', checked: false },
          },
          op,
        ),
      )
    ).statusCode,
  ).toBe(200);
  const after = await page(streamId);
  const entryId = after.entries[0]!.entryId;
  const defaultBefore = await page(a.defaultId);
  // Operation IDs and receipts are scoped by both account and stream.
  const sameIdOnDefault = await write(
    a.defaultId,
    command(
      defaultBefore.precondition,
      { kind: 'create', type: 'heading', content: { text: 'Default only' } },
      op,
    ),
  );
  expect(sameIdOnDefault.statusCode).toBe(200);
  const defaultAfter = await page(a.defaultId);
  const resolved = await app.inject({
    method: 'POST',
    url: `/v1/streams/${streamId}/mutations/resolve`,
    headers: a.headers,
    payload: { operationId: op },
  });
  expect(resolved.statusCode).toBe(200);
  expect(resolved.json()).not.toEqual(sameIdOnDefault.json());
  for (const forbidden of [streamId, a.defaultId]) {
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/v1/streams/${forbidden}/entries`,
          headers: b.headers,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await write(
          forbidden,
          command(
            after.precondition,
            { kind: 'create', type: 'heading', content: { text: 'No' } },
            op,
          ),
          b.headers,
        )
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/streams/${forbidden}/mutations/resolve`,
          headers: b.headers,
          payload: { operationId: op },
        })
      ).statusCode,
    ).toBe(403);
  }
  expect(
    (
      await write(
        a.defaultId,
        command(defaultAfter.precondition, {
          kind: 'edit',
          entryId,
          type: 'item',
          content: { text: 'Wrong stream', checked: true },
        }),
      )
    ).statusCode,
  ).toBe(409);
  expect(
    (
      await write(
        a.defaultId,
        command(defaultAfter.precondition, {
          kind: 'reorder',
          order: [entryId],
        }),
      )
    ).statusCode,
  ).toBe(409);
  expect(
    (
      await write(
        a.defaultId,
        command(defaultAfter.precondition, {
          kind: 'deleteMany',
          entryIds: [entryId],
        }),
      )
    ).statusCode,
  ).toBe(409);
  expect(
    (
      await write(
        a.defaultId,
        command(after.precondition, {
          kind: 'create',
          type: 'heading',
          content: { text: 'Stale wrong token' },
        }),
      )
    ).statusCode,
  ).toBe(409);
  const deleted = await write(
    streamId,
    command(after.precondition, { kind: 'delete', entryId }, randomUUID()),
  );
  expect(deleted.statusCode).toBe(200);
  expect(
    (
      await write(
        a.defaultId,
        command(defaultAfter.precondition, {
          kind: 'undo',
          deleteOperationId: deleted.json<{ operationId: string }>()
            .operationId,
        }),
      )
    ).statusCode,
  ).toBe(409);
  expect(await page(a.defaultId)).toEqual(defaultAfter);
  const db = new Database(path, { readonly: true });
  try {
    expect(
      db.prepare('SELECT stream_id FROM entries WHERE id = ?').get(entryId),
    ).toEqual({ stream_id: streamId });
    expect(
      db
        .prepare(
          'SELECT COUNT(*) AS count FROM online_results WHERE stream_id = ?',
        )
        .get(a.defaultId),
    ).toEqual({ count: 1 });
  } finally {
    db.close();
  }
});
