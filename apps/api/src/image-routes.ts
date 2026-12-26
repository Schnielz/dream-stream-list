import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  IMAGE_CONTENT_TYPES,
  IMAGE_LIMITS,
  imageIndexResponseSchema,
  imageMutationRequestSchema,
  imagePathParamsSchema,
  imagePreconditionFitsCommand,
  imageStreamParamsSchema,
  imageUploadResponseSchema,
  imageVariantQuerySchema,
  onlineResultSchema,
  type ImageMutationRequest,
  type ImageVariant,
} from '@dream-stream/contracts';
import { InvalidRequestError } from './auth/agent-token.js';
import type { LoginAttemptLimiter } from './auth/rate-limit.js';
import { CSRF_COOKIE_NAME, assertCsrfToken } from './auth/security.js';
import {
  SESSION_COOKIE_NAME,
  hashSessionToken,
  type SessionClock,
} from './auth/session.js';
import type { ImageIdReservations, UploadSlots } from './images/admission.js';
import {
  ImageIdInvariantError,
  ImageQuotaExceededError,
  ImageRouteError,
  imageErrors,
} from './images/errors.js';
import {
  MediaBusyError,
  MediaRejectedError,
  type MediaBackend,
} from './images/media-backend.js';
import { UploadBody } from './images/upload-body.js';
import { OnlineAccessError } from './storage/online.js';
import type { Storage } from './storage/index.js';

/**
 * ADR-31 Phase 1 routes (cookie sessions only; agents follow in Phase 4).
 * `PUT`/`GET` of image bytes live in their own encapsulated scope with a
 * stream-through content-type parser for JPEG/PNG/WebP, so no other route
 * accepts raw bodies and the global 16-KiB JSON limit stays untouched.
 */
export interface ImageRouteDependencies {
  readonly storage: Storage;
  readonly clock: SessionClock;
  readonly media: MediaBackend | undefined;
  readonly reservations: ImageIdReservations;
  readonly slots: UploadSlots;
  readonly uploadLimiter: LoginAttemptLimiter;
  readonly timeouts: {
    readonly totalMilliseconds: number;
    readonly idleMilliseconds: number;
  };
}

const IMAGE_HEADERS = {
  'Content-Type': 'image/webp',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Content-Disposition': 'inline; filename="image.webp"',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'private, no-store',
  Vary: 'Cookie',
} as const;

/**
 * The bytes of a variant the caller may see (checked before): streamed from
 * `media` with the image headers. Shared by the app and the agent route.
 */
export async function sendImage(
  reply: FastifyReply,
  media: MediaBackend | undefined,
  streamId: string,
  imageId: string,
  variant: ImageVariant = 'full',
) {
  if (!media) throw imageErrors.storageUnavailable();
  const object = await media.open(streamId, imageId, variant).catch(() => {
    throw imageErrors.storageUnavailable();
  });
  if (!object) throw imageErrors.notFound();
  return reply
    .headers({ ...IMAGE_HEADERS, 'Content-Length': String(object.length) })
    .send(object.body);
}

