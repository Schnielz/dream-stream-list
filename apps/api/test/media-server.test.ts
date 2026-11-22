import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { objectKey } from '../src/media/keys.js';
import {
  GIF,
  HEIC,
  SVG,
  jpegWithExif,
  noiseImage,
  pngBomb,
  solidImage,
  startMedia,
  type MediaFixture,
} from './media-fixture.js';

/**
 * ADR-31 §2/§6/§7: the `media` service with the real sharp encoder, a real
 * cache directory and the signature-checking S3 fake.
 */
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
async function media(options: Parameters<typeof startMedia>[0] = {}) {
  const fixture = await startMedia(options);
  cleanups.push(fixture.close);
  return fixture;
}
const ids = () => ({
  streamId: `stream-${randomUUID()}`,
  imageId: randomUUID(),
});
const upload = (
  m: MediaFixture,
  streamId: string,
  imageId: string,
  body: Buffer,
  type = 'image/jpeg',
) =>
  m.call('PUT', `/internal/images/${streamId}/${imageId}`, body, {
    'content-type': type,
  });

describe('media authentication (ADR-31 §6)', () => {
  it('refuses every internal call without or with a wrong key, health stays open', async () => {
    const m = await media();
    const { streamId, imageId } = ids();
    const paths: [string, string][] = [
      ['PUT', `/internal/images/${streamId}/${imageId}`],
      ['GET', `/internal/images/${streamId}/${imageId}/thumb`],
      ['DELETE', `/internal/images/${streamId}/${imageId}?purge=1`],
      ['GET', '/internal/objects'],
    ];
    for (const key of [null, '', 'wrong', `${m.internalKey}x`]) {
      for (const [method, path] of paths) {
        const response = await m.call(method, path, undefined, {}, key);
        expect(response.status, `${method} ${path}`).toBe(401);
        expect(await response.json()).toEqual({ error: 'unauthorized' });
      }
    }
    expect(m.fake.calls).toEqual([]);
    const health = await m.call('GET', '/health', undefined, {}, null);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: 'ok' });
  });

  it('accepts only UUIDs and the two variants before building a key', async () => {
    const m = await media();
    const { streamId, imageId } = ids();
    for (const path of [
      `/internal/images/..%2F..%2Fetc/${imageId}/full`,
      `/internal/images/${streamId}/not-a-uuid/full`,
      `/internal/images/${streamId.toUpperCase()}/${imageId}/full`,
      `/internal/images/${streamId.slice('stream-'.length)}/${imageId}/full`,
      `/internal/images/${streamId}/${imageId}/original`,
    ])
      expect((await m.call('GET', path)).status, path).toBe(400);
    expect(
      (
        await m.call(
          'DELETE',
          `/internal/images/${streamId}/${imageId}?purge=yes`,
        )
      ).status,
    ).toBe(400);
    expect(m.fake.calls).toEqual([]);
  });
});

