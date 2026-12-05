import { randomUUID } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { Ajv } from 'ajv';
import { expect } from 'vitest';
import {
  imageApiErrorSchema,
  type ImageIndexResponse,
  type ImageMutationRequest,
  type ScopedStreamEntriesResponse,
} from '@dream-stream/contracts';
import { ImageIdReservations } from '../src/images/admission.js';
import { ImageCleaner } from '../src/images/cleaner.js';
import {
  httpMediaBackend,
  type MediaBackend,
} from '../src/images/media-backend.js';
import { cleanups, validator } from './agent-fixture.js';
import { startMedia, type MediaFixtureOptions } from './media-fixture.js';
import { sharingFixture, type Member } from './sharing-fixture.js';

/**
 * ADR-31 API fixture: real temporary SQLite, the real Fastify app and a
 * real `media` HTTP server (real sharp, real cache directory) over the
 * signature-checking S3 fake. Calls into `media` are recorded so tests can
 * prove "no media call".
 */
const ajv = new Ajv({ strict: true });
export const validImageError = ajv.compile(imageApiErrorSchema);
const validUpload = validator('images.put');
const validIndex = validator('images.index');
const validResult = validator('images.mutate');

export interface ImagesFixtureOptions extends MediaFixtureOptions {
  readonly uploadTimeouts?: {
    readonly totalMilliseconds: number;
    readonly idleMilliseconds: number;
  };
  readonly withoutMedia?: boolean;
}

