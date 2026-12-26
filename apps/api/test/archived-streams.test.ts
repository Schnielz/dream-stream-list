import { describe, expect, it } from 'vitest';
import type {
  ArchivedStreamsResponse,
  FolderState,
  SearchResponse,
} from '@dream-stream/contracts';
import { validator } from './agent-fixture.js';
import { item, sharingFixture, type Member } from './sharing-fixture.js';

/**
 * ADR-40 (#284): the personal stream archive. Cookie-session-only routes,
 * real temporary SQLite via `Fastify.inject`.
 */
const validList = validator('archivedStreams.list');

function archiveFixture() {
  const f = sharingFixture();
  const get = async (member: Member) => {
    const response = await f.app.inject({
      method: 'GET',
      url: '/v1/archived-streams',
      headers: { cookie: member.cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const body = response.json<ArchivedStreamsResponse>();
    expect(validList(body)).toBe(true);
    return body.streamIds;
  };
  const put = (
    member: Member,
    streamId: string,
    archived: boolean,
    headers: Record<string, string> = member.headers,
  ) =>
    f.app.inject({
      method: 'PUT',
      url: `/v1/archived-streams/${streamId}`,
      headers,
      payload: { archived },
    });
  const set = async (member: Member, streamId: string, archived: boolean) => {
    const response = await put(member, streamId, archived);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    return response.json<ArchivedStreamsResponse>().streamIds;
  };
  const archivedAt = () =>
    f
      .raw()
      .prepare('SELECT archived_at FROM archived_streams')
      .pluck()
      .all() as string[];
  const rowCount = () => archivedAt().length;
  const write = async (member: Member, streamId: string, text: string) => {
    const { precondition } = await member.read(streamId);
    const response = await member.mutate(streamId, precondition, item(text));
    expect(response.statusCode, response.body).toBe(200);
  };
  const search = async (member: Member, q: string, archive?: string) => {
    const response = await f.app.inject({
      method: 'GET',
      url: `/v1/search?q=${q}${archive === undefined ? '' : `&archive=${archive}`}`,
      headers: { cookie: member.cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<SearchResponse>();
  };
  return { ...f, get, put, set, archivedAt, rowCount, write, search };
}

describe('ADR-40 personal stream archive', () => {
  it('archives, restores and repeats, keeping the first archive time', async () => {
    const f = archiveFixture();
    const anna = await f.member('anna');
    const streamId = await anna.createStream('Einkauf');
    expect(await f.get(anna)).toEqual([]);

    f.setNow(new Date());
    expect(await f.set(anna, streamId, true)).toEqual([streamId]);
    const [first] = f.archivedAt();
    f.setNow(new Date(Date.now() + 60_000));
    expect(await f.set(anna, streamId, true)).toEqual([streamId]);
    expect(f.archivedAt()).toEqual([first]);
    expect(await f.get(anna)).toEqual([streamId]);

    expect(await f.set(anna, streamId, false)).toEqual([]);
    expect(await f.set(anna, streamId, false)).toEqual([]);
    expect(await f.get(anna)).toEqual([]);
  });

  it('keeps two accounts of a shared stream apart and allows a viewer', async () => {
    const f = archiveFixture();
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
    expect(await f.set(anna, streamId, true)).toEqual([streamId]);
    expect(await f.set(anna, streamId, false)).toEqual([]);
    expect(await f.get(ben)).toEqual([streamId]);
  });

  it('refuses to archive the own standard stream with 409', async () => {
    const f = archiveFixture();
    const anna = await f.member('anna');
    const refused = await f.put(anna, anna.defaultId, true);
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json()).toEqual({
      error: {
        code: 'CONFLICT',
        message: 'The standard stream cannot be archived.',
      },
    });
    expect(await f.set(anna, anna.defaultId, false)).toEqual([]);
    expect(f.rowCount()).toBe(0);
  });

  it('answers 404 alike for foreign, unknown and deleted streams', async () => {
    const f = archiveFixture();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const foreign = await ben.createStream('Fremd');
    const deleted = await anna.createStream('Weg');
    await anna.deleteStream(deleted);
    for (const streamId of [foreign, ben.defaultId, 'stream-unknown', deleted])
      for (const archived of [true, false]) {
        const response = await f.put(anna, streamId, archived);
        expect(response.statusCode, response.body).toBe(404);
        expect(response.json()).toEqual({
          error: { code: 'NOT_FOUND', message: 'Not found.' },
        });
      }
    expect(f.rowCount()).toBe(0);
  });

  it('requires CSRF, a live session and a cookie instead of an agent token', async () => {
    const f = archiveFixture();
    const anna = await f.member('anna');
    const streamId = await anna.createStream('Einkauf');
    const withoutCsrf = {
      origin: f.origin,
      cookie: anna.cookie,
    };
    expect((await f.put(anna, streamId, true, withoutCsrf)).statusCode).toBe(
      403,
    );

    // A bearer token on a cookie route is refused outright (ADR-28).
    const { token } = await anna.createToken();
    expect((await f.agent(token, '/v1/archived-streams')).statusCode).toBe(400);
    const written = await f.put(anna, streamId, true, {
      authorization: `Bearer ${token}`,
      origin: f.origin,
    });
    expect(written.statusCode).toBe(400);
    expect(f.rowCount()).toBe(0);

    expect((await anna.logout()).statusCode).toBe(200);
    expect((await f.put(anna, streamId, true)).statusCode).toBe(401);
    const list = await f.app.inject({
      method: 'GET',
      url: '/v1/archived-streams',
      headers: { cookie: anna.cookie },
    });
    expect(list.statusCode).toBe(401);
    expect(f.rowCount()).toBe(0);
  });

  it.each([['leave'], ['remove']] as const)(
    'drops the archive entry on %s so that rejoining shows the stream again',
    async (end) => {
      const f = archiveFixture();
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

  it('removes every account’s archive entry when the stream is deleted', async () => {
    const f = archiveFixture();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const streamId = await f.share(anna, ben);
    await f.set(anna, streamId, true);
    await f.set(ben, streamId, true);
    await anna.deleteStream(streamId);
    expect(f.rowCount()).toBe(0);
    expect(await f.get(anna)).toEqual([]);
  });

  it('leaves the folder assignment untouched by archive and restore', async () => {
    const f = archiveFixture();
    const anna = await f.member('anna');
    const streamId = await anna.createStream('Einkauf');
    const folder = await f.app.inject({
      method: 'PUT',
      url: '/v1/folders/folder-1',
      headers: anna.headers,
      payload: { name: 'Haushalt', revision: '0' },
    });
    const assigned = await f.app.inject({
      method: 'PUT',
      url: `/v1/folder-assignments/${streamId}`,
      headers: anna.headers,
      payload: {
        folderId: 'folder-1',
        revision: folder.json<FolderState>().revision,
      },
    });
    expect(assigned.statusCode, assigned.body).toBe(200);
    const folders = async () =>
      (
        await f.app.inject({
          method: 'GET',
          url: '/v1/folders',
          headers: { cookie: anna.cookie },
        })
      ).json<FolderState>();
    const before = await folders();
    await f.set(anna, streamId, true);
    expect(await folders()).toEqual(before);
    await f.set(anna, streamId, false);
    expect(await folders()).toEqual(before);
  });
});

describe('ADR-40 search and the archive', () => {
  it('filters before the 50 hit limit and keeps the default unchanged', async () => {
    const f = archiveFixture();
    const anna = await f.member('anna');
    // Older than the normal stream, so its hits come first without a filter.
    const old = await anna.createStream('Alt');
    for (let i = 0; i < 51; i += 1) await f.write(anna, old, `Treffer ${i}`);
    const current = await anna.createStream('Neu');
    await f.write(anna, current, 'Treffer aktuell');
    await f.set(anna, old, true);

    const unfiltered = await f.search(anna, 'treffer');
    expect(unfiltered.truncated).toBe(true);
    expect(unfiltered.hits).toHaveLength(50);
    expect(unfiltered.hits.every((hit) => hit.streamId === old)).toBe(true);

    const excluded = await f.search(anna, 'treffer', 'exclude');
    expect(excluded.truncated).toBe(false);
    expect(excluded.hits.map((hit) => hit.text)).toEqual(['Treffer aktuell']);

    const only = await f.search(anna, 'treffer', 'only');
    expect(only.truncated).toBe(true);
    expect(only.hits).toHaveLength(50);
    expect(only.hits.every((hit) => hit.streamId === old)).toBe(true);
  });

  it('follows only the own archive, rejects unknown modes and never hides from agents', async () => {
    const f = archiveFixture();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const streamId = await f.share(anna, ben);
    await f.write(anna, streamId, 'Milch');
    await f.set(anna, streamId, true);

    expect((await f.search(anna, 'milch', 'exclude')).hits).toEqual([]);
    expect((await f.search(ben, 'milch', 'exclude')).hits).toHaveLength(1);
    expect((await f.search(ben, 'milch', 'only')).hits).toEqual([]);

    const invalid = await f.app.inject({
      method: 'GET',
      url: '/v1/search?q=milch&archive=all',
      headers: { cookie: anna.cookie },
    });
    expect(invalid.statusCode).toBe(400);

    const { token } = await anna.createToken();
    const found = await f.agent(token, '/v1/agent/search?q=milch');
    expect(found.statusCode, found.body).toBe(200);
    expect(found.json<SearchResponse>().hits).toHaveLength(1);
    expect(
      (await f.agent(token, '/v1/agent/search?q=milch&archive=exclude'))
        .statusCode,
    ).toBe(400);
  });
});
