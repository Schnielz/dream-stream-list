import { createHash, timingSafeEqual } from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  IMAGE_CONTENT_TYPES,
  IMAGE_LIMITS,
  isImageId,
  isImageStreamId,
  type ImageVariant,
} from '@dream-stream/contracts';
import type { MediaCache } from './cache.js';
import {
  EncodeQueue,
  InvalidImageError,
  UnsupportedImageError,
  type EncodedImage,
} from './encoder.js';
import {
  OBJECT_PREFIX,
  isImageVariant,
  objectKey,
  parseObjectKey,
} from './keys.js';
import { StorageUnavailableError, type ObjectStore } from './s3-store.js';

/**
 * Internal HTTP service `media` (ADR-31 §4/§6/§7). Reachable only from
 * `api` on the internal network `media-internal`; every `/internal/` call
 * needs `X-Dream-Stream-Media-Key` (constant-time compare). It never checks
 * user rights – `api` does that – and builds keys only from validated IDs.
 * Logs carry error classes and counts only, never keys, IDs or bytes.
 */
export const MEDIA_KEY_HEADER = 'x-dream-stream-media-key';

export interface MediaServerOptions {
  readonly internalKey: string;
  readonly store: ObjectStore;
  readonly cache: MediaCache;
  readonly encode: (
    input: Buffer,
    declaredType: string,
  ) => Promise<EncodedImage>;
  readonly queue?: EncodeQueue;
  readonly log?: (event: Record<string, string | number>) => void;
}

export type MediaErrorCode =
  | 'unauthorized'
  | 'not_found'
  | 'bad_request'
  | 'too_large'
  | 'unsupported'
  | 'invalid'
  | 'busy'
  | 'storage';

const STATUS: Record<MediaErrorCode, number> = {
  unauthorized: 401,
  not_found: 404,
  bad_request: 400,
  too_large: 413,
  unsupported: 415,
  invalid: 422,
  busy: 503,
  storage: 503,
};

class MediaRequestError extends Error {
  constructor(readonly code: MediaErrorCode) {
    super(code);
  }
}

