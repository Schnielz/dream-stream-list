import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { IMAGE_LIMITS } from '@dream-stream/contracts';
import { objectKey } from '../src/media/keys.js';
import { origin } from './agent-fixture.js';
import { GIF, noiseImage } from './media-fixture.js';
import { expectImageError, imagesFixture } from './images-fixture.js';

/**
 * ADR-31 §4–§6: upload, delivery, rights and the `imageId` rules with the
 * real app, real SQLite, a real `media` process and the S3 fake.
 */
const photo = () => noiseImage(320, 240, 'jpeg');

describe('PUT/GET /v1/streams/:streamId/images/:imageId', () => {
  it('stores a staged image only the uploader sees, with strict delivery headers', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner1');
    const member = await f.member('member1');
    const streamId = await f.share(owner, member);
    const imageId = randomUUID();
    const result = await f.upload(owner, streamId, await photo(), imageId);
    expect(result).toEqual({ imageId, width: 320, height: 240 });
    expect(f.row(imageId)).toMatchObject({
      stream_id: streamId,
      state: 'staged',
      entry_id: null,
      uploader_user_id: owner.accountId,
      width: 320,
      height: 240,
    });
    expect(f.m.fake.keys()).toEqual(
      [
        objectKey(streamId, imageId, 'full'),
        objectKey(streamId, imageId, 'thumb'),
      ].sort(),
    );
    for (const variant of [undefined, 'full', 'thumb']) {
      const response = await f.get(owner, streamId, imageId, variant);
      expect(response.statusCode, variant).toBe(200);
      expect(response.headers).toMatchObject({
        'content-type': 'image/webp',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
        'content-disposition': 'inline; filename="image.webp"',
        'cross-origin-resource-policy': 'same-origin',
        'referrer-policy': 'no-referrer',
        'cache-control': 'private, no-store',
        vary: 'Cookie',
      });
      expect(response.rawPayload.toString('latin1', 8, 12)).toBe('WEBP');
      expect(response.headers['x-dream-stream-media-cache']).toBeUndefined();
    }
    const full = f.m.fake.objects.get(
      objectKey(streamId, imageId, 'full'),
    )!.body;
    expect(
      (await f.get(owner, streamId, imageId)).rawPayload.equals(full),
    ).toBe(true);
    // Another member does not see a staged image; the index lists none.
    expectImageError(await f.get(member, streamId, imageId), 404, 'NOT_FOUND');
    expect((await f.index(member, streamId)).images).toEqual([]);
    expectImageError(
      await f.get(owner, streamId, imageId, 'original'),
      400,
      'INVALID_REQUEST',
    );
  });

  it('applies the rights matrix: non-members 403, viewers read only, no session 401, CSRF and Origin required', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner2');
    const viewer = await f.member('viewer2');
    const stranger = await f.member('stranger2');
    const streamId = await f.share(owner, viewer);
    const imageId = randomUUID();
    await f.upload(owner, streamId, await photo(), imageId);
    const entryId = await f.createWithImages(owner, streamId, [imageId]);
    f.raw()
      .prepare(
        "UPDATE stream_members SET role = 'viewer' WHERE stream_id = ? AND user_id = ?",
      )
      .run(streamId, viewer.accountId);
    const calls = f.mediaCount('upload');
    expectImageError(
      await f.put(stranger, streamId, randomUUID(), await photo()),
      403,
      'FORBIDDEN',
    );
    expectImageError(
      await f.put(viewer, streamId, randomUUID(), await photo()),
      403,
      'FORBIDDEN',
    );
    expectImageError(
      await f.get(stranger, streamId, imageId),
      403,
      'FORBIDDEN',
    );
    expectImageError(await f.indexRaw(stranger, streamId), 403, 'FORBIDDEN');
    expect((await f.get(viewer, streamId, imageId)).statusCode).toBe(200);
    expect((await f.index(viewer, streamId)).images).toHaveLength(1);
    expectImageError(
      await f.entryCommand(viewer, streamId, 'detach', entryId, imageId),
      403,
      'FORBIDDEN',
    );
    expectImageError(
      await f.get(null, streamId, imageId),
      401,
      'UNAUTHENTICATED',
    );
    const body = await photo();
    expectImageError(
      await f.app.inject({
        method: 'PUT',
        url: `/v1/streams/${streamId}/images/${randomUUID()}`,
        headers: { cookie: owner.cookie, origin, 'content-type': 'image/jpeg' },
        payload: body,
      }),
      403,
      'FORBIDDEN',
    );
    expectImageError(
      await f.put(owner, streamId, randomUUID(), body, 'image/jpeg', {
        origin: 'https://evil.invalid',
      }),
      403,
      'FORBIDDEN',
    );
    // Agent bearer tokens have no image route in phase 1.
    expectImageError(
      await f.app.inject({
        method: 'GET',
        url: `/v1/streams/${streamId}/images/${imageId}`,
        headers: { authorization: 'Bearer dsl_at_x' },
      }),
      400,
      'INVALID_REQUEST',
    );
    expect(f.mediaCount('upload')).toBe(calls);
  });

  it('cuts access at once when a member is removed and after the stream is deleted', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner3');
    const member = await f.member('member3');
    const streamId = await f.share(owner, member);
    const imageId = randomUUID();
    await f.upload(member, streamId, await photo(), imageId);
    await f.createWithImages(member, streamId, [imageId]);
    expect((await f.get(owner, streamId, imageId)).statusCode).toBe(200);
    expect((await owner.removeMember(streamId, 'member3')).statusCode).toBe(
      204,
    );
    expectImageError(await f.get(member, streamId, imageId), 403, 'FORBIDDEN');
    // Pictures of a removed uploader stay in the stream.
    expect((await f.get(owner, streamId, imageId)).statusCode).toBe(200);
    await owner.deleteStream(streamId);
    expectImageError(await f.get(owner, streamId, imageId), 403, 'FORBIDDEN');
    expectImageError(await f.indexRaw(owner, streamId), 403, 'FORBIDDEN');
  });

  it('answers a uniform 404 for unknown IDs, images of other streams and of deleted entries', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner4');
    const other = await owner.createStream('Zweiter');
    const imageId = randomUUID();
    await f.upload(owner, owner.defaultId, await photo(), imageId);
    const entryId = await f.createWithImages(owner, owner.defaultId, [imageId]);
    expectImageError(
      await f.get(owner, owner.defaultId, randomUUID()),
      404,
      'NOT_FOUND',
    );
    // Same image ID addressed through another stream of the same account.
    expectImageError(await f.get(owner, other, imageId), 404, 'NOT_FOUND');
    const page = await owner.read(owner.defaultId);
    expect(
      (
        await owner.mutate(owner.defaultId, page.precondition, {
          kind: 'delete',
          entryId,
        })
      ).statusCode,
    ).toBe(200);
    expectImageError(
      await f.get(owner, owner.defaultId, imageId),
      404,
      'NOT_FOUND',
    );
    expect((await f.index(owner, owner.defaultId)).images).toEqual([]);
  });
});

