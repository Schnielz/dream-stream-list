import { describe, expect, it } from 'vitest';
import type {
  FolderState,
  PinnedStreamsResponse,
} from '@dream-stream/contracts';
import { password, validator } from './agent-fixture.js';
import { sharingFixture, type Member } from './sharing-fixture.js';

/**
 * ADR-44 (#391): personal stream pins. Cookie-session-only routes, real
 * temporary SQLite via `Fastify.inject`.
 */
const validList = validator('pinnedStreams.list');

function pinFixture() {
  const f = sharingFixture();
  const get = async (member: Member) => {
    const response = await f.app.inject({
      method: 'GET',
      url: '/v1/pinned-streams',
      headers: { cookie: member.cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const body = response.json<PinnedStreamsResponse>();
    expect(validList(body)).toBe(true);
    return body.streamIds;
  };
  const put = (
    member: Member,
    streamId: string,
    pinned: boolean,
    headers: Record<string, string> = member.headers,
  ) =>
    f.app.inject({
      method: 'PUT',
      url: `/v1/pinned-streams/${streamId}`,
      headers,
      payload: { pinned },
    });
  const set = async (member: Member, streamId: string, pinned: boolean) => {
    const response = await put(member, streamId, pinned);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    return response.json<PinnedStreamsResponse>().streamIds;
  };
  const rowCount = () =>
    f
      .raw()
      .prepare('SELECT count(*) FROM pinned_streams')
      .pluck()
      .get() as number;
  const folderWrite = async (
    member: Member,
    method: 'PUT' | 'DELETE',
    url: string,
    payload: Record<string, unknown>,
  ) => {
    const state = await f.app.inject({
      method: 'GET',
      url: '/v1/folders',
      headers: { cookie: member.cookie },
    });
    const response = await f.app.inject({
      method,
      url,
      headers: member.headers,
      payload: {
        ...payload,
        revision: state.json<FolderState>().revision,
      },
    });
    expect(response.statusCode, response.body).toBe(200);
  };
  const folder = (member: Member, folderId: string) =>
    folderWrite(member, 'PUT', `/v1/folders/${folderId}`, { name: folderId });
  const deleteFolder = (member: Member, folderId: string) =>
    folderWrite(member, 'DELETE', `/v1/folders/${folderId}`, {});
  const assign = (member: Member, streamId: string, folderId: string | null) =>
    folderWrite(member, 'PUT', `/v1/folder-assignments/${streamId}`, {
      folderId,
    });
  const archive = async (
    member: Member,
    streamId: string,
    archived: boolean,
  ) => {
    const response = await f.app.inject({
      method: 'PUT',
      url: `/v1/archived-streams/${streamId}`,
      headers: member.headers,
      payload: { archived },
    });
    expect(response.statusCode, response.body).toBe(200);
  };
  const streams = async (member: Member, count: number, prefix = 'S') => {
    const ids: string[] = [];
    for (let i = 0; i < count; i += 1)
      ids.push(await member.createStream(`${prefix}${i}`));
    return ids;
  };
  const expectLimit = async (member: Member, streamId: string) => {
    const response = await put(member, streamId, true);
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({ error: { code: 'PIN_LIMIT' } });
  };
  return {
    ...f,
    get,
    put,
    set,
    rowCount,
    folder,
    deleteFolder,
    assign,
    archive,
    streams,
    expectLimit,
  };
}

describe('ADR-44 personal stream pins', () => {
  it('pins, repeats and unpins', async () => {
    const f = pinFixture();
    const anna = await f.member('anna');
    const streamId = await anna.createStream('Einkauf');
    expect(await f.get(anna)).toEqual([]);
    expect(await f.set(anna, streamId, true)).toEqual([streamId]);
    expect(await f.set(anna, streamId, true)).toEqual([streamId]);
    expect(await f.get(anna)).toEqual([streamId]);
    expect(await f.set(anna, streamId, false)).toEqual([]);
    expect(await f.set(anna, streamId, false)).toEqual([]);
  });

  it('allows five pins per level and refuses the sixth with PIN_LIMIT', async () => {
    const f = pinFixture();
    const anna = await f.member('anna');
    const top = await f.streams(anna, 6, 'T');
    for (const id of top.slice(0, 5)) await f.set(anna, id, true);
    await f.expectLimit(anna, top[5]!);
    expect(await f.get(anna)).toHaveLength(5);
    // Already pinned stays 200 on a full level.
    expect(await f.set(anna, top[0]!, true)).toHaveLength(5);

    await f.folder(anna, 'folder-1');
    const inside = await f.streams(anna, 6, 'F');
    for (const id of inside) await f.assign(anna, id, 'folder-1');
    for (const id of inside.slice(0, 5)) await f.set(anna, id, true);
    await f.expectLimit(anna, inside[5]!);
    expect(await f.get(anna)).toHaveLength(10);

    await f.set(anna, top[0]!, false);
    expect(await f.set(anna, top[5]!, true)).toHaveLength(10);
  });

  it('keeps pins personal and lets a viewer pin', async () => {
    const f = pinFixture();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const streamId = await f.share(anna, ben);
    f.raw()
      .prepare(
        "UPDATE stream_members SET role = 'viewer' WHERE stream_id = ? AND user_id = ?",
      )
      .run(streamId, ben.accountId);
    expect(await f.set(ben, streamId, true)).toEqual([streamId]);
    expect(await f.get(anna)).toEqual([]);
  });

  it('answers 404 alike for foreign, unknown and deleted streams', async () => {
    const f = pinFixture();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const foreign = await ben.createStream('Fremd');
    const deleted = await anna.createStream('Weg');
    await anna.deleteStream(deleted);
    for (const streamId of [foreign, 'stream-unknown', deleted])
      for (const pinned of [true, false]) {
        const response = await f.put(anna, streamId, pinned);
        expect(response.statusCode, response.body).toBe(404);
        expect(response.json()).toEqual({
          error: { code: 'NOT_FOUND', message: 'Not found.' },
        });
      }
    expect(f.rowCount()).toBe(0);
  });

  it('refuses to pin an archived stream with 409', async () => {
    const f = pinFixture();
    const anna = await f.member('anna');
    const streamId = await anna.createStream('Alt');
    await f.archive(anna, streamId, true);
    const response = await f.put(anna, streamId, true);
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({ error: { code: 'CONFLICT' } });
    expect(await f.set(anna, streamId, false)).toEqual([]);
    expect(f.rowCount()).toBe(0);
  });

  it('requires CSRF, a live session and a cookie instead of an agent token', async () => {
    const f = pinFixture();
    const anna = await f.member('anna');
    const streamId = await anna.createStream('Einkauf');
    const withoutCsrf = { origin: f.origin, cookie: anna.cookie };
    expect((await f.put(anna, streamId, true, withoutCsrf)).statusCode).toBe(
      403,
    );
    const { token } = await anna.createToken();
    expect((await f.agent(token, '/v1/pinned-streams')).statusCode).toBe(400);
    expect((await anna.logout()).statusCode).toBe(200);
    expect((await f.put(anna, streamId, true)).statusCode).toBe(401);
    const list = await f.app.inject({
      method: 'GET',
      url: '/v1/pinned-streams',
      headers: { cookie: anna.cookie },
    });
    expect(list.statusCode).toBe(401);
    expect(f.rowCount()).toBe(0);
  });

  it('keeps the pin on an assignment that does not change the level', async () => {
    const f = pinFixture();
    const anna = await f.member('anna');
    const top = await anna.createStream('Oben');
    const inside = await anna.createStream('Drin');
    await f.folder(anna, 'folder-1');
    await f.assign(anna, inside, 'folder-1');
    await f.set(anna, top, true);
    await f.set(anna, inside, true);
    await f.assign(anna, top, null);
    await f.assign(anna, inside, 'folder-1');
    await f.folder(anna, 'folder-1');
    expect((await f.get(anna)).sort()).toEqual([top, inside].sort());
  });

  it.each([
    ['moving into a folder', null, 'folder-1'],
    ['moving out of a folder', 'folder-1', null],
    ['moving between folders', 'folder-1', 'folder-2'],
  ] as const)('drops the pin on %s and never restores it', async (_, a, b) => {
    const f = pinFixture();
    const anna = await f.member('anna');
    const streamId = await anna.createStream('Einkauf');
    const other = await anna.createStream('Bleibt');
    await f.folder(anna, 'folder-1');
    await f.folder(anna, 'folder-2');
    if (a) await f.assign(anna, streamId, a);
    await f.set(anna, streamId, true);
    await f.set(anna, other, true);
    await f.assign(anna, streamId, b);
    expect(await f.get(anna)).toEqual([other]);
    await f.assign(anna, streamId, a);
    expect(await f.get(anna)).toEqual([other]);
  });

  it('drops the pins of a deleted folder only', async () => {
    const f = pinFixture();
    const anna = await f.member('anna');
    const inside = await anna.createStream('Drin');
    const top = await anna.createStream('Oben');
    await f.folder(anna, 'folder-1');
    await f.assign(anna, inside, 'folder-1');
    await f.set(anna, inside, true);
    await f.set(anna, top, true);
    await f.deleteFolder(anna, 'folder-1');
    expect(await f.get(anna)).toEqual([top]);
    expect(f.rowCount()).toBe(1);
  });

  it('drops the own pin on archive, and restoring does not bring it back', async () => {
    const f = pinFixture();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const streamId = await f.share(anna, ben);
    await f.set(anna, streamId, true);
    await f.set(ben, streamId, true);
    await f.archive(anna, streamId, true);
    expect(f.rowCount()).toBe(1);
    await f.archive(anna, streamId, false);
    expect(await f.get(anna)).toEqual([]);
    expect(await f.get(ben)).toEqual([streamId]);
  });

  it.each([['leave'], ['remove']] as const)(
    'drops the pin on %s so that rejoining has none',
    async (end) => {
      const f = pinFixture();
      const anna = await f.member('anna');
      const ben = await f.member('ben');
      const streamId = await f.share(anna, ben);
      await f.set(ben, streamId, true);
      const ended =
        end === 'leave'
          ? await ben.leave(streamId)
          : await anna.removeMember(streamId, 'ben');
      expect(ended.statusCode, ended.body).toBe(204);
      expect(f.rowCount()).toBe(0);
      await ben.accept((await anna.invite(streamId)).token);
      expect(await f.get(ben)).toEqual([]);
    },
  );

  it('removes every account’s pin when the stream is deleted', async () => {
    const f = pinFixture();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const streamId = await f.share(anna, ben);
    await f.set(anna, streamId, true);
    await f.set(ben, streamId, true);
    await anna.deleteStream(streamId);
    expect(f.rowCount()).toBe(0);
  });

  it('archives and deletes the former standard stream and still logs in', async () => {
    const f = pinFixture();
    const anna = await f.member('anna');
    await f.archive(anna, anna.defaultId, true);
    await f.archive(anna, anna.defaultId, false);
    await anna.deleteStream(anna.defaultId);
    expect(await anna.streams()).toEqual([]);
    const login = await f.app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: { origin: f.origin },
      payload: { username: 'anna', password },
    });
    expect(login.statusCode, login.body).toBe(200);
    expect(login.json()).toMatchObject({ defaultStreamId: anna.defaultId });
    const session = await f.app.inject({
      method: 'GET',
      url: '/v1/auth/session',
      headers: {
        cookie: login.cookies.map((c) => `${c.name}=${c.value}`).join('; '),
      },
    });
    expect(session.statusCode, session.body).toBe(200);
  });
});
