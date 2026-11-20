import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  S3ObjectStore,
  StorageUnavailableError,
  parseListObjectsV2,
  parseS3Endpoint,
} from '../src/media/s3-store.js';
import { encodePath, sha256Hex, signV4 } from '../src/media/sigv4.js';
import { objectKey, parseObjectKey } from '../src/media/keys.js';
import { startFakeS3 } from './fake-s3.js';

/**
 * ADR-31 §6: the minimal S3 client of `media`. The signer is anchored to
 * the published AWS Signature V4 examples for S3 (independent of the fake);
 * the store runs against the in-process fake that verifies every signature.
 */
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const AWS_EXAMPLE = {
  credentials: {
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  },
  region: 'us-east-1',
  date: new Date('2013-05-24T00:00:00Z'),
  host: 'examplebucket.s3.amazonaws.com',
};

describe('SigV4 signer (AWS S3 reference examples)', () => {
  it('signs GET Object with a Range header', () => {
    const payloadHash = sha256Hex('');
    expect(
      signV4({
        method: 'GET',
        path: '/test.txt',
        query: {},
        headers: {
          host: AWS_EXAMPLE.host,
          range: 'bytes=0-9',
          'x-amz-content-sha256': payloadHash,
          'x-amz-date': '20130524T000000Z',
        },
        payloadHash,
        credentials: AWS_EXAMPLE.credentials,
        region: AWS_EXAMPLE.region,
        date: AWS_EXAMPLE.date,
      }),
    ).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  it('signs PUT Object with an encoded path and payload hash', () => {
    const payloadHash = sha256Hex('Welcome to Amazon S3.');
    expect(payloadHash).toBe(
      '44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072',
    );
    expect(
      signV4({
        method: 'PUT',
        path: encodePath(['test$file.text']),
        query: {},
        headers: {
          date: 'Fri, 24 May 2013 00:00:00 GMT',
          host: AWS_EXAMPLE.host,
          'x-amz-content-sha256': payloadHash,
          'x-amz-date': '20130524T000000Z',
          'x-amz-storage-class': 'REDUCED_REDUNDANCY',
        },
        payloadHash,
        credentials: AWS_EXAMPLE.credentials,
        region: AWS_EXAMPLE.region,
        date: AWS_EXAMPLE.date,
      }),
    ).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class, Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd',
    );
  });

  it('signs a bucket listing with sorted query parameters', () => {
    const payloadHash = sha256Hex('');
    expect(
      signV4({
        method: 'GET',
        path: '/',
        query: { prefix: 'J', 'max-keys': '2' },
        headers: {
          host: AWS_EXAMPLE.host,
          'x-amz-content-sha256': payloadHash,
          'x-amz-date': '20130524T000000Z',
        },
        payloadHash,
        credentials: AWS_EXAMPLE.credentials,
        region: AWS_EXAMPLE.region,
        date: AWS_EXAMPLE.date,
      }),
    ).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7',
    );
  });
});

describe('S3 endpoint configuration', () => {
  it('accepts only scheme plus IP literal and port', () => {
    expect(parseS3Endpoint('http://192.168.1.20:9090')).toEqual({
      protocol: 'http:',
      hostname: '192.168.1.20',
      port: 9090,
      host: '192.168.1.20:9090',
    });
    expect(parseS3Endpoint('https://[fd00::1]:9000').hostname).toBe('fd00::1');
    for (const bad of [
      'http://nas.local:9090',
      'http://localhost:9090',
      'http://192.168.1.20:9090/minio',
      'http://user:pass@192.168.1.20:9090',
      'http://192.168.1.20:9090?x=1',
      'ftp://192.168.1.20',
      '192.168.1.20:9090',
    ])
      expect(() => parseS3Endpoint(bad), bad).toThrow();
  });

  it('builds keys only from UUIDs and recognises only its own keys', () => {
    const stream = `stream-${randomUUID()}`;
    const image = randomUUID();
    expect(objectKey(stream, image, 'thumb')).toBe(
      `streams/${stream}/${image}/thumb.webp`,
    );
    expect(() => objectKey('../x', image, 'full')).toThrow();
    expect(() => objectKey(stream, `${image}/..`, 'full')).toThrow();
    expect(() => objectKey(stream, image, 'original' as never)).toThrow();
    expect(parseObjectKey(`streams/${stream}/${image}/full.webp`)).toEqual({
      streamId: stream,
      imageId: image,
      variant: 'full',
    });
    for (const foreign of [
      'other/x',
      `streams/${stream}/${image}/full.png`,
      `streams/x/${image}/full.webp`,
      `streams/${image}/${image}/full.webp`,
      `streams/${stream}/${image}/full.webp/extra`,
    ])
      expect(parseObjectKey(foreign), foreign).toBeNull();
  });

  it('parses ListObjectsV2 including continuation and refuses junk', () => {
    expect(
      parseListObjectsV2(
        '<ListBucketResult><IsTruncated>true</IsTruncated><Contents><Key>streams/a&amp;b</Key><LastModified>2026-11-19T10:00:00.000Z</LastModified></Contents><NextContinuationToken>tok&amp;1</NextContinuationToken></ListBucketResult>',
      ),
    ).toEqual({
      objects: [
        { key: 'streams/a&b', lastModified: '2026-11-19T10:00:00.000Z' },
      ],
      cursor: 'tok&1',
    });
    expect(() => parseListObjectsV2('<Error/>')).toThrow(
      StorageUnavailableError,
    );
    expect(() =>
      parseListObjectsV2(
        '<ListBucketResult><IsTruncated>true</IsTruncated></ListBucketResult>',
      ),
    ).toThrow(StorageUnavailableError);
  });
});

