import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readMediaConfig } from '../src/media/config.js';

/** ADR-31 §6 / Phase 0: secrets from files only, IP endpoint, no leaks. */
const SECRET = 'minio-secret-value-never-printed';
const files: Record<string, string> = {
  '/run/secrets/minio_access_key': 'dream-stream-media\n',
  '/run/secrets/minio_secret_key': `${SECRET}\n`,
  '/run/secrets/media_internal_key': `${'k'.repeat(43)}\n`,
};
const read = (path: string) => {
  const value = files[path];
  if (value === undefined) throw new Error(`ENOENT ${path}`);
  return value;
};
const environment = {
  DREAM_STREAM_MEDIA_S3_ENDPOINT: 'http://192.168.1.20:9090',
  DREAM_STREAM_MEDIA_S3_ACCESS_KEY_FILE: '/run/secrets/minio_access_key',
  DREAM_STREAM_MEDIA_S3_SECRET_KEY_FILE: '/run/secrets/minio_secret_key',
  DREAM_STREAM_MEDIA_INTERNAL_KEY_FILE: '/run/secrets/media_internal_key',
};

describe('process separation (ADR-31 §2: sharp only in media)', () => {
  it('imports sharp and the encoder only from the media entry point', () => {
    const root = fileURLToPath(new URL('../src/', import.meta.url));
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.ts'))
      .map((name) => name.replaceAll('\\', '/'));
    const importers = files.filter((name) =>
      /from '(sharp|\.{1,2}\/(media\/)?encoder\.js)'/u.test(
        readFileSync(join(root, name), 'utf8'),
      ),
    );
    expect(importers.sort()).toEqual([
      'media-server.ts',
      'media/encoder.ts',
      'media/server.ts',
    ]);
  });
});

describe('media configuration', () => {
  it('reads the decided defaults and the secrets from files', () => {
    expect(readMediaConfig(environment, read)).toEqual({
      host: '0.0.0.0',
      port: 3002,
      cacheDirectory: '/cache',
      cacheMaxBytes: 2_000_000_000,
      internalKey: 'k'.repeat(43),
      s3: {
        endpoint: 'http://192.168.1.20:9090',
        region: 'us-east-1',
        bucket: 'dream-stream',
        accessKeyId: 'dream-stream-media',
        secretAccessKey: SECRET,
      },
    });
  });

  it.each([
    [
      'a host name endpoint',
      { DREAM_STREAM_MEDIA_S3_ENDPOINT: 'http://nas.fritz.box:9090' },
    ],
    ['no endpoint', { DREAM_STREAM_MEDIA_S3_ENDPOINT: '' }],
    [
      'a missing secret file',
      { DREAM_STREAM_MEDIA_S3_SECRET_KEY_FILE: '/run/secrets/nope' },
    ],
    ['no secret variable', { DREAM_STREAM_MEDIA_S3_ACCESS_KEY_FILE: '' }],
    [
      'a short internal key',
      { DREAM_STREAM_MEDIA_INTERNAL_KEY_FILE: '/run/secrets/minio_access_key' },
    ],
    ['a bad port', { DREAM_STREAM_MEDIA_PORT: '0' }],
  ])('refuses %s without echoing any value', (_label, override) => {
    let message = '';
    try {
      readMediaConfig({ ...environment, ...override }, read);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/^DREAM_STREAM_MEDIA_/u);
    for (const secret of [
      SECRET,
      'dream-stream-media\n',
      'k'.repeat(43),
      'nas.fritz.box',
      '/run/secrets',
    ])
      expect(message).not.toContain(secret);
  });

  it('refuses secret files with more than one line', () => {
    expect(() =>
      readMediaConfig(environment, (path) =>
        path.endsWith('secret_key') ? 'a\nb\n' : read(path),
      ),
    ).toThrow(
      'DREAM_STREAM_MEDIA_S3_SECRET_KEY_FILE must contain exactly one line.',
    );
  });
});