export function registerImageRoutes(
  app: FastifyInstance,
  deps: ImageRouteDependencies,
): void {
  const sessionHash = (cookie: string | undefined): string => {
    if (!cookie) throw new OnlineAccessError(401);
    return hashSessionToken(cookie);
  };
  const now = () => deps.clock.now().toISOString();

  void app.register((scope, _options, done) => {
    scope.addContentTypeParser(
      [...IMAGE_CONTENT_TYPES],
      (_request, payload, done) => done(null, payload),
    );
    // Anything else (GIF, SVG, HEIC, multipart, …) never reaches a handler.
    scope.addContentTypeParser('*', (_request, _payload, done) =>
      done(imageErrors.unsupported()),
    );

    scope.put<{ Params: { streamId: string; imageId: string } }>(
      '/v1/streams/:streamId/images/:imageId',
      {
        schema: {
          params: imagePathParamsSchema,
          response: {
            200: imageUploadResponseSchema,
            201: imageUploadResponseSchema,
          },
        },
      },
      async (request, reply) => {
        reply.header('Cache-Control', 'no-store');
        assertCsrfToken(
          request.cookies[CSRF_COOKIE_NAME],
          request.headers['x-dream-stream-csrf'],
        );
        const session = sessionHash(request.cookies[SESSION_COOKIE_NAME]);
        const { streamId, imageId } = request.params;
        const userId = deps.storage.authorizeImageUpload(
          session,
          now(),
          streamId,
        );
        const contentType = request.headers['content-type']
          ?.split(';')[0]
          ?.trim();
        const source = request.body;
        if (
          !(source instanceof Readable) ||
          !(IMAGE_CONTENT_TYPES as readonly string[]).includes(
            contentType ?? '',
          )
        )
          throw imageErrors.unsupported();
        if (!deps.media) throw imageErrors.storageUnavailable();
        // Counted before the slot (ADR-31 §2), even if refused later on.
        deps.uploadLimiter.consumeWithRetryAfter(userId);
        const declared = Number(request.headers['content-length']);
        if (Number.isFinite(declared) && declared > IMAGE_LIMITS.maxUploadBytes)
          throw imageErrors.tooLarge();
        if (
          deps.storage.imageQuotaUsed(userId) >=
          IMAGE_LIMITS.quotaBytesPerAccount
        )
          throw imageErrors.quotaExceeded();
        const releaseSlot = deps.slots.tryAcquire(userId);
        if (!releaseSlot) throw imageErrors.busy();
        try {
          // ID check and reservation in one synchronous step (no await).
          // A held ID (upload or cleaner) is "in processing" even with an
          // existing row: 409 without reading the body (ADR-31 §4/§6).
          if (
            deps.reservations.has(imageId) ||
            deps.storage.isTransferImageId(imageId)
          )
            throw imageErrors.idConflict();
          const existing = deps.storage.findImage(imageId);
          if (!existing && !deps.reservations.tryReserve(imageId))
            throw imageErrors.idConflict();
          if (existing) {
            const digest = await hashOnly(source, deps.timeouts);
            if (
              existing.uploader_user_id === userId &&
              existing.stream_id === streamId &&
              existing.source_sha256 === digest &&
              (existing.state === 'staged' || existing.state === 'attached')
            )
              return reply.code(200).send({
                imageId,
                width: existing.width,
                height: existing.height,
              });
            throw imageErrors.idConflict();
          }
          try {
            return await storeNewImage(
              deps,
              deps.media,
              reply,
              { session, userId, streamId, imageId, contentType: contentType! },
              source,
            );
          } finally {
            deps.reservations.release(imageId);
          }
        } finally {
          releaseSlot();
        }
      },
    );

    scope.get<{
      Params: { streamId: string; imageId: string };
      Querystring: { variant?: ImageVariant };
    }>(
      '/v1/streams/:streamId/images/:imageId',
      {
        exposeHeadRoute: false,
        schema: {
          params: imagePathParamsSchema,
          querystring: imageVariantQuerySchema,
        },
      },
      async (request, reply) => {
        reply.header('Cache-Control', 'no-store');
        const session = sessionHash(request.cookies[SESSION_COOKIE_NAME]);
        const { streamId, imageId } = request.params;
        const visible = deps.storage.readImageForSession(
          session,
          now(),
          streamId,
          imageId,
        );
        if (visible.kind === 'not_found') throw imageErrors.notFound();
        return sendImage(
          reply,
          deps.media,
          streamId,
          imageId,
          request.query.variant,
        );
      },
    );
    done();
  });

  app.get<{ Params: { streamId: string } }>(
    '/v1/streams/:streamId/images',
    {
      schema: {
        params: imageStreamParamsSchema,
        response: { 200: imageIndexResponseSchema },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      return deps.storage.readImageIndexForSession(
        sessionHash(request.cookies[SESSION_COOKIE_NAME]),
        now(),
        request.params.streamId,
      );
    },
  );

  app.post<{ Params: { streamId: string }; Body: ImageMutationRequest }>(
    '/v1/streams/:streamId/image-mutations',
    {
      schema: {
        params: imageStreamParamsSchema,
        body: imageMutationRequestSchema,
        response: { 200: onlineResultSchema },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!imagePreconditionFitsCommand(request.body))
        throw new InvalidRequestError('Precondition does not fit the command.');
      assertCsrfToken(
        request.cookies[CSRF_COOKIE_NAME],
        request.headers['x-dream-stream-csrf'],
      );
      return deps.storage.mutateImages(
        sessionHash(request.cookies[SESSION_COOKIE_NAME]),
        now(),
        request.params.streamId,
        request.body,
        (imageId) => deps.reservations.has(imageId),
      );
    },
  );
}

interface UploadContext {
  readonly session: string;
  readonly userId: string;
  readonly streamId: string;
  readonly imageId: string;
  readonly contentType: string;
}

/**
 * ADR-31 §6 steps 3–6 for an ID this request reserved: stream to `media`
 * (objects first), then commit the row; on a failed commit delete the own
 * objects (best effort) – never on an invariant violation.
 */
async function storeNewImage(
  deps: ImageRouteDependencies,
  media: MediaBackend,
  reply: FastifyReply,
  context: UploadContext,
  source: Readable,
) {
  const body = new UploadBody(
    IMAGE_LIMITS.maxUploadBytes,
    deps.timeouts.totalMilliseconds,
    deps.timeouts.idleMilliseconds,
  );
  feed(source, body);
  let result;
  try {
    result = await media.upload(
      context.streamId,
      context.imageId,
      context.contentType,
      body,
    );
  } catch (error) {
    throw body.failed ?? mediaFailure(error);
  }
  if (body.failed) throw body.failed;
  const digest = body.digest();
  try {
    deps.storage.commitStagedImage({
      sessionHash: context.session,
      now: deps.clock.now().toISOString(),
      streamId: context.streamId,
      imageId: context.imageId,
      uploaderId: context.userId,
      width: result.width,
      height: result.height,
      fullBytes: result.fullBytes,
      thumbBytes: result.thumbBytes,
      sourceSha256: digest,
    });
  } catch (error) {
    if (error instanceof ImageIdInvariantError) throw error;
    await media
      .remove(context.streamId, context.imageId, { purge: false })
      .catch(() => undefined);
    if (error instanceof ImageQuotaExceededError)
      throw imageErrors.quotaExceeded();
    throw error;
  }
  return reply.code(201).send({
    imageId: context.imageId,
    width: result.width,
    height: result.height,
  });
}

function mediaFailure(error: unknown): ImageRouteError {
  if (error instanceof MediaBusyError) return imageErrors.busy();
  if (error instanceof MediaRejectedError)
    return error.reason === 'too_large'
      ? imageErrors.tooLarge()
      : error.reason === 'unsupported'
        ? imageErrors.unsupported()
        : imageErrors.invalid();
  return imageErrors.storageUnavailable();
}

/** Reads (and bounds) a repeated upload without `media`. */
async function hashOnly(
  source: Readable,
  timeouts: ImageRouteDependencies['timeouts'],
): Promise<string> {
  const body = new UploadBody(
    IMAGE_LIMITS.maxUploadBytes,
    timeouts.totalMilliseconds,
    timeouts.idleMilliseconds,
  );
  feed(source, body);
  try {
    await pipeline(
      body,
      new Writable({ write: (_chunk, _encoding, callback) => callback() }),
    );
  } catch (error) {
    throw body.failed ?? error;
  }
  return body.digest();
}

/**
 * `source.pipe(body)` instead of `pipeline`: when the body is cut off
 * (413/408), the client request must stay open so the error answer still
 * reaches it; Node closes the connection after that answer. A client abort
 * ends the body with an error.
 */
function feed(source: Readable, body: UploadBody): void {
  source.pipe(body);
  const abort = () => {
    if (!source.readableEnded) body.destroy(new Error('Client aborted.'));
  };
  source.once('error', abort);
  source.once('close', abort);
  body.once('error', () => {
    source.unpipe(body);
    source.resume();
  });
}