describe('re-encoding (ADR-31 §2)', () => {
  it('drops EXIF/GPS/ICC/XMP, auto-rotates and stores full and thumb as WebP', async () => {
    const m = await media();
    const { streamId, imageId } = ids();
    const input = await jpegWithExif();
    expect(input.includes(Buffer.from('privat-marker'))).toBe(true);
    const response = await upload(m, streamId, imageId, input);
    expect(response.status).toBe(200);
    const result = (await response.json()) as Record<string, number>;
    // Orientation 6: the 300×200 pixels are shown as 200×300.
    expect(result).toMatchObject({ width: 200, height: 300 });
    const full = m.fake.objects.get(objectKey(streamId, imageId, 'full'))!.body;
    const thumb = m.fake.objects.get(
      objectKey(streamId, imageId, 'thumb'),
    )!.body;
    expect(result['fullBytes']).toBe(full.length);
    expect(result['thumbBytes']).toBe(thumb.length);
    for (const bytes of [full, thumb]) {
      expect(bytes.toString('latin1', 8, 12)).toBe('WEBP');
      for (const marker of [
        'privat-marker',
        'SecretCam',
        'GeoLeak',
        'Exif',
        'EXIF',
        'ICCP',
        'XMP ',
      ])
        expect(bytes.includes(Buffer.from(marker)), marker).toBe(false);
      const meta = await sharp(bytes).metadata();
      expect(meta.exif).toBeUndefined();
      expect(meta.icc).toBeUndefined();
      expect(meta.xmp).toBeUndefined();
      expect(meta.orientation).toBeUndefined();
    }
    expect((await sharp(full).metadata()).width).toBe(200);
  });

  it('bounds the full image to 2048 px and the thumbnail to 480 px, never upscales, keeps alpha', async () => {
    const m = await media();
    const big = ids();
    const response = await upload(
      m,
      big.streamId,
      big.imageId,
      await solidImage(3000, 1500, 'png', 4),
      'image/png',
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ width: 2048, height: 1024 });
    const thumb = await sharp(
      m.fake.objects.get(objectKey(big.streamId, big.imageId, 'thumb'))!.body,
    ).metadata();
    expect([thumb.width, thumb.height, thumb.hasAlpha]).toEqual([
      480,
      240,
      true,
    ]);
    const small = ids();
    const smallResponse = await upload(
      m,
      small.streamId,
      small.imageId,
      await noiseImage(120, 80, 'webp'),
      'image/webp',
    );
    expect(await smallResponse.json()).toMatchObject({
      width: 120,
      height: 80,
    });
  });

  it.each([
    ['GIF', GIF, 'image/jpeg'],
    ['SVG', SVG, 'image/png'],
    ['HEIC', HEIC, 'image/jpeg'],
    ['plain text', Buffer.from('hello'), 'image/webp'],
  ])('refuses %s by its magic bytes with 415', async (_name, body, type) => {
    const m = await media();
    const { streamId, imageId } = ids();
    const response = await upload(m, streamId, imageId, body, type);
    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({ error: 'unsupported' });
    expect(m.fake.keys()).toEqual([]);
  });

  it('refuses bytes that contradict the declared type and unknown types', async () => {
    const m = await media();
    const { streamId, imageId } = ids();
    const jpeg = await noiseImage(20, 20, 'jpeg');
    for (const type of ['image/png', 'image/gif', 'application/octet-stream'])
      expect(
        (await upload(m, streamId, imageId, jpeg, type)).status,
        type,
      ).toBe(415);
    expect(m.fake.keys()).toEqual([]);
  });

  it('refuses a pixel bomb from its header with 422 and truncated data with 422', async () => {
    const m = await media();
    const { streamId, imageId } = ids();
    const started = Date.now();
    const bomb = await upload(
      m,
      streamId,
      imageId,
      pngBomb(30_000, 30_000),
      'image/png',
    );
    expect(bomb.status).toBe(422);
    // Nine hundred megapixels were never decoded.
    expect(Date.now() - started).toBeLessThan(5_000);
    const jpeg = await noiseImage(200, 200, 'jpeg');
    const truncated = await upload(
      m,
      streamId,
      imageId,
      jpeg.subarray(0, jpeg.length / 2),
    );
    expect(truncated.status).toBe(422);
    expect(m.fake.keys()).toEqual([]);
  });

  it('refuses bodies above 10 MiB with 413', async () => {
    const m = await media();
    const { streamId, imageId } = ids();
    const response = await upload(
      m,
      streamId,
      imageId,
      Buffer.concat([
        Buffer.from([0xff, 0xd8, 0xff]),
        randomBytes(10 * 1024 * 1024),
      ]),
    );
    expect(response.status).toBe(413);
    expect(m.fake.keys()).toEqual([]);
  });

  it('admits two jobs (one encoding, one waiting) and answers a third with 503 busy', async () => {
    let releaseEncoding!: () => void;
    const gate = new Promise<void>((resolve) => (releaseEncoding = resolve));
    let running = 0;
    let maxRunning = 0;
    const m = await media({
      encode: async () => {
        running++;
        maxRunning = Math.max(maxRunning, running);
        await gate;
        running--;
        return {
          full: Buffer.from('RIFF0000WEBPfull'),
          thumb: Buffer.from('RIFF0000WEBPthumb'),
          width: 1,
          height: 1,
        };
      },
    });
    const body = await noiseImage(10, 10, 'jpeg');
    const first = upload(m, `stream-${randomUUID()}`, randomUUID(), body);
    const second = upload(m, `stream-${randomUUID()}`, randomUUID(), body);
    await expect.poll(() => m.queue.size).toBe(2);
    const third = await upload(m, `stream-${randomUUID()}`, randomUUID(), body);
    expect(third.status).toBe(503);
    expect(await third.json()).toEqual({ error: 'busy' });
    releaseEncoding();
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    expect(maxRunning).toBe(1);
    expect(m.queue.size).toBe(0);
  });
});