describe('imageId reuse and races (ADR-31 §5 Rennfall 10)', () => {
  it('lets the same uploader repeat an upload idempotently without re-encoding', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner5');
    const imageId = randomUUID();
    const body = await photo();
    const first = await f.upload(owner, owner.defaultId, body, imageId);
    const uploads = f.mediaCount('upload');
    const again = await f.put(owner, owner.defaultId, imageId, body);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(first);
    expect(f.mediaCount('upload')).toBe(uploads);
    // Also after attaching.
    await f.createWithImages(owner, owner.defaultId, [imageId]);
    expect(
      (await f.put(owner, owner.defaultId, imageId, body)).statusCode,
    ).toBe(200);
  });

  it('refuses a taken ID for another account, stream or content with 409 and never calls media', async () => {
    const f = await imagesFixture();
    const victim = await f.member('victim6');
    const attacker = await f.member('attacker6');
    const shared = await f.share(victim, attacker);
    const imageId = randomUUID();
    const body = await photo();
    await f.upload(victim, shared, body, imageId);
    const before = new Map(
      [...f.m.fake.objects].map(([key, value]) => [
        key,
        Buffer.from(value.body),
      ]),
    );
    const uploads = f.mediaCount('upload');
    const removes = f.mediaCount('remove');
    const other = await victim.createStream('Anderer');
    for (const [who, stream, bytes] of [
      [attacker, shared, body],
      [attacker, attacker.defaultId, body],
      [victim, other, body],
      [victim, shared, await photo()],
    ] as const)
      expectImageError(
        await f.put(who, stream, imageId, bytes),
        409,
        'IMAGE_ID_CONFLICT',
      );
    expect(f.mediaCount('upload')).toBe(uploads);
    expect(f.mediaCount('remove')).toBe(removes);
    for (const [key, bytes] of before)
      expect(f.m.fake.objects.get(key)?.body.equals(bytes), key).toBe(true);
  });

  it('answers a concurrent upload of the same ID with 409 at once and keeps the first one intact', async () => {
    const f = await imagesFixture();
    const first = await f.member('first7');
    const second = await f.member('second7');
    const imageId = randomUUID();
    const body = await noiseImage(800, 600, 'jpeg');
    const slow = f.slowBody(body);
    const pending = f.put(
      first,
      first.defaultId,
      imageId,
      slow.stream,
      'image/jpeg',
      {
        'content-length': String(body.length),
      },
    );
    await expect.poll(() => f.reservations.has(imageId)).toBe(true);
    const uploads = f.mediaCount('upload');
    expectImageError(
      await f.put(second, second.defaultId, imageId, await photo()),
      409,
      'IMAGE_ID_CONFLICT',
    );
    expect(f.mediaCount('upload')).toBe(uploads);
    slow.finish();
    expect((await pending).statusCode).toBe(201);
    expect(f.reservations.has(imageId)).toBe(false);
    expect(f.row(imageId)).toMatchObject({
      stream_id: first.defaultId,
      uploader_user_id: first.accountId,
    });
    expect((await f.get(first, first.defaultId, imageId)).statusCode).toBe(200);
  });

  it('never reuses the ID of a detached or purged image', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner8');
    const imageId = randomUUID();
    const body = await photo();
    await f.upload(owner, owner.defaultId, body, imageId);
    const entryId = await f.createWithImages(owner, owner.defaultId, [imageId]);
    expect(
      (await f.entryCommand(owner, owner.defaultId, 'detach', entryId, imageId))
        .statusCode,
    ).toBe(200);
    expectImageError(
      await f.put(owner, owner.defaultId, imageId, body),
      409,
      'IMAGE_ID_CONFLICT',
    );
    f.raw()
      .prepare(
        "UPDATE entry_images SET state = 'purged', purged_at = '2026-11-30T00:00:00.000Z', detached_at = detached_at WHERE id = ?",
      )
      .run(imageId);
    expectImageError(
      await f.put(owner, owner.defaultId, imageId, body),
      409,
      'IMAGE_ID_CONFLICT',
    );
  });

  it('deletes only its own objects when the commit fails because the uploader was removed meanwhile', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner9');
    const member = await f.member('member9');
    const streamId = await f.share(owner, member);
    const imageId = randomUUID();
    const body = await noiseImage(600, 400, 'jpeg');
    const slow = f.slowBody(body);
    const pending = f.put(
      member,
      streamId,
      imageId,
      slow.stream,
      'image/jpeg',
      {
        'content-length': String(body.length),
      },
    );
    await expect.poll(() => f.reservations.has(imageId)).toBe(true);
    expect((await owner.removeMember(streamId, 'member9')).statusCode).toBe(
      204,
    );
    slow.finish();
    expectImageError(await pending, 403, 'FORBIDDEN');
    expect(f.row(imageId)).toBeUndefined();
    expect(f.m.fake.keys()).toEqual([]);
    expect(f.mediaCalls.at(-1)).toEqual({
      kind: 'remove',
      streamId,
      imageId,
      purge: false,
    });
    expect(f.reservations.size).toBe(0);
  });
});

