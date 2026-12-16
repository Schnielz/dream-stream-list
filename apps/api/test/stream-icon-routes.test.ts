import { describe, expect, it } from 'vitest';
import type {
  StreamIcon,
  StreamIconsResponse,
  StreamSummary,
} from '@dream-stream/contracts';
import { fixture, validator } from './agent-fixture.js';

const validList = validator('streamIcons.list');
const validIcon = validator('streamIcons.put');

/**
 * ADR-38 (#282 PR 1): shared stream icons. Cookie-session-only routes,
 * real temporary SQLite via `Fastify.inject`.
 */
function iconFixture(options: Partial<Parameters<typeof fixture>[0]> = {}) {
  const f = fixture(options);
  const member = async (username: string) => {
    const account = await f.account(username);
    const { headers, cookie } = account;
    const list = async () => {
      const response = await f.app.inject({
        method: 'GET',
        url: '/v1/stream-icons',
        headers: { cookie },
      });
      expect(response.statusCode, response.body).toBe(200);
      const body = response.json<StreamIconsResponse>();
      expect(validList(body)).toBe(true);
      return body;
    };
    const put = (
      streamId: string,
      emoji: string | null,
      color: string,
      extraHeaders: Record<string, string> = {},
      imageId?: string | null,
    ) =>
      f.app.inject({
        method: 'PUT',
        url: `/v1/stream-icons/${streamId}`,
        headers: { ...headers, ...extraHeaders },
        payload:
          imageId === undefined ? { emoji, color } : { emoji, color, imageId },
      });
    const del = (streamId: string, extraHeaders: Record<string, string> = {}) =>
      f.app.inject({
        method: 'DELETE',
        url: `/v1/stream-icons/${streamId}`,
        headers: { ...headers, ...extraHeaders },
        payload: {},
      });
    const invite = async (streamId: string) => {
      const response = await f.app.inject({
        method: 'POST',
        url: `/v1/streams/${streamId}/invitations`,
        headers,
        payload: {},
      });
      expect(response.statusCode, response.body).toBe(201);
      return response.json<{ token: string }>().token;
    };
    const streams = async () => {
      const response = await f.app.inject({
        method: 'GET',
        url: '/v1/streams',
        headers: { cookie },
      });
      expect(response.statusCode, response.body).toBe(200);
      return response.json<{ streams: StreamSummary[] }>().streams;
    };
    return { ...account, username, list, put, del, invite, streams };
  };
  const accept = async (
    who: Awaited<ReturnType<typeof member>>,
    token: string,
  ) => {
    const response = await f.app.inject({
      method: 'POST',
      url: '/v1/invitations/accept',
      headers: who.headers,
      payload: { token },
    });
    expect(response.statusCode, response.body).toBe(200);
  };
  const setRole = (streamId: string, userId: string, role: string) => {
    const db = f.raw();
    db.prepare(
      'UPDATE stream_members SET role = ? WHERE stream_id = ? AND user_id = ?',
    ).run(role, streamId, userId);
  };
  return { ...f, member, accept, setRole };
}

