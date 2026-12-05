import http, { type IncomingMessage } from 'node:http';
import type { Readable } from 'node:stream';
import type { ImageVariant } from '@dream-stream/contracts';

/**
 * The API's view of the internal `media` service (ADR-31 §4/§6). Only
 * validated `(streamId, imageId, variant)` are passed on; every call carries
 * the shared internal key. Failures never expose the media answer, the key
 * or any address to clients.
 */
export interface MediaUploadResult {
  readonly width: number;
  readonly height: number;
  readonly fullBytes: number;
  readonly thumbBytes: number;
}
export interface MediaObject {
  readonly body: Readable;
  readonly length: number;
}
export interface MediaListedObject {
  readonly streamId: string;
  readonly imageId: string;
  readonly lastModified: string;
}
export interface MediaObjectPage {
  readonly objects: readonly MediaListedObject[];
  readonly cursor: string | null;
}
/** Sizes of a copied image (both stored WebP variants, #273). */
export interface MediaCopyResult {
  readonly fullBytes: number;
  readonly thumbBytes: number;
}
export interface MediaImageAddress {
  readonly streamId: string;
  readonly imageId: string;
}
export interface MediaBackend {
  upload(
    streamId: string,
    imageId: string,
    contentType: string,
    body: Readable,
  ): Promise<MediaUploadResult>;
  /** `null` when the object does not exist (404). */
  open(
    streamId: string,
    imageId: string,
    variant: ImageVariant,
  ): Promise<MediaObject | null>;
  /** Idempotent; `purge` writes the cache tombstone first (ADR-31 §7). */
  remove(
    streamId: string,
    imageId: string,
    options: { readonly purge: boolean },
  ): Promise<void>;
  listObjects(cursor: string | null): Promise<MediaObjectPage>;
  /**
   * #273 (ADR-34 §4): copies both already sanitised variants of an existing
   * image to a new validated address, without re-encoding. A missing source
   * or an unreachable store throws `MediaUnavailableError`; a partial copy is
   * removed by `media` itself.
   */
  copy(
    from: MediaImageAddress,
    to: MediaImageAddress,
  ): Promise<MediaCopyResult>;
}

/** NAS/MinIO or `media` itself not reachable (→ 503 IMAGE_STORAGE_UNAVAILABLE). */
export class MediaUnavailableError extends Error {
  constructor() {
    super('Image storage is unavailable.');
    this.name = 'MediaUnavailableError';
  }
}
/** `media` refuses more work right now (→ 503 BUSY). */
export class MediaBusyError extends Error {
  constructor() {
    super('Image processing is busy.');
    this.name = 'MediaBusyError';
  }
}
/** The bytes were refused by `media` (→ 413/415/422). */
export class MediaRejectedError extends Error {
  constructor(readonly reason: 'too_large' | 'unsupported' | 'invalid') {
    super('Image was refused.');
    this.name = 'MediaRejectedError';
  }
}

export const MEDIA_KEY_HEADER = 'x-dream-stream-media-key';

export interface HttpMediaBackendOptions {
  readonly uploadTimeoutMilliseconds?: number;
  readonly requestTimeoutMilliseconds?: number;
}

