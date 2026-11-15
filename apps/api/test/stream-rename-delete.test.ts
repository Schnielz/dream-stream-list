import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { InjectOptions } from 'fastify';
import { afterEach, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { openStorage } from '../src/storage/index.js';
import type {
  StreamEntriesResponse,
  StreamSummary,
} from '@dream-stream/contracts';

const origin = 'https://dream-stream.invalid';
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-s1-manage-'));
  const path = join(directory, 'data.sqlite');
  let app = buildApp({ storage: openStorage({ databasePath: path }) });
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
  type Account = Awaited<ReturnType<typeof login>>;
  const create = async (account: Account, name: string) => {
    const response = await app.inject({
      method: 'POST',
      url: '/v1/streams',
      headers: account.headers,
      payload: { name },
    });
    expect(response.statusCode).toBe(201);
    return response.json<{ stream: StreamSummary }>().stream;
  };
  const list = async (account: Account) =>
    (
      await app.inject({
        method: 'GET',
        url: '/v1/streams',
        headers: account.headers,
      })
    ).json<{ streams: StreamSummary[] }>().streams;
  const read = (account: Account, streamId: string) =>
    app.inject({
      method: 'GET',
      url: `/v1/streams/${streamId}/entries`,
      headers: account.headers,
    });
  const precondition = async (account: Account, streamId: string) =>
    (await read(account, streamId)).json<StreamEntriesResponse>().precondition;
  const rename = (account: Account, streamId: string, name: string) =>
    app.inject({
      method: 'PATCH',
      url: `/v1/streams/${streamId}`,
      headers: account.headers,
      payload: { name },
    });
  const remove = (account: Account, streamId: string, token: string) =>
    app.inject({
      method: 'DELETE',
      url: `/v1/streams/${streamId}`,
      headers: account.headers,
      payload: { precondition: token },
    });
  const addEntry = (account: Account, streamId: string, token: string) =>
    app.inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/mutations`,
      headers: account.headers,
      payload: {
        operationId: randomUUID(),
        precondition: token,
        command: {
          kind: 'create',
          type: 'item',
          content: { text: 'Fixture', checked: false },
        },
      },
    });
  const resolve = (account: Account, streamId: string) =>
    app.inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/mutations/resolve`,
      headers: account.headers,
      payload: { operationId: randomUUID() },
    });
  const inject = (options: InjectOptions) => app.inject(options);
  const restart = async () => {
    await app.close();
    app = buildApp({ storage: openStorage({ databasePath: path }) });
  };
  return {
    path,
    login,
    create,
    list,
    read,
    precondition,
    rename,
    remove,
    addEntry,
    resolve,
    inject,
    restart,
  };
}

it('renames only owned live streams and keeps entry preconditions unchanged', async () => {
  const f = fixture();
  const a = await f.login('RenameOwnerA');
  const b = await f.login('RenameOtherB');
  const stream = await f.create(a, 'Einkauf');
  const token = await f.precondition(a, stream.streamId);

  const renamed = await f.rename(a, stream.streamId, 'Wocheneinkauf');
  expect(renamed.statusCode).toBe(200);
  expect(renamed.headers['cache-control']).toBe('no-store');
  expect(renamed.json<{ stream: StreamSummary }>().stream).toEqual({
    ...stream,
    name: 'Wocheneinkauf',
  });
  expect(await f.precondition(a, stream.streamId)).toBe(token);
  expect((await f.rename(a, a.defaultId, 'Alltag')).statusCode).toBe(200);

  expect((await f.rename(a, stream.streamId, ' Leer')).statusCode).toBe(400);
  expect((await f.rename(b, stream.streamId, 'Fremd')).statusCode).toBe(403);
  const noCsrf = await f.rename(
    { ...a, headers: { ...a.headers, 'x-dream-stream-csrf': 'wrong' } },
    stream.streamId,
    'Ohne CSRF',
  );
  expect(noCsrf.statusCode).toBe(403);

  await f.restart();
  expect((await f.list(a)).map((s) => s.name)).toEqual([
    'Alltag',
    'Wocheneinkauf',
  ]);
});