export function createMediaServer(options: MediaServerOptions) {
  const expected = digest(options.internalKey);
  const queue = options.queue ?? new EncodeQueue(2);
  const log = options.log ?? ((event) => console.error(event));
  const server = http.createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      const code =
        error instanceof MediaRequestError
          ? error.code
          : error instanceof StorageUnavailableError
            ? 'storage'
            : null;
      if (code === null) log({ media: 'internal_error' });
      else if (code === 'storage') log({ media: 'storage_unavailable' });
      if (!response.headersSent)
        sendError(response, code ?? 'storage', code === null ? 500 : undefined);
      else response.destroy();
    });
  });

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? '/', 'http://media.invalid');
    if (request.method === 'GET' && url.pathname === '/health')
      return sendJson(response, 200, { status: 'ok' });
    if (!authorized(request)) throw new MediaRequestError('unauthorized');
    const image = /^\/internal\/images\/([^/]+)\/([^/]+)(?:\/([^/]+))?$/u.exec(
      url.pathname,
    );
    if (image) {
      const [, streamId, imageId, variant] = image;
      if (!isImageStreamId(streamId) || !isImageId(imageId))
        throw new MediaRequestError('bad_request');
      if (request.method === 'PUT' && variant === undefined)
        return upload(request, response, streamId, imageId);
      if (request.method === 'GET' && variant !== undefined) {
        if (!isImageVariant(variant))
          throw new MediaRequestError('bad_request');
        return deliver(response, streamId, imageId, variant);
      }
      if (request.method === 'DELETE' && variant === undefined) {
        const purge = url.searchParams.get('purge');
        if (purge !== null && purge !== '1')
          throw new MediaRequestError('bad_request');
        return remove(response, streamId, imageId, purge === '1');
      }
    }
    // #273 (ADR-34 §4): server-side copy of both stored variants to a new
    // address; only validated IDs, never URLs or keys from the caller.
    const copy =
      /^\/internal\/copies\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)$/u.exec(
        url.pathname,
      );
    if (copy && request.method === 'POST') {
      const [, fromStream, fromImage, toStream, toImage] = copy;
      if (
        !isImageStreamId(fromStream) ||
        !isImageId(fromImage) ||
        !isImageStreamId(toStream) ||
        !isImageId(toImage) ||
        (fromStream === toStream && fromImage === toImage)
      )
        throw new MediaRequestError('bad_request');
      return copyImage(response, fromStream, fromImage, toStream, toImage);
    }
    if (request.method === 'GET' && url.pathname === '/internal/objects')
      return listObjects(response, url.searchParams.get('cursor'));
    throw new MediaRequestError('not_found');
  }

  function authorized(request: IncomingMessage): boolean {
    const given = request.headers[MEDIA_KEY_HEADER];
    if (typeof given !== 'string' || given.length === 0) return false;
    return timingSafeEqual(digest(given), expected);
  }

  async function upload(
    request: IncomingMessage,
    response: ServerResponse,
    streamId: string,
    imageId: string,
  ) {
    const declared = request.headers['content-type'];
    if (
      typeof declared !== 'string' ||
      !(IMAGE_CONTENT_TYPES as readonly string[]).includes(declared)
    )
      throw new MediaRequestError('unsupported');
    const release = queue.tryEnter();
    if (!release) throw new MediaRequestError('busy');
    try {
      const input = await readBody(request, IMAGE_LIMITS.maxUploadBytes);
      // Only reachable after a DB restore (api writes only unknown IDs).
      await options.cache.clearPurged(streamId, imageId);
      const encoded = await queue.run(() =>
        options.encode(input, declared).catch((error: unknown) => {
          if (error instanceof UnsupportedImageError)
            throw new MediaRequestError('unsupported');
          if (error instanceof InvalidImageError)
            throw new MediaRequestError('invalid');
          throw error;
        }),
      );
      const fullKey = objectKey(streamId, imageId, 'full');
      await options.store.put(fullKey, encoded.full, 'image/webp');
      try {
        await options.store.put(
          objectKey(streamId, imageId, 'thumb'),
          encoded.thumb,
          'image/webp',
        );
      } catch (error) {
        await options.store.remove(fullKey).catch(() => undefined);
        throw error;
      }
      // Thumbnails go to the cache right away (best effort).
      await options.cache
        .store(streamId, imageId, 'thumb', encoded.thumb)
        .catch(() => undefined);
      sendJson(response, 200, {
        width: encoded.width,
        height: encoded.height,
        fullBytes: encoded.full.length,
        thumbBytes: encoded.thumb.length,
      });
    } finally {
      release();
    }
  }

  async function deliver(
    response: ServerResponse,
    streamId: string,
    imageId: string,
    variant: ImageVariant,
  ) {
    if (await options.cache.isPurged(streamId, imageId))
      throw new MediaRequestError('not_found');
    const hit = await options.cache.open(streamId, imageId, variant);
    if (hit) {
      response.writeHead(200, {
        'content-type': 'image/webp',
        'content-length': hit.size,
        'x-dream-stream-media-cache': 'hit',
      });
      try {
        await pipeline(
          hit.handle.createReadStream({ autoClose: false }),
          response,
        );
      } finally {
        await hit.handle.close();
      }
      return;
    }
    const object = await options.store.get(
      objectKey(streamId, imageId, variant),
    );
    if (!object) throw new MediaRequestError('not_found');
    response.writeHead(200, {
      'content-type': 'image/webp',
      'content-length': object.length,
      'x-dream-stream-media-cache': 'miss',
    });
    // Streamed, never buffered: one copy to `api`, one into a temporary
    // cache file that becomes visible only after a complete read.
    const writer = options.cache.writer(streamId, imageId, variant);
    let received = 0;
    object.body.on('data', (chunk: Buffer) => {
      received += chunk.length;
    });
    writer.stream.on('error', () => void writer.discard());
    object.body.pipe(writer.stream);
    try {
      await pipeline(object.body, response);
    } catch (error) {
      await writer.discard();
      throw error;
    }
    if (received === object.length)
      await writer.commit(object.length).catch(() => writer.discard());
    else await writer.discard();
  }

  async function remove(
    response: ServerResponse,
    streamId: string,
    imageId: string,
    purge: boolean,
  ) {
    // Purge order (ADR-31 §7): tombstone first, then objects and cache.
    if (purge) await options.cache.markPurged(streamId, imageId);
    for (const variant of ['full', 'thumb'] as const)
      await options.store.remove(objectKey(streamId, imageId, variant));
    await options.cache.remove(streamId, imageId);
    response.writeHead(204).end();
  }

  async function copyImage(
    response: ServerResponse,
    fromStream: string,
    fromImage: string,
    toStream: string,
    toImage: string,
  ) {
    if (await options.cache.isPurged(fromStream, fromImage))
      throw new MediaRequestError('not_found');
    // Only reachable after a DB restore (api copies only to fresh IDs).
    await options.cache.clearPurged(toStream, toImage);
    const sizes = { full: 0, thumb: 0 };
    const written: string[] = [];
    try {
      for (const variant of ['full', 'thumb'] as const) {
        const object = await options.store.get(
          objectKey(fromStream, fromImage, variant),
        );
        if (!object) throw new MediaRequestError('not_found');
        const bytes = await readObject(
          object.body,
          IMAGE_LIMITS.maxUploadBytes,
        );
        if (bytes.length !== object.length || bytes.length === 0)
          throw new StorageUnavailableError();
        const key = objectKey(toStream, toImage, variant);
        written.push(key);
        await options.store.put(key, bytes, 'image/webp');
        sizes[variant] = bytes.length;
      }
    } catch (error) {
      // Never leave a half copy behind: both variants or none.
      for (const key of written)
        await options.store.remove(key).catch(() => undefined);
      throw error;
    }
    sendJson(response, 200, {
      fullBytes: sizes.full,
      thumbBytes: sizes.thumb,
    });
  }

  async function listObjects(response: ServerResponse, cursor: string | null) {
    if (cursor !== null && (cursor.length === 0 || cursor.length > 1024))
      throw new MediaRequestError('bad_request');
    const page = await options.store.list(OBJECT_PREFIX, cursor);
    const objects = new Map<
      string,
      { streamId: string; imageId: string; lastModified: string }
    >();
    let ignored = 0;
    for (const { key, lastModified } of page.objects) {
      const parsed = parseObjectKey(key);
      if (!parsed) {
        ignored++;
        continue;
      }
      const pair = `${parsed.streamId}/${parsed.imageId}`;
      const known = objects.get(pair);
      // The newer of both variants counts as the object's age.
      if (!known || known.lastModified < lastModified)
        objects.set(pair, {
          streamId: parsed.streamId,
          imageId: parsed.imageId,
          lastModified,
        });
    }
    if (ignored > 0) log({ media: 'foreign_objects_ignored', count: ignored });
    sendJson(response, 200, {
      objects: [...objects.values()],
      cursor: page.cursor,
    });
  }

  return server;
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/** A stored object, fully read (bounded); copies are never streamed half. */
function readObject(body: Readable, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    body.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        body.destroy();
        reject(new StorageUnavailableError());
      } else chunks.push(chunk);
    });
    body.on('end', () => resolve(Buffer.concat(chunks)));
    body.on('error', () => reject(new StorageUnavailableError()));
  });
}

function readBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  const declared = Number(request.headers['content-length']);
  if (Number.isFinite(declared) && declared > limit)
    return Promise.reject(new MediaRequestError('too_large'));
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        request.destroy();
        reject(new MediaRequestError('too_large'));
      } else chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('aborted', () => reject(new MediaRequestError('bad_request')));
    request.on('error', () => reject(new MediaRequestError('bad_request')));
  });
}

function sendJson(response: ServerResponse, status: number, value: unknown) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body),
  });
  response.end(body);
}

function sendError(
  response: ServerResponse,
  code: MediaErrorCode,
  status = STATUS[code],
) {
  sendJson(response, status, { error: status === 500 ? 'internal' : code });
}