export async function imagesFixture(options: ImagesFixtureOptions = {}) {
  const m = await startMedia(options);
  cleanups.push(m.close);
  const reservations = new ImageIdReservations();
  const mediaCalls: {
    kind: string;
    streamId?: string;
    imageId?: string;
    purge?: boolean;
  }[] = [];
  const backend = httpMediaBackend(m.origin, m.internalKey);
  const media: MediaBackend = {
    upload: (streamId, imageId, type, body) => {
      mediaCalls.push({ kind: 'upload', streamId, imageId });
      return backend.upload(streamId, imageId, type, body);
    },
    open: (streamId, imageId, variant) => {
      mediaCalls.push({ kind: 'open', streamId, imageId });
      return backend.open(streamId, imageId, variant);
    },
    remove: (streamId, imageId, removal) => {
      mediaCalls.push({
        kind: 'remove',
        streamId,
        imageId,
        purge: removal.purge,
      });
      return backend.remove(streamId, imageId, removal);
    },
    listObjects: (cursor) => {
      mediaCalls.push({ kind: 'list' });
      return backend.listObjects(cursor);
    },
    copy: (from, to) => {
      mediaCalls.push({
        kind: 'copy',
        streamId: to.streamId,
        imageId: to.imageId,
      });
      return backend.copy(from, to);
    },
  };
  const f = sharingFixture({
    images: {
      ...(options.withoutMedia ? {} : { media }),
      reservations,
      ...(options.uploadTimeouts
        ? { uploadTimeouts: options.uploadTimeouts }
        : {}),
    },
  });
  let now: Date | null = null;
  const setNow = (value: Date | null) => {
    now = value;
    f.setNow(value);
  };
  const cleanerLogs: Record<string, string | number>[] = [];
  const cleaner = new ImageCleaner({
    storage: f.storage,
    media,
    reservations,
    clock: { now: () => now ?? new Date() },
    log: (event) => cleanerLogs.push(event),
  });

  const put = (
    who: Member,
    streamId: string,
    imageId: string,
    body: Buffer | PassThrough,
    type = 'image/jpeg',
    extraHeaders: Record<string, string> = {},
  ) =>
    f.app.inject({
      method: 'PUT',
      url: `/v1/streams/${streamId}/images/${imageId}`,
      headers: {
        ...who.headers,
        'content-type': type,
        ...(Buffer.isBuffer(body)
          ? { 'content-length': String(body.length) }
          : {}),
        ...extraHeaders,
      },
      payload: body,
    });
  const upload = async (
    who: Member,
    streamId: string,
    body: Buffer,
    imageId: string = randomUUID(),
  ) => {
    const response = await put(who, streamId, imageId, body);
    expect(response.statusCode, response.body).toBe(201);
    const json = response.json<{
      imageId: string;
      width: number;
      height: number;
    }>();
    expect(validUpload(json)).toBe(true);
    expect(json.imageId).toBe(imageId);
    return json;
  };
  const get = (
    who: Pick<Member, 'cookie'> | null,
    streamId: string,
    imageId: string,
    variant?: string,
  ) =>
    f.app.inject({
      method: 'GET',
      url: `/v1/streams/${streamId}/images/${imageId}${variant ? `?variant=${variant}` : ''}`,
      headers: who ? { cookie: who.cookie } : {},
    });
  const indexRaw = (who: Pick<Member, 'cookie'>, streamId: string) =>
    f.app.inject({
      method: 'GET',
      url: `/v1/streams/${streamId}/images`,
      headers: { cookie: who.cookie },
    });
  const index = async (who: Pick<Member, 'cookie'>, streamId: string) => {
    const response = await indexRaw(who, streamId);
    expect(response.statusCode, response.body).toBe(200);
    const body = response.json<ImageIndexResponse>();
    expect(validIndex(body)).toBe(true);
    return body;
  };
  const scoped = async (who: Pick<Member, 'cookie'>, streamId: string) => {
    const response = await f.app.inject({
      method: 'GET',
      url: `/v1/streams/${streamId}/scoped-entries`,
      headers: { cookie: who.cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<ScopedStreamEntriesResponse>();
  };
  const mutateRaw = (
    who: Pick<Member, 'headers'>,
    streamId: string,
    request: ImageMutationRequest | Record<string, unknown>,
  ) =>
    f.app.inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/image-mutations`,
      headers: who.headers,
      payload: request,
    });
  const mutate = async (
    who: Pick<Member, 'headers'>,
    streamId: string,
    request: ImageMutationRequest,
  ) => {
    const response = await mutateRaw(who, streamId, request);
    expect(response.statusCode, response.body).toBe(200);
    const body = response.json<Record<string, unknown>>();
    expect(validResult(body)).toBe(true);
    return body;
  };
  /** `createWithImages` with a fresh epoch; returns the new entry's ID. */
  const createWithImages = async (
    who: Member,
    streamId: string,
    imageIds: string[],
    text = 'Bild vom 19.11.2026',
  ) => {
    const before = await scoped(who, streamId);
    await mutate(who, streamId, {
      operationId: randomUUID(),
      precondition: { scope: 'epoch', epoch: before.epoch },
      command: {
        kind: 'createWithImages',
        type: 'item',
        content: { text, checked: false },
        imageIds,
      },
    });
    const after = await scoped(who, streamId);
    const entryId = after.order.find((id) => !before.order.includes(id));
    expect(entryId).toBeDefined();
    return entryId!;
  };
  const entryCommand = async (
    who: Member,
    streamId: string,
    kind: 'attach' | 'detach',
    entryId: string,
    imageId: string,
  ) => {
    const page = await scoped(who, streamId);
    return mutateRaw(who, streamId, {
      operationId: randomUUID(),
      precondition: {
        scope: 'entries',
        entries: { [entryId]: page.entryPreconditions[entryId]! },
      },
      command: { kind, entryId, imageId },
    });
  };
  const rows = () =>
    f
      .raw()
      .prepare('SELECT * FROM entry_images ORDER BY created_at, id')
      .all() as Record<string, unknown>[];
  const row = (imageId: string) =>
    f.raw().prepare('SELECT * FROM entry_images WHERE id = ?').get(imageId) as
      Record<string, unknown> | undefined;
  /** A slowly arriving body: first bytes now, the rest on `finish()`. */
  const slowBody = (bytes: Buffer, firstPart = 1024) => {
    const stream = new PassThrough();
    stream.write(bytes.subarray(0, firstPart));
    return {
      stream,
      finish: () => stream.end(bytes.subarray(firstPart)),
      abort: () => stream.destroy(new Error('client went away')),
    };
  };
  const mediaCount = (kind: string) =>
    mediaCalls.filter((c) => c.kind === kind).length;
  return {
    ...f,
    m,
    media,
    mediaCalls,
    mediaCount,
    reservations,
    cleaner,
    cleanerLogs,
    setNow,
    put,
    upload,
    get,
    index,
    indexRaw,
    scoped,
    mutate,
    mutateRaw,
    createWithImages,
    entryCommand,
    rows,
    row,
    slowBody,
  };
}
export type ImagesFixture = Awaited<ReturnType<typeof imagesFixture>>;

export function expectImageError(
  response: { statusCode: number; body: string; json: <T>() => T },
  status: number,
  code: string,
) {
  expect(response.statusCode, response.body).toBe(status);
  const body = response.json<{ error: { code: string } }>();
  expect(validImageError(body), response.body).toBe(true);
  expect(body.error.code).toBe(code);
}
