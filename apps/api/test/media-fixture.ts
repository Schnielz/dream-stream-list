import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { MediaCache } from '../src/media/cache.js';
import {
  EncodeQueue,
  encodeImage,
  type EncodedImage,
} from '../src/media/encoder.js';
import { S3ObjectStore } from '../src/media/s3-store.js';
import { MEDIA_KEY_HEADER, createMediaServer } from '../src/media/server.js';
import { startFakeS3 } from './fake-s3.js';

/**
 * A real `media` process stand-in for tests: the real HTTP server, the real
 * sharp encoder, a real cache directory and the real S3 client talking to
 * the signature-checking fake. The internal key is random per run.
 */
export interface MediaFixtureOptions {
  readonly cacheMaxBytes?: number;
  readonly encode?: (input: Buffer, type: string) => Promise<EncodedImage>;
}

export async function startMedia(options: MediaFixtureOptions = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-media-'));
  const fake = await startFakeS3();
  const store = new S3ObjectStore({
    endpoint: fake.endpoint,
    region: fake.region,
    bucket: fake.bucket,
    credentials: fake.credentials,
    connectTimeoutMilliseconds: 500,
    requestTimeoutMilliseconds: 1_000,
  });
  const cache = new MediaCache(
    join(directory, 'cache'),
    options.cacheMaxBytes ?? 50_000_000,
  );
  await cache.init();
  const internalKey = randomBytes(32).toString('base64url');
  const logs: Record<string, string | number>[] = [];
  const queue = new EncodeQueue(2);
  const server = createMediaServer({
    internalKey,
    store,
    cache,
    queue,
    encode: options.encode ?? encodeImage,
    log: (event) => logs.push(event),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;
  const call = (
    method: string,
    path: string,
    body?: Buffer,
    headers: Record<string, string> = {},
    key: string | null = internalKey,
  ) =>
    fetch(`${origin}${path}`, {
      method,
      headers: {
        ...(key === null ? {} : { [MEDIA_KEY_HEADER]: key }),
        ...headers,
      },
      ...(body ? { body: new Uint8Array(body) } : {}),
    });
  return {
    origin,
    internalKey,
    fake,
    store,
    cache,
    queue,
    logs,
    cacheDirectory: join(directory, 'cache'),
    call,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.close();
      await fake.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
export type MediaFixture = Awaited<ReturnType<typeof startMedia>>;

/** Noise so the encoded size is realistic and multi-chunk. */
export async function noiseImage(
  width: number,
  height: number,
  format: 'jpeg' | 'png' | 'webp',
  channels: 3 | 4 = 3,
): Promise<Buffer> {
  const raw = randomBytes(width * height * channels);
  const image = sharp(raw, { raw: { width, height, channels } });
  if (format === 'jpeg') return image.jpeg({ quality: 90 }).toBuffer();
  if (format === 'png') return image.png({ compressionLevel: 1 }).toBuffer();
  return image.webp({ quality: 90 }).toBuffer();
}

/** A JPEG with camera/GPS EXIF and an orientation that needs rotation. */
export async function jpegWithExif(): Promise<Buffer> {
  const plain = await sharp({
    create: {
      width: 300,
      height: 200,
      channels: 3,
      background: { r: 200, g: 30, b: 30 },
    },
  })
    .jpeg()
    .toBuffer();
  return sharp(plain)
    .withMetadata({ orientation: 6 })
    .withExifMerge({
      IFD0: {
        Make: 'SecretCam',
        Model: 'GeoLeak 3000',
        Copyright: 'privat-marker',
      },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '51/1 30/1 0/1',
        GPSLongitudeRef: 'E',
        GPSLongitude: '7/1 28/1 0/1',
      },
    })
    .jpeg()
    .toBuffer();
}

/** A large but compressible image (solid colour, optional alpha). */
export function solidImage(
  width: number,
  height: number,
  format: 'jpeg' | 'png' | 'webp',
  channels: 3 | 4 = 3,
): Promise<Buffer> {
  const image = sharp({
    create: {
      width,
      height,
      channels,
      background: { r: 10, g: 120, b: 200, alpha: 0.5 },
    },
  });
  if (format === 'jpeg') return image.jpeg().toBuffer();
  if (format === 'png') return image.png().toBuffer();
  return image.webp().toBuffer();
}

/**
 * A PNG whose header claims `width × height` but carries one tiny IDAT:
 * decoding it would allocate gigabytes, the header check must refuse it.
 */
export function pngBomb(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc(16))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export const GIF = Buffer.from(
  'R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==',
  'base64',
);
export const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>',
);
/** `ftyp heic` box: an HEIC header without content. */
export const HEIC = Buffer.concat([
  Buffer.from([0, 0, 0, 0x18]),
  Buffer.from('ftypheic\0\0\0\0mif1heic', 'latin1'),
]);
