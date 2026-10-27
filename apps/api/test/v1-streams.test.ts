import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { buildApp } from '../src/app.js';
import { openStorage } from '../src/storage/index.js';

it('lists only the authenticated account streams and rejects a revoked session', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-v1-'));
  const storage = openStorage({ databasePath: join(directory, 'test.sqlite') });
  const app = buildApp({ storage });
  const origin = 'https://dream-stream.invalid';
  try {
    for (const username of ['AccountA', 'AccountB']) {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/auth/register',
        headers: { origin },
        payload: { username, password: 'test password' },
      });
      expect(response.statusCode).toBe(201);
    }
    const login = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: { origin },
      payload: { username: 'AccountA', password: 'test password' },
    });
    expect(login.statusCode).toBe(200);
    const cookies = login.cookies
      .map(({ name, value }) => `${name}=${value}`)
      .join('; ');
    const csrf = login.cookies.find(
      ({ name }) => name === 'dream_stream_csrf',
    )?.value;
    const list = await app.inject({
      method: 'GET',
      url: '/v1/streams',
      headers: { cookie: cookies },
    });
    expect(list.statusCode).toBe(200);
    const body = list.json<{ streams: { streamId: string }[] }>();
    const account = login.json<{ defaultStreamId: string }>();
    expect(body.streams.map((stream) => stream.streamId)).toEqual([
      account.defaultStreamId,
    ]);
    expect(
      (await app.inject({ method: 'GET', url: '/v1/streams' })).statusCode,
    ).toBe(401);
    const logout = await app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: { origin, cookie: cookies, 'x-dream-stream-csrf': csrf! },
      payload: {},
    });
    expect(logout.statusCode).toBe(200);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/v1/streams',
          headers: { cookie: cookies },
        })
      ).statusCode,
    ).toBe(401);
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('lists editor and viewer memberships without exposing non-member streams', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-members-'));
  const databasePath = join(directory, 'test.sqlite');
  const storage = openStorage({ databasePath });
  const app = buildApp({ storage });
  const origin = 'https://dream-stream.invalid';
  try {
    for (const username of ['MemberA', 'MemberB', 'MemberC', 'MemberD']) {
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/auth/register',
            headers: { origin },
            payload: { username, password: 'test password' },
          })
        ).statusCode,
      ).toBe(201);
    }
    const db = new Database(databasePath);
    try {
      const users = db
        .prepare('SELECT id, username, standard_stream_id FROM users')
        .all() as {
        id: string;
        username: string;
        standard_stream_id: string;
      }[];
      const a = users.find((u) => u.username === 'MemberA')!;
      const b = users.find((u) => u.username === 'MemberB')!;
      const c = users.find((u) => u.username === 'MemberC')!;
      const d = users.find((u) => u.username === 'MemberD')!;
      const insert = db.prepare(
        'INSERT INTO stream_members (stream_id, user_id, role, created_at) VALUES (?, ?, ?, ?)',
      );
      db.prepare(
        'UPDATE streams SET revision = CAST(? AS INTEGER) WHERE id = ?',
      ).run('9007199254740993', a.standard_stream_id);
      insert.run(b.standard_stream_id, a.id, 'editor', '2026-01-01');
      insert.run(c.standard_stream_id, a.id, 'viewer', '2026-01-01');
      const login = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        headers: { origin },
        payload: { username: 'MemberA', password: 'test password' },
      });
      expect(login.statusCode).toBe(200);
      const cookie = login.cookies
        .map(({ name, value }) => `${name}=${value}`)
        .join('; ');
      const response = await app.inject({
        method: 'GET',
        url: '/v1/streams',
        headers: { cookie },
      });
      expect(response.statusCode).toBe(200);
      const streams = response.json<{
        streams: { streamId: string; role: string; revision: string }[];
      }>().streams;
      expect(streams.map(({ streamId, role }) => ({ streamId, role }))).toEqual(
        expect.arrayContaining([
          { streamId: a.standard_stream_id, role: 'owner' },
          { streamId: b.standard_stream_id, role: 'editor' },
          { streamId: c.standard_stream_id, role: 'viewer' },
        ]),
      );
      expect(
        streams.some(({ streamId }) => streamId === d.standard_stream_id),
      ).toBe(false);
      expect(streams).toHaveLength(3);
      expect(
        streams.find((stream) => stream.streamId === a.standard_stream_id)
          ?.revision,
      ).toBe('9007199254740993');
    } finally {
      db.close();
    }
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('reads live entries only for a current stream member', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-entries-'));
  const databasePath = join(directory, 'test.sqlite');
  const storage = openStorage({ databasePath });
  const app = buildApp({ storage });
  const origin = 'https://dream-stream.invalid';
  try {
    for (const username of ['ReaderA', 'ReaderB']) {
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/auth/register',
            headers: { origin },
            payload: { username, password: 'test password' },
          })
        ).statusCode,
      ).toBe(201);
    }
    const login = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: { origin },
      payload: { username: 'ReaderA', password: 'test password' },
    });
    const cookie = login.cookies
      .map(({ name, value }) => `${name}=${value}`)
      .join('; ');
    const db = new Database(databasePath);
    try {
      const a = db
        .prepare('SELECT id, standard_stream_id FROM users WHERE username = ?')
        .get('ReaderA') as { id: string; standard_stream_id: string };
      const b = db
        .prepare('SELECT id, standard_stream_id FROM users WHERE username = ?')
        .get('ReaderB') as { id: string; standard_stream_id: string };
      const insert = db.prepare(
        'INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, is_deleted, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      insert.run(
        'item-1',
        a.standard_stream_id,
        'item',
        '2026-01-01',
        a.id,
        'Item',
        1,
        0,
        null,
      );
      insert.run(
        'heading-1',
        a.standard_stream_id,
        'heading',
        '2026-01-02',
        a.id,
        'Heading',
        null,
        0,
        null,
      );
      insert.run(
        'deleted-1',
        a.standard_stream_id,
        'item',
        '2026-01-03',
        a.id,
        'Deleted',
        0,
        1,
        '2026-01-04',
      );
      db.prepare('UPDATE streams SET active_order_json = ? WHERE id = ?').run(
        JSON.stringify(['heading-1', 'item-1']),
        a.standard_stream_id,
      );
      const url = `/v1/streams/${a.standard_stream_id}/entries`;
      const result = await app.inject({
        method: 'GET',
        url,
        headers: { cookie },
      });
      expect(result.statusCode).toBe(200);
      expect(result.json()).toEqual({
        precondition: expect.any(String) as unknown,
        revision: '0',
        orderRevision: '0',
        order: ['heading-1', 'item-1'],
        entries: [
          {
            entryId: 'heading-1',
            streamId: a.standard_stream_id,
            type: 'heading',
            createdAt: '2026-01-02',
            content: { text: 'Heading' },
          },
          {
            entryId: 'item-1',
            streamId: a.standard_stream_id,
            type: 'item',
            createdAt: '2026-01-01',
            content: { text: 'Item', checked: true },
          },
        ],
      });
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/v1/streams/${b.standard_stream_id}/entries`,
            headers: { cookie },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/v1/streams/missing/entries',
            headers: { cookie },
          })
        ).statusCode,
      ).toBe(403);
      expect(result.headers['cache-control']).toBe('no-store');
      expect(
        (
          await app.inject({
            method: 'GET',
            url,
            headers: { cookie: 'dream_stream_session=invalid' },
          })
        ).statusCode,
      ).toBe(401);
      db.prepare('UPDATE streams SET active_order_json = ? WHERE id = ?').run(
        '["missing"]',
        a.standard_stream_id,
      );
      const corrupt = await app.inject({
        method: 'GET',
        url,
        headers: { cookie },
      });
      expect(corrupt.statusCode).toBe(500);
      expect(corrupt.json()).toEqual({
        error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' },
      });
      db.prepare('UPDATE streams SET active_order_json = ? WHERE id = ?').run(
        JSON.stringify(['heading-1', 'item-1']),
        a.standard_stream_id,
      );

      db.prepare(
        'INSERT INTO stream_members (stream_id, user_id, role, created_at) VALUES (?, ?, ?, ?)',
      ).run(b.standard_stream_id, a.id, 'viewer', '2026-01-01');
      const sharedUrl = `/v1/streams/${b.standard_stream_id}/entries`;
      expect(
        (
          await app.inject({
            method: 'GET',
            url: sharedUrl,
            headers: { cookie },
          })
        ).json(),
      ).toEqual({
        precondition: expect.any(String) as unknown,
        revision: '0',
        orderRevision: '0',
        order: [],
        entries: [],
      });
      db.prepare(
        'UPDATE stream_members SET role = ? WHERE stream_id = ? AND user_id = ?',
      ).run('editor', b.standard_stream_id, a.id);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: sharedUrl,
            headers: { cookie },
          })
        ).statusCode,
      ).toBe(200);
      db.prepare(
        'DELETE FROM stream_members WHERE stream_id = ? AND user_id = ?',
      ).run(b.standard_stream_id, a.id);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: sharedUrl,
            headers: { cookie },
          })
        ).statusCode,
      ).toBe(403);
      db.prepare('UPDATE sessions SET expires_at = ? WHERE user_id = ?').run(
        '2000-01-01T00:00:00.000Z',
        a.id,
      );
      expect(
        (await app.inject({ method: 'GET', url, headers: { cookie } }))
          .statusCode,
      ).toBe(401);
      db.prepare('UPDATE sessions SET expires_at = ? WHERE user_id = ?').run(
        '2999-01-01T00:00:00.000Z',
        a.id,
      );
      db.prepare(
        'UPDATE users SET auth_generation = auth_generation + 1 WHERE id = ?',
      ).run(a.id);
      expect(
        (await app.inject({ method: 'GET', url, headers: { cookie } }))
          .statusCode,
      ).toBe(401);
    } finally {
      db.close();
    }
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
