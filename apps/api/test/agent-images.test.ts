import { describe, expect, it } from 'vitest';
import type { ImageIndexResponse } from '@dream-stream/contracts';
import { expectNoSecret, unknownToken, validator } from './agent-fixture.js';
import { imagesFixture, type ImagesFixture } from './images-fixture.js';
import { noiseImage } from './media-fixture.js';
import type { Member } from './sharing-fixture.js';

/**
 * #382 (ADR-31 §5, Phase 4): bearer reads of entry images behind the scopes
 * `read` + `images`. Real temporary SQLite, real app, real `media`.
 */
const validIndex = validator('agent.images.index');
const photo = () => noiseImage(64, 48, 'jpeg');
const SCOPES = ['read', 'images'];

const indexUrl = (streamId: string) => `/v1/agent/streams/${streamId}/images`;
const bytesUrl = (streamId: string, imageId: string, variant?: string) =>
  `${indexUrl(streamId)}/${imageId}${variant ? `?variant=${variant}` : ''}`;

/** Owner with one entry carrying one attached image, plus an agent token. */
async function setup(token: Record<string, unknown> = {}) {
  const f = await imagesFixture();
  const owner = await f.member('owner382');
  const streamId = owner.defaultId;
  const { imageId } = await f.upload(owner, streamId, await photo());
  const entryId = await f.createWithImages(owner, streamId, [imageId]);
  const created = await owner.createToken({ scopes: SCOPES, ...token });
  return { f, owner, streamId, imageId, entryId, ...created };
}

/** Both routes must answer `status`; returns the two bodies. */
async function expectBoth(
  f: ImagesFixture,
  token: string,
  streamId: string,
  imageId: string,
  status: number,
) {
  const bodies: string[] = [];
  for (const url of [indexUrl(streamId), bytesUrl(streamId, imageId)]) {
    const response = await f.agent(token, url);
    expect(response.statusCode, `${url} ${response.body}`).toBe(status);
    expectNoSecret(response.body, token);
    bodies.push(response.body);
  }
  return bodies;
}

const index = async (f: ImagesFixture, token: string, streamId: string) => {
  const response = await f.agent(token, indexUrl(streamId));
  expect(response.statusCode, response.body).toBe(200);
  const body = response.json<ImageIndexResponse>();
  expect(validIndex(body)).toBe(true);
  return body;
};

