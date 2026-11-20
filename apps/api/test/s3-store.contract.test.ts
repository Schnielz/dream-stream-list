import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { objectKey } from '../src/media/keys.js';
import { S3ObjectStore } from '../src/media/s3-store.js';

/**
 * Opt-in adapter contract against a separately started S3 implementation
 * (ADR-31: tests never reach the NAS). Runs only when
 * `DREAM_STREAM_S3_CONTRACT_ENDPOINT` names a local IP endpoint with an
 * existing bucket, e.g. moto (`moto_server -H 127.0.0.1 -p 9199`); see
 * docs/operations/MEDIA-MINIO.md. Not part of `npm run check`; the regular
 * suite uses the in-process fake (`fake-s3.ts`).
 */
const endpoint = process.env['DREAM_STREAM_S3_CONTRACT_ENDPOINT'];

describe.skipIf(!endpoint)(
  'S3ObjectStore contract (external S3 implementation)',
  () => {
    const store = new S3ObjectStore({
      endpoint: endpoint ?? 'http://127.0.0.1:1',
      region: process.env['DREAM_STREAM_S3_CONTRACT_REGION'] ?? 'us-east-1',
      bucket: process.env['DREAM_STREAM_S3_CONTRACT_BUCKET'] ?? 'dream-stream',
      credentials: {
        accessKeyId:
          process.env['DREAM_STREAM_S3_CONTRACT_ACCESS_KEY'] ?? 'contract',
        secretAccessKey:
          process.env['DREAM_STREAM_S3_CONTRACT_SECRET_KEY'] ??
          'contract-secret',
      },
    });
    afterAll(() => store.close());
    const key = objectKey(`stream-${randomUUID()}`, randomUUID(), 'full');

    it('round-trips an object larger than one chunk, lists and deletes it idempotently', async () => {
      const body = randomBytes(300 * 1024);
      await store.put(key, body, 'image/webp');
      const object = await store.get(key);
      expect(object?.length).toBe(body.length);
      const chunks: Buffer[] = [];
      for await (const chunk of object!.body) chunks.push(chunk as Buffer);
      expect(Buffer.concat(chunks).equals(body)).toBe(true);
      const page = await store.list('streams/', null);
      expect(page.objects.map((o) => o.key)).toContain(key);
      expect(page.objects.find((o) => o.key === key)?.lastModified).toMatch(
        /^\d{4}-\d{2}-\d{2}T/u,
      );
      await store.remove(key);
      await store.remove(key);
      expect(await store.get(key)).toBeNull();
    });
  },
);