describe('storage and delivery (ADR-31 §6/§7)', () => {
  it('writes both objects, caches the thumbnail and streams the full image from MinIO, then from the cache', async () => {
    const m = await media();
    const { streamId, imageId } = ids();
    expect(
      (await upload(m, streamId, imageId, await noiseImage(1600, 1200, 'jpeg')))
        .status,
    ).toBe(200);
    expect(m.fake.keys()).toEqual(
      [
        objectKey(streamId, imageId, 'full'),
        objectKey(streamId, imageId, 'thumb'),
      ].sort(),
    );
    const stored = m.fake.objects.get(
      objectKey(streamId, imageId, 'full'),
    )!.body;
    // Bigger than one 16-KiB chunk of the fake: streamed through.
    expect(stored.length).toBeGreaterThan(64 * 1024);
    const thumb = await m.call(
      'GET',
      `/internal/images/${streamId}/${imageId}/thumb`,
    );
    expect(thumb.headers.get('x-dream-stream-media-cache')).toBe('hit');
    const first = await m.call(
      'GET',
      `/internal/images/${streamId}/${imageId}/full`,
    );
    expect(first.status).toBe(200);
    expect(first.headers.get('content-type')).toBe('image/webp');
    expect(first.headers.get('x-dream-stream-media-cache')).toBe('miss');
    expect(Buffer.from(await first.arrayBuffer()).equals(stored)).toBe(true);
    await expect
      .poll(() => readdirSync(join(m.cacheDirectory, streamId)).sort())
      .toEqual([`${imageId}.full.webp`, `${imageId}.thumb.webp`]);
    m.fake.setMode('offline');
    const second = await m.call(
      'GET',
      `/internal/images/${streamId}/${imageId}/full`,
    );
    expect(second.headers.get('x-dream-stream-media-cache')).toBe('hit');
    expect(Buffer.from(await second.arrayBuffer()).equals(stored)).toBe(true);
  });

  it('serves cached images while the NAS is away and answers 503 otherwise, uploads 503', async () => {
    const m = await media();
    const { streamId, imageId } = ids();
    await upload(m, streamId, imageId, await noiseImage(300, 300, 'jpeg'));
    m.fake.setMode('offline');
    expect(
      (await m.call('GET', `/internal/images/${streamId}/${imageId}/thumb`))
        .status,
    ).toBe(200);
    const uncached = await m.call(
      'GET',
      `/internal/images/${streamId}/${imageId}/full`,
    );
    expect(uncached.status).toBe(503);
    expect(await uncached.json()).toEqual({ error: 'storage' });
    const other = ids();
    const failed = await upload(
      m,
      other.streamId,
      other.imageId,
      await noiseImage(30, 30, 'jpeg'),
    );
    expect(failed.status).toBe(503);
    expect(m.logs).toContainEqual({ media: 'storage_unavailable' });
    expect(JSON.stringify(m.logs)).not.toMatch(
      new RegExp(`${streamId}|${other.imageId}|127\\.0\\.0\\.1`, 'u'),
    );
  });

  it('removes the first object when the second PutObject fails', async () => {
    const m = await media();
    const { streamId, imageId } = ids();
    m.fake.setFailPut((key) => key.endsWith('thumb.webp'));
    const response = await upload(
      m,
      streamId,
      imageId,
      await noiseImage(50, 50, 'jpeg'),
    );
    expect(response.status).toBe(503);
    expect(m.fake.keys()).toEqual([]);
  });

  it('answers 404 for a missing object and never caches it', async () => {
    const m = await media();
    const { streamId, imageId } = ids();
    expect(
      (await m.call('GET', `/internal/images/${streamId}/${imageId}/full`))
        .status,
    ).toBe(404);
    expect(m.cache.usedBytes).toBe(0);
  });

  it('deletes objects and cache idempotently; only purge writes a tombstone that survives restarts', async () => {
    const m = await media();
    const plain = ids();
    await upload(
      m,
      plain.streamId,
      plain.imageId,
      await noiseImage(40, 40, 'jpeg'),
    );
    for (let i = 0; i < 2; i++)
      expect(
        (
          await m.call(
            'DELETE',
            `/internal/images/${plain.streamId}/${plain.imageId}`,
          )
        ).status,
      ).toBe(204);
    expect(m.fake.keys()).toEqual([]);
    expect(readdirSync(join(m.cacheDirectory, plain.streamId))).toEqual([]);

    const purged = ids();
    await upload(
      m,
      purged.streamId,
      purged.imageId,
      await noiseImage(40, 40, 'jpeg'),
    );
    expect(
      (
        await m.call(
          'DELETE',
          `/internal/images/${purged.streamId}/${purged.imageId}?purge=1`,
        )
      ).status,
    ).toBe(204);
    expect(readdirSync(join(m.cacheDirectory, purged.streamId))).toEqual([
      `${purged.imageId}.purged`,
    ]);
    // Even if an old version still answered (restore case), a tombstoned
    // image is never delivered or cached again.
    m.fake.objects.set(objectKey(purged.streamId, purged.imageId, 'full'), {
      body: Buffer.from('late'),
      lastModified: new Date(),
    });
    expect(
      (
        await m.call(
          'GET',
          `/internal/images/${purged.streamId}/${purged.imageId}/full`,
        )
      ).status,
    ).toBe(404);
    await m.cache.init(); // restart: tombstone still there
    expect(await m.cache.isPurged(purged.streamId, purged.imageId)).toBe(true);
    // A PUT for the same pair clears it defensively (restore only).
    expect(
      (
        await upload(
          m,
          purged.streamId,
          purged.imageId,
          await noiseImage(40, 40, 'jpeg'),
        )
      ).status,
    ).toBe(200);
    expect(await m.cache.isPurged(purged.streamId, purged.imageId)).toBe(false);
  });

  it('keeps a delivery that started before a purge out of the cache', async () => {
    const m = await media();
    const { streamId, imageId } = ids();
    await upload(m, streamId, imageId, await noiseImage(1200, 900, 'jpeg'));
    m.fake.setChunkDelay(30);
    const delivery = m.call(
      'GET',
      `/internal/images/${streamId}/${imageId}/full`,
    );
    await expect
      .poll(
        () =>
          m.fake.calls.filter(
            (c) => c.method === 'GET' && c.key?.endsWith('full.webp'),
          ).length,
      )
      .toBe(1);
    expect(
      (
        await m.call(
          'DELETE',
          `/internal/images/${streamId}/${imageId}?purge=1`,
        )
      ).status,
    ).toBe(204);
    const response = await delivery;
    // The answer to a reader who was entitled at the start may finish.
    expect(response.status).toBe(200);
    await response.arrayBuffer();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(readdirSync(join(m.cacheDirectory, streamId))).toEqual([
      `${imageId}.purged`,
    ]);
  });

  it('lists objects as (stream, image) pairs with their age and ignores foreign keys', async () => {
    const m = await media();
    const a = ids();
    await upload(m, a.streamId, a.imageId, await noiseImage(30, 30, 'jpeg'));
    m.fake.objects.set(`streams/${randomUUID()}/${randomUUID()}/full.webp`, {
      body: Buffer.from('x'),
      lastModified: new Date(),
    });
    const response = await m.call('GET', '/internal/objects');
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      objects: { streamId: string; imageId: string; lastModified: string }[];
      cursor: string | null;
    };
    expect(body.cursor).toBeNull();
    expect(body.objects).toEqual([
      { ...a, lastModified: expect.any(String) as string },
    ]);
    expect(m.logs).toContainEqual({
      media: 'foreign_objects_ignored',
      count: 1,
    });
  });

  it('never stores client file names: keys and cache names are UUID-only', async () => {
    const m = await media();
    const { streamId, imageId } = ids();
    await m.call(
      'PUT',
      `/internal/images/${streamId}/${imageId}`,
      await noiseImage(20, 20, 'jpeg'),
      {
        'content-type': 'image/jpeg',
        'content-disposition': 'attachment; filename="IMG_0001.jpg"',
      },
    );
    for (const key of m.fake.keys())
      expect(key).toMatch(
        /^streams\/stream-[0-9a-f-]{36}\/[0-9a-f-]{36}\/(full|thumb)\.webp$/u,
      );
    const thumb = readFileSync(
      join(m.cacheDirectory, streamId, `${imageId}.thumb.webp`),
    );
    expect(thumb.toString('latin1', 8, 12)).toBe('WEBP');
  });
});