export function httpMediaBackend(
  origin: string,
  internalKey: string,
  options: HttpMediaBackendOptions = {},
): MediaBackend {
  const base = new URL(origin);
  if (base.protocol !== 'http:' || base.pathname !== '/' || base.search)
    throw new Error('DREAM_STREAM_MEDIA_ORIGIN must be http://host:port.');
  const agent = new http.Agent({ keepAlive: true, maxSockets: 8 });
  const uploadTimeout = options.uploadTimeoutMilliseconds ?? 90_000;
  const requestTimeout = options.requestTimeoutMilliseconds ?? 20_000;

  const send = (
    method: 'GET' | 'PUT' | 'DELETE' | 'POST',
    path: string,
    timeout: number,
    body?: Readable,
    headers: Record<string, string> = {},
  ) =>
    new Promise<IncomingMessage>((resolve, reject) => {
      let settled = false;
      const fail = (error: Error = new MediaUnavailableError()) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        request.destroy();
        reject(error);
      };
      const request = http.request(new URL(path, base), {
        method,
        agent,
        headers: { [MEDIA_KEY_HEADER]: internalKey, ...headers },
      });
      const timer = setTimeout(() => fail(), timeout);
      request.on('error', () => fail());
      request.on('response', (response) => {
        if (settled) {
          response.destroy();
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(response);
      });
      if (body) {
        body.on('error', () => fail());
        body.pipe(request);
      } else request.end();
    });

  return {
    async upload(streamId, imageId, contentType, body) {
      const response = await send(
        'PUT',
        `/internal/images/${streamId}/${imageId}`,
        uploadTimeout,
        body,
        { 'content-type': contentType },
      );
      const json = await readJson(response);
      if (response.statusCode === 200 && isUploadResult(json)) return json;
      throw mediaError(response.statusCode, json);
    },
    async open(streamId, imageId, variant) {
      const response = await send(
        'GET',
        `/internal/images/${streamId}/${imageId}/${variant}`,
        requestTimeout,
      );
      if (response.statusCode === 200) {
        const length = Number(response.headers['content-length']);
        if (Number.isSafeInteger(length) && length > 0)
          return { body: response, length };
        response.destroy();
        throw new MediaUnavailableError();
      }
      const json = await readJson(response);
      if (response.statusCode === 404) return null;
      throw mediaError(response.statusCode, json);
    },
    async remove(streamId, imageId, { purge }) {
      const response = await send(
        'DELETE',
        `/internal/images/${streamId}/${imageId}${purge ? '?purge=1' : ''}`,
        requestTimeout,
      );
      const json =
        response.statusCode === 204 ? null : await readJson(response);
      if (response.statusCode === 204) {
        response.resume();
        return;
      }
      throw mediaError(response.statusCode, json);
    },
    async copy(from, to) {
      const response = await send(
        'POST',
        `/internal/copies/${from.streamId}/${from.imageId}/${to.streamId}/${to.imageId}`,
        requestTimeout,
      );
      const json = await readJson(response);
      if (response.statusCode === 200 && isCopyResult(json)) return json;
      // A missing source object blocks the transfer like an outage.
      if (response.statusCode === 404) throw new MediaUnavailableError();
      throw mediaError(response.statusCode, json);
    },
    async listObjects(cursor) {
      const response = await send(
        'GET',
        `/internal/objects${cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`}`,
        requestTimeout,
      );
      const json = await readJson(response);
      if (response.statusCode === 200 && isObjectPage(json)) return json;
      throw mediaError(response.statusCode, json);
    },
  };
}

function mediaError(status: number | undefined, body: unknown): Error {
  const code =
    body && typeof body === 'object' && 'error' in body ? body.error : null;
  if (status === 413) return new MediaRejectedError('too_large');
  if (status === 415) return new MediaRejectedError('unsupported');
  if (status === 422) return new MediaRejectedError('invalid');
  if (status === 503 && code === 'busy') return new MediaBusyError();
  return new MediaUnavailableError();
}

function readJson(response: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    response.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1024 * 1024) response.destroy();
      else chunks.push(chunk);
    });
    response.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        resolve(null);
      }
    });
    response.on('error', () => resolve(null));
  });
}

const isCount = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

function isUploadResult(value: unknown): value is MediaUploadResult {
  if (!value || typeof value !== 'object') return false;
  const result = value as Record<string, unknown>;
  return (
    isCount(result['width']) &&
    isCount(result['height']) &&
    isCount(result['fullBytes']) &&
    isCount(result['thumbBytes'])
  );
}

function isCopyResult(value: unknown): value is MediaCopyResult {
  if (!value || typeof value !== 'object') return false;
  const result = value as Record<string, unknown>;
  return isCount(result['fullBytes']) && isCount(result['thumbBytes']);
}

function isObjectPage(value: unknown): value is MediaObjectPage {
  if (!value || typeof value !== 'object') return false;
  const page = value as Record<string, unknown>;
  return (
    Array.isArray(page['objects']) &&
    page['objects'].every(
      (object: unknown) =>
        !!object &&
        typeof object === 'object' &&
        typeof (object as Record<string, unknown>)['streamId'] === 'string' &&
        typeof (object as Record<string, unknown>)['imageId'] === 'string' &&
        typeof (object as Record<string, unknown>)['lastModified'] === 'string',
    ) &&
    (page['cursor'] === null || typeof page['cursor'] === 'string')
  );
}