describe('ADR-38 shared stream icons', () => {
  it('starts with an empty list', async () => {
    const f = iconFixture();
    const nils = await f.member('nils');
    expect(await nils.list()).toEqual({ icons: [] });
  });

  it('owner sets, changes and removes the icon; PUT is idempotent and DELETE of a missing icon is a no-op', async () => {
    const f = iconFixture();
    const nils = await f.member('nils');
    const streamId = await nils.createStream('Einkauf');

    const created = await nils.put(streamId, '🛒', 'blue');
    expect(created.statusCode, created.body).toBe(200);
    const icon = created.json<StreamIcon>();
    expect(validIcon(icon)).toBe(true);
    expect(icon).toEqual({
      streamId,
      emoji: '🛒',
      color: 'blue',
      imageId: null,
    });
    expect(await nils.list()).toEqual({ icons: [icon] });

    // Idempotent: same value twice.
    const again = await nils.put(streamId, '🛒', 'blue');
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json<StreamIcon>()).toEqual(icon);

    const changed = await nils.put(streamId, '🥦', 'green');
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json<StreamIcon>()).toEqual({
      streamId,
      emoji: '🥦',
      color: 'green',
      imageId: null,
    });

    const removed = await nils.del(streamId);
    expect(removed.statusCode, removed.body).toBe(204);
    expect(await nils.list()).toEqual({ icons: [] });

    // DELETE of an already-removed icon is still a no-op 204.
    const removedAgain = await nils.del(streamId);
    expect(removedAgain.statusCode, removedAgain.body).toBe(204);
  });

  it('only-colour icon (no emoji) is allowed', async () => {
    const f = iconFixture();
    const nils = await f.member('nils');
    const streamId = await nils.createStream('Einkauf');
    const created = await nils.put(streamId, null, 'gray');
    expect(created.statusCode, created.body).toBe(200);
    expect(created.json<StreamIcon>()).toEqual({
      streamId,
      emoji: null,
      color: 'gray',
      imageId: null,
    });
  });

  it('rejects an editor and a viewer with 403, while GET still shows the owner-set icon', async () => {
    const f = iconFixture();
    const owner = await f.member('nils');
    const editor = await f.member('anna');
    const viewer = await f.member('ben');
    const streamId = await owner.createStream('Gemeinsam');
    await owner.put(streamId, '🛒', 'blue');

    await f.accept(editor, await owner.invite(streamId));
    const editorForbidden = await editor.put(streamId, '🥦', 'green');
    expect(editorForbidden.statusCode, editorForbidden.body).toBe(403);
    const editorForbiddenDelete = await editor.del(streamId);
    expect(editorForbiddenDelete.statusCode).toBe(403);
    expect(await editor.list()).toEqual({
      icons: [{ streamId, emoji: '🛒', color: 'blue', imageId: null }],
    });

    await f.accept(viewer, await owner.invite(streamId));
    f.setRole(streamId, viewer.accountId, 'viewer');
    const viewerForbidden = await viewer.put(streamId, '🥦', 'green');
    expect(viewerForbidden.statusCode, viewerForbidden.body).toBe(403);
    expect(await viewer.list()).toEqual({
      icons: [{ streamId, emoji: '🛒', color: 'blue', imageId: null }],
    });
  });

  it('answers 404 for a non-member, unknown or soft-deleted stream, and GET omits it', async () => {
    const f = iconFixture();
    const nils = await f.member('nils');
    const anna = await f.member('anna');
    const annaStreamId = await anna.createStream('Privat');

    const foreign = await nils.put(annaStreamId, '🛒', 'blue');
    expect(foreign.statusCode, foreign.body).toBe(404);
    const foreignDelete = await nils.del(annaStreamId);
    expect(foreignDelete.statusCode).toBe(404);

    const unknown = await nils.put('stream-does-not-exist', '🛒', 'blue');
    expect(unknown.statusCode).toBe(404);

    const deletedStreamId = await nils.createStream('Weg');
    await nils.put(deletedStreamId, '🛒', 'blue');
    await nils.deleteStream(deletedStreamId);
    const afterDelete = await nils.put(deletedStreamId, '🥦', 'green');
    expect(afterDelete.statusCode).toBe(404);
    expect(await nils.list()).toEqual({ icons: [] });
  });

  it('rejects an invalid emoji or colour with 400 STREAM_ICON_INVALID', async () => {
    const f = iconFixture();
    const nils = await f.member('nils');
    const streamId = await nils.createStream('Einkauf');

    const textEmoji = await nils.put(streamId, 'A', 'blue');
    expect(textEmoji.statusCode, textEmoji.body).toBe(400);
    expect(textEmoji.json()).toMatchObject({
      error: { code: 'STREAM_ICON_INVALID' },
    });

    const twoEmoji = await nils.put(streamId, '🛒🛒', 'blue');
    expect(twoEmoji.statusCode).toBe(400);

    const invalidColor = await nils.put(streamId, '🛒', 'turquoise');
    expect(invalidColor.statusCode).toBe(400);
    expect(await nils.list()).toEqual({ icons: [] });
  });

  it('rejects emoji + imageId together with 400 STREAM_ICON_INVALID', async () => {
    const f = iconFixture();
    const nils = await f.member('nils');
    const streamId = await nils.createStream('Einkauf');
    const both = await nils.put(
      streamId,
      '🛒',
      'blue',
      {},
      '12345678-1234-1234-1234-123456789012',
    );
    expect(both.statusCode, both.body).toBe(400);
    expect(both.json()).toMatchObject({
      error: { code: 'STREAM_ICON_INVALID' },
    });
  });

  it('rejects an unknown imageId with 400 STREAM_ICON_INVALID', async () => {
    const f = iconFixture();
    const nils = await f.member('nils');
    const streamId = await nils.createStream('Einkauf');
    const unknownImage = await nils.put(
      streamId,
      null,
      'blue',
      {},
      '12345678-1234-1234-1234-123456789012',
    );
    expect(unknownImage.statusCode, unknownImage.body).toBe(400);
    expect(unknownImage.json()).toMatchObject({
      error: { code: 'STREAM_ICON_INVALID' },
    });
  });

  it('requires authentication and the session CSRF token', async () => {
    const f = iconFixture();
    const unauthenticated = await f.app.inject({
      method: 'GET',
      url: '/v1/stream-icons',
    });
    expect(unauthenticated.statusCode).toBe(401);

    const nils = await f.member('nils');
    const streamId = await nils.createStream('Einkauf');
    const withoutCsrf = await f.app.inject({
      method: 'PUT',
      url: `/v1/stream-icons/${streamId}`,
      headers: { origin: nils.headers.origin, cookie: nils.cookie },
      payload: { emoji: '🛒', color: 'blue' },
    });
    expect(withoutCsrf.statusCode).toBe(403);
  });

  it('separates accounts: B never sees A private icon, but sees one on a stream shared with B', async () => {
    const f = iconFixture();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const privateStreamId = await anna.createStream('Privat');
    await anna.put(privateStreamId, '🔒', 'red');

    const sharedStreamId = await anna.createStream('Gemeinsam');
    await anna.put(sharedStreamId, '🛒', 'blue');
    await f.accept(ben, await anna.invite(sharedStreamId));

    expect(await ben.list()).toEqual({
      icons: [
        { streamId: sharedStreamId, emoji: '🛒', color: 'blue', imageId: null },
      ],
    });
  });

  it('cannot be reached with an agent bearer token', async () => {
    const f = iconFixture();
    const nils = await f.member('nils');
    const streamId = await nils.createStream('Einkauf');
    await nils.put(streamId, '🛒', 'blue');
    const { token } = await nils.createToken();
    // Non-agent routes reject any Authorization header outright (ADR-28 §2).
    const response = await f.agent(token, '/v1/stream-icons');
    expect(response.statusCode).toBe(400);
    // Without the header it still needs a cookie session, same as any member route.
    const withoutAuth = await f.app.inject({
      method: 'GET',
      url: '/v1/stream-icons',
    });
    expect(withoutAuth.statusCode).toBe(401);
  });

  it('leaves GET /v1/streams and the agent stream list byte-identical with an icon set', async () => {
    const f = iconFixture();
    const nils = await f.member('nils');
    const streamId = await nils.createStream('Einkauf');
    const before = await nils.streams();
    const { token } = await nils.createToken();
    const agentBefore = await f.agent(token, '/v1/agent/streams');
    expect(agentBefore.statusCode).toBe(200);

    await nils.put(streamId, '🛒', 'blue');

    const after = await nils.streams();
    expect(after).toEqual(before);
    const agentAfter = await f.agent(token, '/v1/agent/streams');
    expect(agentAfter.statusCode).toBe(200);
    expect(agentAfter.body).toEqual(agentBefore.body);
    // No new field leaked into StreamSummary (ADR-38 keeps it unchanged).
    for (const stream of after)
      expect(Object.keys(stream).sort()).toEqual(
        Object.keys(before[0]!).sort(),
      );
  });
});