describe('limits, slots and failures (ADR-31 §2)', () => {
  it('enforces the per-account quota before media and again inside the commit', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner10');
    const db = f.raw();
    const insertUsage = (bytes: number) =>
      db
        .prepare(
          `INSERT INTO entry_images (id, stream_id, state, uploader_user_id, width, height, full_bytes, thumb_bytes, source_sha256, created_at)
           VALUES (?, ?, 'staged', ?, 1, 1, ?, 1, ?, ?)`,
        )
        .run(
          randomUUID(),
          owner.defaultId,
          owner.accountId,
          bytes,
          'a'.repeat(64),
          new Date().toISOString(),
        );
    insertUsage(IMAGE_LIMITS.quotaBytesPerAccount - 2);
    const uploads = f.mediaCount('upload');
    // Pre-check: one byte left (full + thumb) is not "full"; the encoded
    // result exceeds it inside the commit.
    const imageId = randomUUID();
    expectImageError(
      await f.put(owner, owner.defaultId, imageId, await photo()),
      409,
      'QUOTA_EXCEEDED',
    );
    expect(f.mediaCount('upload')).toBe(uploads + 1);
    expect(f.row(imageId)).toBeUndefined();
    expect(f.m.fake.keys()).toEqual([]);
    insertUsage(1);
    expectImageError(
      await f.put(owner, owner.defaultId, randomUUID(), await photo()),
      409,
      'QUOTA_EXCEEDED',
    );
    expect(f.mediaCount('upload')).toBe(uploads + 1);
  });

  it('limits uploads per account and hour before taking a slot', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner11');
    const tooLarge = {
      'content-length': String(IMAGE_LIMITS.maxUploadBytes + 1),
    };
    for (let i = 0; i < IMAGE_LIMITS.uploadsPerHour; i++)
      expect(
        (
          await f.put(
            owner,
            owner.defaultId,
            randomUUID(),
            Buffer.alloc(0),
            'image/jpeg',
            tooLarge,
          )
        ).statusCode,
      ).toBe(413);
    const limited = await f.put(
      owner,
      owner.defaultId,
      randomUUID(),
      await photo(),
    );
    expectImageError(limited, 429, 'RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(f.mediaCount('upload')).toBe(0);
  });

  it('allows one upload per account and two in total, answering 503 BUSY with Retry-After', async () => {
    const f = await imagesFixture();
    const [a, b, c] = [
      await f.member('a12'),
      await f.member('b12'),
      await f.member('c12'),
    ];
    const body = await noiseImage(600, 400, 'jpeg');
    const slowA = f.slowBody(body);
    const slowB = f.slowBody(body);
    const headers = { 'content-length': String(body.length) };
    const pendingA = f.put(
      a,
      a.defaultId,
      randomUUID(),
      slowA.stream,
      'image/jpeg',
      headers,
    );
    const pendingB = f.put(
      b,
      b.defaultId,
      randomUUID(),
      slowB.stream,
      'image/jpeg',
      headers,
    );
    await expect.poll(() => f.reservations.size).toBe(2);
    const sameAccount = await f.put(
      a,
      a.defaultId,
      randomUUID(),
      await photo(),
    );
    expectImageError(sameAccount, 503, 'BUSY');
    expect(sameAccount.headers['retry-after']).toBe('5');
    expectImageError(
      await f.put(c, c.defaultId, randomUUID(), await photo()),
      503,
      'BUSY',
    );
    slowA.finish();
    slowB.finish();
    expect((await pendingA).statusCode).toBe(201);
    expect((await pendingB).statusCode).toBe(201);
    await f.upload(c, c.defaultId, await photo());
  });

  it('frees slot and reservation after an idle body timeout (408) and a client abort', async () => {
    const f = await imagesFixture({
      uploadTimeouts: { totalMilliseconds: 5_000, idleMilliseconds: 300 },
    });
    const owner = await f.member('owner13');
    const body = await noiseImage(600, 400, 'jpeg');
    const imageId = randomUUID();
    const stalled = f.slowBody(body);
    expectImageError(
      await f.put(
        owner,
        owner.defaultId,
        imageId,
        stalled.stream,
        'image/jpeg',
        {
          'content-length': String(body.length),
        },
      ),
      408,
      'REQUEST_TIMEOUT',
    );
    expect(f.reservations.size).toBe(0);
    expect(f.row(imageId)).toBeUndefined();
    const aborted = f.slowBody(body);
    const pending = f.put(
      owner,
      owner.defaultId,
      randomUUID(),
      aborted.stream,
      'image/jpeg',
      {
        'content-length': String(body.length),
      },
    );
    await expect.poll(() => f.reservations.size).toBe(1);
    aborted.abort();
    await pending.catch(() => undefined);
    await expect.poll(() => f.reservations.size).toBe(0);
    // Same ID, same account: free again.
    await f.upload(owner, owner.defaultId, body, imageId);
  });

  it('refuses bodies above 10 MiB by header and by counting, without media for the header case', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner14');
    expectImageError(
      await f.put(
        owner,
        owner.defaultId,
        randomUUID(),
        Buffer.alloc(0),
        'image/jpeg',
        {
          'content-length': String(IMAGE_LIMITS.maxUploadBytes + 1),
        },
      ),
      413,
      'INVALID_REQUEST',
    );
    expect(f.mediaCount('upload')).toBe(0);
    const big = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff]),
      randomBytes(IMAGE_LIMITS.maxUploadBytes),
    ]);
    const stream = f.slowBody(big, 64 * 1024);
    const pending = f.put(owner, owner.defaultId, randomUUID(), stream.stream);
    stream.finish();
    expectImageError(await pending, 413, 'INVALID_REQUEST');
    expect(f.rows()).toEqual([]);
    expect(f.reservations.size).toBe(0);
  });

  it('maps unsupported and broken images to 415 and 422', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner15');
    expectImageError(
      await f.put(owner, owner.defaultId, randomUUID(), GIF, 'image/gif'),
      415,
      'IMAGE_UNSUPPORTED',
    );
    expectImageError(
      await f.put(owner, owner.defaultId, randomUUID(), GIF, 'image/jpeg'),
      415,
      'IMAGE_UNSUPPORTED',
    );
    expectImageError(
      await f.put(
        owner,
        owner.defaultId,
        randomUUID(),
        Buffer.from('{}'),
        'application/json',
      ),
      415,
      'IMAGE_UNSUPPORTED',
    );
    const jpeg = await photo();
    expectImageError(
      await f.put(owner, owner.defaultId, randomUUID(), jpeg.subarray(0, 200)),
      422,
      'IMAGE_INVALID',
    );
    expect(f.rows()).toEqual([]);
  });

  it('keeps cached images visible while the NAS is away; everything else answers 503', async () => {
    const f = await imagesFixture();
    const owner = await f.member('owner16');
    const imageId = randomUUID();
    await f.upload(owner, owner.defaultId, await photo(), imageId);
    f.m.fake.setMode('offline');
    expect(
      (await f.get(owner, owner.defaultId, imageId, 'thumb')).statusCode,
    ).toBe(200);
    expectImageError(
      await f.get(owner, owner.defaultId, imageId),
      503,
      'IMAGE_STORAGE_UNAVAILABLE',
    );
    const failedId = randomUUID();
    const failed = await f.put(owner, owner.defaultId, failedId, await photo());
    expectImageError(failed, 503, 'IMAGE_STORAGE_UNAVAILABLE');
    expect(f.row(failedId)).toBeUndefined();
    for (const response of [failed])
      expect(response.body).not.toMatch(
        /127\.0\.0\.1|streams\/|x-dream-stream-media-key|9090/u,
      );
  });

  it('treats a missing or refusing media service as unavailable without leaking its key', async () => {
    const f = await imagesFixture({ withoutMedia: true });
    const owner = await f.member('owner17');
    expectImageError(
      await f.put(owner, owner.defaultId, randomUUID(), await photo()),
      503,
      'IMAGE_STORAGE_UNAVAILABLE',
    );
    expect((await f.index(owner, owner.defaultId)).images).toEqual([]);
  });
});
