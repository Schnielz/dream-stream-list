import { readFileSync } from 'node:fs';
import { parseS3Endpoint } from './s3-store.js';

/**
 * Configuration of the `media` service (ADR-31 §6, Phase-0 results). The
 * endpoint is an IP literal; credentials and the internal key come only
 * from files (`*_FILE`, Docker secrets) and are never logged or echoed –
 * every error message here names the variable, never its value.
 */
export interface MediaConfig {
  readonly host: string;
  readonly port: number;
  readonly cacheDirectory: string;
  readonly cacheMaxBytes: number;
  readonly internalKey: string;
  readonly s3: {
    readonly endpoint: string;
    readonly region: string;
    readonly bucket: string;
    readonly accessKeyId: string;
    readonly secretAccessKey: string;
  };
}

export const MEDIA_DEFAULTS = {
  port: 3002,
  region: 'us-east-1',
  bucket: 'dream-stream',
  cacheDirectory: '/cache',
  /** Decision 5: 2 GB on the Pi SSD. */
  cacheMaxBytes: 2_000_000_000,
} as const;

/** The internal api↔media key: random, at least 32 bytes (ADR-31 §6). */
export const MIN_INTERNAL_KEY_LENGTH = 32;

export type ReadSecret = (path: string) => string;
const readSecretFile: ReadSecret = (path) => readFileSync(path, 'utf8');

export function readSecret(
  environment: NodeJS.ProcessEnv,
  variable: string,
  read: ReadSecret = readSecretFile,
): string {
  const path = environment[variable];
  if (!path) throw new Error(`${variable} must name a secret file.`);
  let value: string;
  try {
    value = read(path);
  } catch {
    throw new Error(`${variable} could not be read.`);
  }
  // A trailing newline from `echo … > file` is not part of the secret.
  const trimmed = value.replace(/\r?\n$/u, '');
  if (trimmed.length === 0 || /[\r\n]/u.test(trimmed))
    throw new Error(`${variable} must contain exactly one line.`);
  return trimmed;
}

export function readInternalKey(
  environment: NodeJS.ProcessEnv,
  read: ReadSecret = readSecretFile,
): string {
  const key = readSecret(
    environment,
    'DREAM_STREAM_MEDIA_INTERNAL_KEY_FILE',
    read,
  );
  if (Buffer.byteLength(key, 'utf8') < MIN_INTERNAL_KEY_LENGTH)
    throw new Error(
      `DREAM_STREAM_MEDIA_INTERNAL_KEY_FILE must hold at least ${MIN_INTERNAL_KEY_LENGTH} bytes.`,
    );
  return key;
}

export function readMediaConfig(
  environment: NodeJS.ProcessEnv,
  read: ReadSecret = readSecretFile,
): MediaConfig {
  const endpoint = environment['DREAM_STREAM_MEDIA_S3_ENDPOINT'];
  if (!endpoint) throw new Error('DREAM_STREAM_MEDIA_S3_ENDPOINT is required.');
  try {
    parseS3Endpoint(endpoint);
  } catch (error) {
    throw new Error(
      `DREAM_STREAM_MEDIA_S3_ENDPOINT is invalid: ${(error as Error).message}`,
      { cause: error },
    );
  }
  return {
    host: environment['DREAM_STREAM_MEDIA_HOST'] ?? '0.0.0.0',
    port: readInteger(
      environment['DREAM_STREAM_MEDIA_PORT'],
      'DREAM_STREAM_MEDIA_PORT',
      MEDIA_DEFAULTS.port,
      1,
      65_535,
    ),
    cacheDirectory:
      environment['DREAM_STREAM_MEDIA_CACHE_DIR'] ??
      MEDIA_DEFAULTS.cacheDirectory,
    cacheMaxBytes: readInteger(
      environment['DREAM_STREAM_MEDIA_CACHE_MAX_BYTES'],
      'DREAM_STREAM_MEDIA_CACHE_MAX_BYTES',
      MEDIA_DEFAULTS.cacheMaxBytes,
      1_000_000,
      100_000_000_000,
    ),
    internalKey: readInternalKey(environment, read),
    s3: {
      endpoint,
      region:
        environment['DREAM_STREAM_MEDIA_S3_REGION'] ?? MEDIA_DEFAULTS.region,
      bucket:
        environment['DREAM_STREAM_MEDIA_S3_BUCKET'] ?? MEDIA_DEFAULTS.bucket,
      accessKeyId: readSecret(
        environment,
        'DREAM_STREAM_MEDIA_S3_ACCESS_KEY_FILE',
        read,
      ),
      secretAccessKey: readSecret(
        environment,
        'DREAM_STREAM_MEDIA_S3_SECRET_KEY_FILE',
        read,
      ),
    },
  };
}

function readInteger(
  value: string | undefined,
  variable: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (
    !/^[1-9][0-9]*$/u.test(value) ||
    !Number.isSafeInteger(parsed) ||
    parsed < minimum ||
    parsed > maximum
  )
    throw new Error(
      `${variable} must be an integer from ${minimum} to ${maximum}.`,
    );
  return parsed;
}
