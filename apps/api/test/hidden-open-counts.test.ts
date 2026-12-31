import { describe, expect, it } from 'vitest';
import type {
  FolderState,
  HiddenOpenCountsResponse,
} from '@dream-stream/contracts';
import { validator } from './agent-fixture.js';
import { sharingFixture, type Member } from './sharing-fixture.js';

/**
 * ADR-46 (#432): per account and stream "hide the open count".
 * Cookie-session-only routes, real temporary SQLite via `Fastify.inject`.
 */
const validList = validator('hiddenOpenCounts.list');

function hiddenFixture() {
  const f = sharingFixture();
  const get = async (member: Member) => {
    const response = await f.app.inject({
      method: 'GET',
      url: '/v1/hidden-open-counts',
      headers: { cookie: member.cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const body = response.json<HiddenOpenCountsResponse>();
    expect(validList(body)).toBe(true);
    return body.streamIds;
  };
  const put = (
    member: Member,
    streamId: string,
    hidden: boolean,
    headers: Record<string, string> = member.headers,
  ) =>
    f.app.inject({
      method: 'PUT',
      url: `/v1/hidden-open-counts/${streamId}`,
      headers,
      payload: { hidden },
    });
  const set = async (member: Member, streamId: string, hidden: boolean) => {
    const response = await put(member, streamId, hidden);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    return response.json<HiddenOpenCountsResponse>().streamIds;
  };
  const rowCount = () =>
    f
      .raw()
      .prepare('SELECT count(*) FROM hidden_open_counts')
      .pluck()
      .get() as number;
  const folderWrite = async (
    member: Member,
    url: string,
    method: 'PUT' | 'DELETE',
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
      payload: { ...payload, revision: state.json<FolderState>().revision },
    });
    expect(response.statusCode, response.body).toBe(200);
  };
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
  return { ...f, get, put, set, rowCount, folderWrite, archive };
}

describe('ADR-46 hidden open counts', () => {
  it('starts empty, hides, repeats and shows again', async () => {
    const f = hiddenFixture();
    const anna = await f.member('anna');
    const streamId = await anna.createStream('Einkauf');
    expect(await f.get(anna)).toEqual([]);
    expect(await f.set(anna, streamId, true)).toEqual([streamId]);
    expect(await f.set(anna, streamId, true)).toEqual([streamId]);
    expect(await f.get(anna)).toEqual([streamId]);
    expect(await f.set(anna, streamId, false)).toEqual([]);
    expect(await f.set(anna, streamId, false)).toEqual([]);
    expect(f.rowCount()).toBe(0);
  });

  it('lets a viewer set it without affecting other members', async () => {
    const f = hiddenFixture();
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

  it('answers 404 alike for foreign, invited, unknown and deleted streams', async () => {
    const f = hiddenFixture();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const foreign = await ben.createStream('Fremd');
    const invited = await ben.createStream('Eingeladen');
    await ben.invite(invited);
    const deleted = await anna.createStream('Weg');
    await anna.deleteStream(deleted);
    for (const streamId of [foreign, invited, 'stream-unknown', deleted])
      for (const hidden of [true, false]) {
        const response = await f.put(anna, streamId, hidden);
        expect(response.statusCode, response.body).toBe(404);
        expect(response.json()).toEqual({
          error: { code: 'NOT_FOUND', message: 'Not found.' },
        });
      }
    expect(f.rowCount()).toBe(0);
  });

  it('requires CSRF, Origin, a live session and a cookie instead of an agent token', async () => {
    const f = hiddenFixture();
    const anna = await f.member('anna');
    const streamId = await anna.createStream('Einkauf');
    const withoutCsrf = { origin: f.origin, cookie: anna.cookie };
    expect((await f.put(anna, streamId, true, withoutCsrf)).statusCode).toBe(
      403,
    );
    const foreignOrigin = { ...anna.headers, origin: 'https://evil.invalid' };
    expect((await f.put(anna, streamId, true, foreignOrigin)).statusCode).toBe(
      403,
    );
    const { token } = await anna.createToken();
    expect((await f.agent(token, '/v1/hidden-open-counts')).statusCode).toBe(
      400,
    );
    const asAgent = await f.app.inject({
      method: 'PUT',
      url: `/v1/hidden-open-counts/${streamId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { hidden: true },
    });
    expect(asAgent.statusCode).toBeGreaterThanOrEqual(400);
    expect((await anna.logout()).statusCode).toBe(200);
    expect((await f.put(anna, streamId, true)).statusCode).toBe(401);
    const list = await f.app.inject({
      method: 'GET',
      url: '/v1/hidden-open-counts',
      headers: { cookie: anna.cookie },
    });
    expect(list.statusCode).toBe(401);
    expect(f.rowCount()).toBe(0);
  });

  it('keeps the row through archive, restore and folder moves', async () => {
    const f = hiddenFixture();
    const anna = await f.member('anna');
    const streamId = await anna.createStream('Einkauf');
    await f.set(anna, streamId, true);
    await f.archive(anna, streamId, true);
    expect(await f.get(anna)).toEqual([streamId]);
    // Also settable while archived (archive view of the ⋮ menu).
    expect(await f.set(anna, streamId, true)).toEqual([streamId]);
    await f.archive(anna, streamId, false);
    await f.folderWrite(anna, '/v1/folders/folder-1', 'PUT', { name: 'a' });
    const assignment = `/v1/folder-assignments/${streamId}`;
    await f.folderWrite(anna, assignment, 'PUT', { folderId: 'folder-1' });
    expect(await f.get(anna)).toEqual([streamId]);
    await f.folderWrite(anna, '/v1/folders/folder-1', 'DELETE', {});
    expect(await f.get(anna)).toEqual([streamId]);
  });

  it.each([['leave'], ['remove']] as const)(
    'drops the row on %s so that rejoining shows the count',
    async (end) => {
      const f = hiddenFixture();
      const anna = await f.member('anna');
      const ben = await f.member('ben');
      const streamId = await f.share(anna, ben);
      await f.set(anna, streamId, true);
      await f.set(ben, streamId, true);
      const ended =
        end === 'leave'
          ? await ben.leave(streamId)
          : await anna.removeMember(streamId, 'ben');
      expect(ended.statusCode, ended.body).toBe(204);
      expect(f.rowCount()).toBe(1);
      await ben.accept((await anna.invite(streamId)).token);
      expect(await f.get(ben)).toEqual([]);
      expect(await f.get(anna)).toEqual([streamId]);
    },
  );

  it('removes every account’s row when the stream is deleted', async () => {
    const f = hiddenFixture();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const streamId = await f.share(anna, ben);
    await f.set(anna, streamId, true);
    await f.set(ben, streamId, true);
    await anna.deleteStream(streamId);
    expect(f.rowCount()).toBe(0);
  });
});