describe('media copy for item transfers (#273, ADR-34 §4)', () => {
  const copyPath = (
    from: { streamId: string; imageId: string },
    to: { streamId: string; imageId: string },
  ) =>
    `/internal/copies/${from.streamId}/${from.imageId}/${to.streamId}/${to.imageId}`;

  it('copies both stored variants byte for byte without re-encoding', async () => {
    const m = await media();
    const from = ids();
    const to = ids();
    expect(
      (
        await upload(
          m,
          from.streamId,
          from.imageId,
          await noiseImage(80, 60, 'jpeg'),
        )
      ).status,
    ).toBe(200);
    const response = await m.call('POST', copyPath(from, to));
    expect(response.status).toBe(200);
    const sizes = (await response.json()) as {
      fullBytes: number;
      thumbBytes: number;
    };
    for (const variant of ['full', 'thumb'] as const) {
      const original = m.fake.objects.get(
        objectKey(from.streamId, from.imageId, variant),
      )!.body;
      const copy = m.fake.objects.get(
        objectKey(to.streamId, to.imageId, variant),
      )!.body;
      expect(copy.equals(original)).toBe(true);
      expect(copy.length).toBe(
        variant === 'full' ? sizes.fullBytes : sizes.thumbBytes,
      );
    }
  });

  it('refuses unauthenticated calls, invalid IDs and a copy onto itself', async () => {
    const m = await media();
    const from = ids();
    const to = ids();
    expect(
      (await m.call('POST', copyPath(from, to), undefined, {}, 'x')).status,
    ).toBe(401);
    for (const path of [
      copyPath({ ...from, imageId: 'not-a-uuid' }, to),
      copyPath(from, { ...to, streamId: 'stream-1' }),
      copyPath(from, from),
    ])
      expect((await m.call('POST', path)).status, path).toBe(400);
    expect(m.fake.calls).toEqual([]);
  });

  it('answers 404 for a missing or purged source and leaves no half copy', async () => {
    const m = await media();
    const from = ids();
    const to = ids();
    expect((await m.call('POST', copyPath(from, to))).status).toBe(404);
    expect(
      (
        await upload(
          m,
          from.streamId,
          from.imageId,
          await noiseImage(40, 40, 'jpeg'),
        )
      ).status,
    ).toBe(200);
    // Thumb missing: the already written full copy is removed again.
    await m.store.remove(objectKey(from.streamId, from.imageId, 'thumb'));
    expect((await m.call('POST', copyPath(from, to))).status).toBe(404);
    expect(m.fake.keys().filter((key) => key.includes(to.imageId))).toEqual([]);
    const purged = ids();
    expect(
      (
        await upload(
          m,
          purged.streamId,
          purged.imageId,
          await noiseImage(40, 40, 'jpeg'),
        )
      ).status,
    ).toBe(200);
    await m.cache.markPurged(purged.streamId, purged.imageId);
    expect((await m.call('POST', copyPath(purged, to))).status).toBe(404);
  });

  it('answers 503 and removes the first variant when the NAS fails on the second', async () => {
    const m = await media();
    const from = ids();
    const to = ids();
    expect(
      (
        await upload(
          m,
          from.streamId,
          from.imageId,
          await noiseImage(40, 40, 'jpeg'),
        )
      ).status,
    ).toBe(200);
    m.fake.setFailPut(
      (key) => key.includes(to.imageId) && key.endsWith('thumb.webp'),
    );
    expect((await m.call('POST', copyPath(from, to))).status).toBe(503);
    expect(m.fake.keys().filter((key) => key.includes(to.imageId))).toEqual([]);
  });
});