describe('agent image routes (#382)', () => {
  it('returns the index and both variants with the image headers', async () => {
    const { f, owner, token, streamId, imageId, entryId } = await setup();

    const listed = await f.agent(token, indexUrl(streamId));
    expect(listed.headers['cache-control']).toBe('no-store');
    expect(await index(f, token, streamId)).toEqual(
      await f.index(owner, streamId),
    );
    expect((await index(f, token, streamId)).images).toEqual([
      { entryId, imageId, position: 0, width: 64, height: 48 },
    ]);

    for (const variant of ['thumb', 'full', undefined]) {
      const response = await f.agent(
        token,
        bytesUrl(streamId, imageId, variant),
      );
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers).toMatchObject({
        'content-type': 'image/webp',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
        'cache-control': 'private, no-store',
        'content-length': String(response.rawPayload.length),
      });
      expect(response.rawPayload).toEqual(
        (await f.get(owner, streamId, imageId, variant)).rawPayload,
      );
    }

    const invalid = await f.agent(
      token,
      bytesUrl(streamId, imageId, 'original'),
    );
    expect(invalid.statusCode).toBe(400);
  });

  it('records the use of the token', async () => {
    const { f, owner, token, streamId, imageId } = await setup();
    await f.agent(token, bytesUrl(streamId, imageId));
    const { body } = await owner.listTokens();
    expect(body.agentTokens[0]?.lastUsedAt).toEqual(expect.any(String));
  });

  it('refuses a token without `images`, which otherwise works unchanged', async () => {
    const { f, token, agentToken, streamId, imageId } = await setup({
      scopes: ['read'],
    });
    const calls = f.mediaCount('open');
    for (const body of await expectBoth(f, token, streamId, imageId, 403))
      expect(JSON.parse(body)).toEqual({
        error: { code: 'FORBIDDEN', message: 'Scope required: images' },
      });
    expect(f.mediaCount('open')).toBe(calls);
    expect(agentToken.scopes).toEqual(['read']);
    expect(
      (await f.agent(token, `/v1/agent/streams/${streamId}/entries`))
        .statusCode,
    ).toBe(200);
  });

  it('refuses to create `images` without `read`', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner382c');
    for (const scopes of [['images'], ['create', 'images']]) {
      const response = await owner.createTokenRaw({ scopes });
      expect(response.statusCode, response.body).toBe(400);
      expect(response.json()).toMatchObject({
        error: { code: 'INVALID_REQUEST' },
      });
    }
    const { agentToken } = await owner.createToken({
      scopes: ['images', 'read'],
    });
    expect(agentToken.scopes).toEqual(['read', 'images']);
  });

  it('answers 401 without a usable token', async () => {
    const { f, streamId, imageId } = await setup();
    await expectBoth(f, unknownToken(), streamId, imageId, 401);
  });

  /** Same status and body as `agent.entries` for the same stream. */
  async function expectStreamRefused(
    f: ImagesFixture,
    token: string,
    streamId: string,
    imageId: string,
  ) {
    const entries = await f.agent(
      token,
      `/v1/agent/streams/${streamId}/entries`,
    );
    expect(entries.statusCode).toBe(403);
    const calls = f.mediaCount('open');
    for (const body of await expectBoth(f, token, streamId, imageId, 403))
      expect(JSON.parse(body)).toEqual(entries.json());
    expect(f.mediaCount('open')).toBe(calls);
  }

  it('refuses a foreign stream', async () => {
    const { f, streamId, imageId } = await setup();
    const stranger = await f.member('stranger382');
    const { token } = await stranger.createToken({ scopes: SCOPES });
    await expectStreamRefused(f, token, streamId, imageId);
  });

  it('refuses a stream outside the token selection', async () => {
    const { f, owner, streamId, imageId } = await setup();
    const other = await owner.createStream('Anderer Stream');
    const { token } = await owner.createToken({
      scopes: SCOPES,
      streamIds: [other],
    });
    await expectStreamRefused(f, token, streamId, imageId);
  });

  it('refuses a stream after the membership was removed', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner382m');
    const editor = await f.member('editor382m');
    const streamId = await f.share(owner, editor);
    const { imageId } = await f.upload(owner, streamId, await photo());
    await f.createWithImages(owner, streamId, [imageId]);
    const { token } = await editor.createToken({ scopes: SCOPES });
    expect((await index(f, token, streamId)).images).toHaveLength(1);

    expect(
      (await owner.removeMember(streamId, editor.username)).statusCode,
    ).toBe(204);
    await expectStreamRefused(f, token, streamId, imageId);
  });

  it('refuses a deleted stream', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner382d');
    const streamId = await owner.createStream('Weg damit');
    const { imageId } = await f.upload(owner, streamId, await photo());
    await f.createWithImages(owner, streamId, [imageId]);
    const { token } = await owner.createToken({ scopes: SCOPES });
    await owner.deleteStream(streamId);
    await expectStreamRefused(f, token, streamId, imageId);
  });

  /** 404 for the bytes, and the image is absent from the index. */
  async function expectInvisible(
    f: ImagesFixture,
    token: string,
    streamId: string,
    imageId: string,
  ) {
    const calls = f.mediaCount('open');
    const response = await f.agent(token, bytesUrl(streamId, imageId));
    expect(response.statusCode, response.body).toBe(404);
    const { images } = await index(f, token, streamId);
    expect(images.map((image) => image.imageId)).not.toContain(imageId);
    expect(f.mediaCount('open')).toBe(calls);
    return response.body;
  }

  it('hides staged, detached and unknown images alike', async () => {
    const { f, owner, token, streamId, imageId, entryId } = await setup();
    const staged = (await f.upload(owner, streamId, await photo())).imageId;
    // The uploader sees the staged image in the app; the agent does not.
    expect((await f.get(owner, streamId, staged)).statusCode).toBe(200);
    const stagedBody = await expectInvisible(f, token, streamId, staged);
    const unknownBody = await expectInvisible(
      f,
      token,
      streamId,
      '00000000-0000-4000-8000-0000000000ff',
    );
    expect(stagedBody).toBe(unknownBody);

    const detach = await f.entryCommand(
      owner,
      streamId,
      'detach',
      entryId,
      imageId,
    );
    expect(detach.statusCode, detach.body).toBe(200);
    expect(await expectInvisible(f, token, streamId, imageId)).toBe(
      unknownBody,
    );
  });

  it('hides the images of a deleted entry', async () => {
    const { f, owner, token, streamId, imageId, entryId } = await setup();
    const { precondition } = await owner.read(streamId);
    const removed = await owner.mutate(streamId, precondition, {
      kind: 'delete',
      entryId,
    });
    expect(removed.statusCode, removed.body).toBe(200);
    await expectInvisible(f, token, streamId, imageId);
  });

  it('hides a stream icon image', async () => {
    const { f, owner, token, streamId } = await setup();
    const icon = (await f.upload(owner, streamId, await photo())).imageId;
    const put = await f.app.inject({
      method: 'PUT',
      url: `/v1/stream-icons/${streamId}`,
      headers: owner.headers,
      payload: { emoji: null, color: 'blue', imageId: icon },
    });
    expect(put.statusCode, put.body).toBe(200);
    await expectInvisible(f, token, streamId, icon);
  });

  it('does not serve an image through another stream', async () => {
    const { f, owner, token, imageId } = await setup();
    const other = await owner.createStream('Anderer Stream');
    await expectInvisible(f, token, other, imageId);
  });

  it('maps a failing or empty media service like the app route', async () => {
    const { f, owner, token, streamId, imageId } = await setup();
    const cases: [typeof f.media.open, number, string][] = [
      [
        () => Promise.reject(new Error('down')),
        503,
        'IMAGE_STORAGE_UNAVAILABLE',
      ],
      [() => Promise.resolve(undefined), 404, 'NOT_FOUND'],
    ];
    for (const [open, status, code] of cases) {
      Object.assign(f.media, { open });
      for (const response of [
        await f.get(owner, streamId, imageId),
        await f.agent(token, bytesUrl(streamId, imageId)),
      ]) {
        expect(response.statusCode, response.body).toBe(status);
        expect(response.json()).toMatchObject({ error: { code } });
      }
    }
  });

  it('counts both routes against the request limit of the token', async () => {
    const { f, token, streamId, imageId } = await setup();
    f.setNow(new Date());
    for (let request = 0; request < 60; request += 1) {
      expect((await f.agent(token, indexUrl(streamId))).statusCode).toBe(200);
      expect(
        (await f.agent(token, bytesUrl(streamId, imageId, 'thumb'))).statusCode,
      ).toBe(200);
    }
    for (const body of await expectBoth(f, token, streamId, imageId, 429))
      expect(JSON.parse(body)).toMatchObject({
        error: { code: 'RATE_LIMITED' },
      });
  });
});