describe('S3ObjectStore against the signature-checking fake', () => {
  async function setup(pageSize?: number) {
    const fake = await startFakeS3(pageSize ? { pageSize } : {});
    const store = new S3ObjectStore({
      endpoint: fake.endpoint,
      region: fake.region,
      bucket: fake.bucket,
      credentials: fake.credentials,
      connectTimeoutMilliseconds: 500,
      requestTimeoutMilliseconds: 800,
    });
    cleanups.push(async () => {
      store.close();
      await fake.close();
    });
    return { fake, store };
  }
  const key = () => objectKey(`stream-${randomUUID()}`, randomUUID(), 'full');

  it('puts, streams back, lists and deletes objects with valid signatures', async () => {
    const { fake, store } = await setup();
    const k = key();
    // Larger than one chunk: delivered as a stream, never buffered here.
    const body = randomBytes(200 * 1024);
    await store.put(k, body, 'image/webp');
    const object = await store.get(k);
    expect(object?.length).toBe(body.length);
    const chunks: Buffer[] = [];
    let reads = 0;
    for await (const chunk of object!.body) {
      reads++;
      chunks.push(chunk as Buffer);
    }
    expect(reads).toBeGreaterThan(1);
    expect(Buffer.concat(chunks).equals(body)).toBe(true);
    expect(await store.list('streams/', null)).toMatchObject({
      objects: [{ key: k }],
      cursor: null,
    });
    await store.remove(k);
    await store.remove(k); // idempotent
    expect(await store.get(k)).toBeNull();
    expect(fake.signatureFailures).toBe(0);
  });

  it('pages through listings with the continuation token', async () => {
    const { store } = await setup(2);
    const keys = Array.from({ length: 5 }, key).sort();
    for (const k of keys) await store.put(k, Buffer.from('x'), 'image/webp');
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await store.list('streams/', cursor);
      seen.push(...page.objects.map((o) => o.key));
      cursor = page.cursor;
      pages++;
    } while (cursor !== null);
    expect(pages).toBe(3);
    expect(seen).toEqual(keys);
  });

  it('reports an unreachable, hanging or failing NAS without details', async () => {
    const { fake, store } = await setup();
    const k = key();
    for (const mode of ['offline', 'hang', 'error'] as const) {
      fake.setMode(mode);
      const failures = await Promise.allSettled([
        store.put(k, Buffer.from('x'), 'image/webp'),
        store.get(k),
        store.remove(k),
        store.list('streams/', null),
      ]);
      for (const failure of failures) {
        expect(failure.status, mode).toBe('rejected');
        const reason = (failure as PromiseRejectedResult).reason as Error;
        expect(reason).toBeInstanceOf(StorageUnavailableError);
        expect(reason.message).not.toMatch(/127\.0\.0\.1|streams\/|fake/u);
      }
    }
    fake.setMode('ok');
    fake.setFailPut(() => true);
    await expect(
      store.put(k, Buffer.from('x'), 'image/webp'),
    ).rejects.toBeInstanceOf(StorageUnavailableError);
  });

  it('is rejected by the server with wrong credentials or region', async () => {
    const { fake } = await setup();
    for (const variant of [
      { credentials: { ...fake.credentials, secretAccessKey: 'wrong' } },
      { region: 'eu-central-1' },
    ]) {
      const store = new S3ObjectStore({
        endpoint: fake.endpoint,
        region: fake.region,
        bucket: fake.bucket,
        credentials: fake.credentials,
        ...variant,
      });
      cleanups.push(() => store.close());
      await expect(
        store.put(key(), Buffer.from('x'), 'image/webp'),
      ).rejects.toBeInstanceOf(StorageUnavailableError);
    }
    expect(fake.signatureFailures).toBe(2);
    expect(fake.keys()).toEqual([]);
  });
});