it('deletes a confirmed stream only with the current precondition and never the standard stream', async () => {
  const f = fixture();
  const a = await f.login('DeleteOwnerA');
  const b = await f.login('DeleteOtherB');
  const stream = await f.create(a, 'Urlaub');
  const confirmed = await f.precondition(a, stream.streamId);
  expect((await f.addEntry(a, stream.streamId, confirmed)).statusCode).toBe(
    200,
  );

  // The user confirmed an older state: a change since then requires a new confirmation.
  const stale = await f.remove(a, stream.streamId, confirmed);
  expect(stale.statusCode).toBe(409);
  expect(stale.json<{ error: { code: string } }>().error.code).toBe('CONFLICT');
  expect((await f.list(a)).map((s) => s.streamId)).toContain(stream.streamId);

  const standard = await f.remove(
    a,
    a.defaultId,
    await f.precondition(a, a.defaultId),
  );
  expect(standard.statusCode).toBe(409);
  expect((await f.list(a)).map((s) => s.streamId)).toContain(a.defaultId);

  const current = await f.precondition(a, stream.streamId);
  expect((await f.remove(b, stream.streamId, current)).statusCode).toBe(403);

  const deleted = await f.remove(a, stream.streamId, current);
  expect(deleted.statusCode).toBe(200);
  expect(deleted.json()).toEqual({ deleted: true, streamId: stream.streamId });
  expect((await f.list(a)).map((s) => s.streamId)).toEqual([a.defaultId]);
  expect((await f.read(a, stream.streamId)).statusCode).toBe(403);
  // An in-flight entry write that read the stream before deletion changes nothing.
  expect((await f.addEntry(a, stream.streamId, current)).statusCode).toBe(403);
  expect((await f.remove(a, stream.streamId, current)).statusCode).toBe(403);
  expect((await f.rename(a, stream.streamId, 'Zurück')).statusCode).toBe(403);
  expect((await f.resolve(a, stream.streamId)).statusCode).toBe(403);

  await f.restart();
  expect((await f.list(a)).map((s) => s.streamId)).toEqual([a.defaultId]);
  const db = new Database(f.path, { readonly: true });
  try {
    expect(
      db
        .prepare(
          'SELECT count(*) AS entries FROM entries WHERE stream_id = ? AND is_deleted = 0',
        )
        .get(stream.streamId),
    ).toEqual({ entries: 1 });
    expect(db.pragma('foreign_key_check')).toEqual([]);
  } finally {
    db.close();
  }
});

it('rejects rename and delete by non-owner members', async () => {
  const f = fixture();
  const a = await f.login('MemberOwnerA');
  const editor = await f.login('MemberEditorB');
  const stream = await f.create(a, 'Gemeinsam');
  const db = new Database(f.path);
  try {
    db.prepare(
      "INSERT INTO stream_members (stream_id, user_id, role, created_at) SELECT ?, id, 'editor', '2026-01-01' FROM users WHERE username_normalized = ?",
    ).run(stream.streamId, 'membereditorb');
  } finally {
    db.close();
  }
  const token = await f.precondition(editor, stream.streamId);
  expect((await f.rename(editor, stream.streamId, 'Fremd')).statusCode).toBe(
    403,
  );
  expect((await f.remove(editor, stream.streamId, token)).statusCode).toBe(403);
  expect((await f.list(a)).map((s) => s.name)).toContain('Gemeinsam');
});

it('rejects malformed deletes and foreign origins without changing the stream', async () => {
  const f = fixture();
  const a = await f.login('MalformedOwnerA');
  const stream = await f.create(a, 'Bleibt');
  const token = await f.precondition(a, stream.streamId);
  const missing = await f.inject({
    method: 'DELETE',
    url: `/v1/streams/${stream.streamId}`,
    headers: a.headers,
    payload: {},
  });
  expect(missing.statusCode).toBe(400);
  const foreignHeaders = { ...a.headers, origin: 'https://evil.invalid' };
  for (const request of [
    { method: 'DELETE' as const, payload: { precondition: token } },
    { method: 'PATCH' as const, payload: { name: 'Fremd' } },
  ]) {
    const response = await f.inject({
      ...request,
      url: `/v1/streams/${stream.streamId}`,
      headers: foreignHeaders,
    });
    expect(response.statusCode).toBe(403);
  }
  expect((await f.list(a)).find((s) => s.streamId === stream.streamId)).toEqual(
    stream,
  );
});

it('hides a deleted stream from other members and never deletes any standard stream', async () => {
  const f = fixture();
  const a = await f.login('CoOwnerA');
  const b = await f.login('CoOwnerB');
  const shared = await f.create(a, 'Geteilt');
  const db = new Database(f.path);
  try {
    // Schema 6 allows exactly one owner per stream (ADR-30 §1): a second
    // owner row is rejected, so A takes over B's standard stream as owner.
    const add = db.prepare(
      "INSERT INTO stream_members (stream_id, user_id, role, created_at) SELECT ?, id, ?, '2026-01-01' FROM users WHERE username_normalized = ?",
    );
    add.run(shared.streamId, 'editor', 'coownerb');
    expect(() => add.run(b.defaultId, 'owner', 'coownera')).toThrow(/UNIQUE/u);
    db.prepare(
      "UPDATE stream_members SET role = 'editor' WHERE stream_id = ?",
    ).run(b.defaultId);
    add.run(b.defaultId, 'owner', 'coownera');
  } finally {
    db.close();
  }
  const foreignStandard = await f.remove(
    a,
    b.defaultId,
    await f.precondition(a, b.defaultId),
  );
  expect(foreignStandard.statusCode).toBe(409);
  expect((await f.list(b)).map((s) => s.streamId)).toContain(b.defaultId);

  expect(
    (
      await f.remove(
        a,
        shared.streamId,
        await f.precondition(a, shared.streamId),
      )
    ).statusCode,
  ).toBe(200);
  expect((await f.list(b)).map((s) => s.streamId)).not.toContain(
    shared.streamId,
  );
  expect((await f.read(b, shared.streamId)).statusCode).toBe(403);
});
