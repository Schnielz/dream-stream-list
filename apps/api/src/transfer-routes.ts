import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  IMAGE_LIMITS,
  ITEM_TRANSFER_LIMITS,
  itemTransferCommitRequestSchema,
  itemTransferOperationRequestSchema,
  itemTransferPrepareFits,
  itemTransferPrepareRequestSchema,
  itemTransferPrepareResponseSchema,
  itemTransferResultSchema,
  itemTransferStreamParamsSchema,
  itemTransferTargetsResponseSchema,
  type ItemTransferCommitRequest,
  type ItemTransferOperationRequest,
  type ItemTransferPrepareRequest,
  type ItemTransferPrepareResponse,
  type ItemTransferResult,
} from '@dream-stream/contracts';
import { InvalidRequestError } from './auth/agent-token.js';
import { CSRF_COOKIE_NAME, assertCsrfToken } from './auth/security.js';
import {
  SESSION_COOKIE_NAME,
  hashSessionToken,
  type SessionClock,
} from './auth/session.js';
import type { ImageIdReservations } from './images/admission.js';
import { imageErrors } from './images/errors.js';
import type { MediaBackend } from './images/media-backend.js';
import type { Storage } from './storage/index.js';
import { OnlineAccessError, OnlineConflict } from './storage/online.js';
import type { ImageAddress, TransferKey } from './storage/transfers.js';

/**
 * #273 (ADR-34 §3/§4): the item transfer routes (cookie, CSRF, Origin).
 * Digest, MAC checks, UUIDs and every `media` copy happen here, outside the
 * SQLite write lock; the storage functions are short transactions only.
 */
export interface TransferRouteDependencies {
  readonly storage: Storage;
  readonly clock: SessionClock;
  readonly media: MediaBackend | undefined;
  /** Shared with the cleaner; held while removing a discarded copy. */
  readonly reservations: ImageIdReservations;
}

type SourceParams = { Params: { sourceStreamId: string } };

/** Route marker: the same operation ID over another route never matches. */
export function transferRequestDigest(request: ItemTransferPrepareRequest) {
  return createHash('sha256')
    .update(`transfer:1\n${JSON.stringify(request)}`)
    .digest('hex');
}

export function registerTransferRoutes(
  app: FastifyInstance,
  deps: TransferRouteDependencies,
): void {
  const now = () => deps.clock.now().toISOString();
  const session = (cookie: string | undefined): string => {
    if (!cookie) throw new OnlineAccessError(401);
    return hashSessionToken(cookie);
  };
  /** Best effort; a failure leaves an orphan for the cleaner's sweep. */
  const removeCopies = async (copies: readonly ImageAddress[]) => {
    if (!deps.media) return;
    for (const copy of copies) {
      if (!deps.reservations.tryReserve(copy.imageId)) continue;
      try {
        await deps.media.remove(copy.streamId, copy.imageId, { purge: false });
      } catch {
        // Orphan sweep (48 h) removes it.
      } finally {
        deps.reservations.release(copy.imageId);
      }
    }
  };
  const base = '/v1/streams/:sourceStreamId/item-transfers';

  app.get<SourceParams>(
    `${base}/targets`,
    {
      schema: {
        params: itemTransferStreamParamsSchema,
        response: { 200: itemTransferTargetsResponseSchema },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      return deps.storage.listTransferTargetsForSession(
        session(request.cookies[SESSION_COOKIE_NAME]),
        now(),
        request.params.sourceStreamId,
      );
    },
  );

  app.post<SourceParams & { Body: ItemTransferPrepareRequest }>(
    `${base}/prepare`,
    {
      schema: {
        params: itemTransferStreamParamsSchema,
        body: itemTransferPrepareRequestSchema,
        response: { 200: itemTransferPrepareResponseSchema },
      },
    },
    async (request, reply): Promise<ItemTransferPrepareResponse> => {
      reply.header('Cache-Control', 'no-store');
      const { sourceStreamId } = request.params;
      const body = request.body;
      if (!itemTransferPrepareFits(body, sourceStreamId))
        throw new InvalidRequestError('Transfer request is inconsistent.');
      assertCsrfToken(
        request.cookies[CSRF_COOKIE_NAME],
        request.headers['x-dream-stream-csrf'],
      );
      const sessionHash = session(request.cookies[SESSION_COOKIE_NAME]);
      const tokens = deps.storage.transferTokens;
      const epoch = tokens.epoch;
      // Before the lock: MAC checks, digest, every new ID.
      const expected = {
        orderRevision: tokens.orderRevision(
          sourceStreamId,
          body.sourceOrderPrecondition,
        ),
        entryRevisions: new Map(
          body.entryIds.map((entryId) => [
            entryId,
            tokens.entryRevision(
              sourceStreamId,
              entryId,
              body.entryPreconditions[entryId]!,
            ),
          ]),
        ),
      };
      const planned = body.entryIds.length * body.targets.length;
      const started = now();
      const outcome = deps.storage.beginTransfer({
        sessionHash,
        now: started,
        sourceStreamId,
        request: body,
        digest: transferRequestDigest(body),
        epoch,
        prepareToken: randomBytes(24).toString('base64url'),
        expiresAt: new Date(
          Date.parse(started) + ITEM_TRANSFER_LIMITS.planMilliseconds,
        ).toISOString(),
        expected,
        newEntryIds: Array.from({ length: planned }, () => randomUUID()),
        newImageIds: Array.from(
          { length: planned * IMAGE_LIMITS.maxImagesPerEntry },
          () => randomUUID(),
        ),
      });
      const { operationId } = body;
      switch (outcome.kind) {
        case 'final':
          return { operationId, outcome: outcome.outcome };
        case 'conflict':
          throw new OnlineConflict('Transfer precondition failed');
        case 'quota':
          throw imageErrors.quotaExceeded();
        case 'prepared':
          return {
            operationId,
            outcome: 'prepared',
            prepareToken: outcome.prepareToken,
            expiresAt: outcome.expiresAt,
            imageCopies: outcome.imageCopies,
          };
      }
      // Copies, one after the other, outside every transaction.
      const key: TransferKey = outcome.key;
      const fail = async (error: Error): Promise<never> => {
        await removeCopies(deps.storage.cancelTransfer(key, now()));
        throw error;
      };
      if (!deps.media) return fail(imageErrors.storageUnavailable());
      for (const copy of outcome.copies) {
        let sizes;
        try {
          sizes = await deps.media.copy(
            { streamId: sourceStreamId, imageId: copy.sourceImageId },
            { streamId: copy.targetStreamId, imageId: copy.imageId },
          );
        } catch {
          return fail(imageErrors.storageUnavailable());
        }
        const recorded = deps.storage.recordTransferCopy(
          key,
          epoch,
          copy.imageId,
          sizes,
          now(),
        );
        if (recorded === 'quota') return fail(imageErrors.quotaExceeded());
        if (recorded === 'stale') {
          // Sealed meanwhile (resolve/abort/expiry): publish nothing.
          await removeCopies([
            { streamId: copy.targetStreamId, imageId: copy.imageId },
          ]);
          return { operationId, outcome: 'cancelled' };
        }
      }
      if (!deps.storage.finishTransferPreparation(key, epoch))
        return { operationId, outcome: 'cancelled' };
      return {
        operationId,
        outcome: 'prepared',
        prepareToken: outcome.prepareToken,
        expiresAt: outcome.expiresAt,
        imageCopies: outcome.copies.length,
      };
    },
  );

  app.post<SourceParams & { Body: ItemTransferCommitRequest }>(
    `${base}/commit`,
    {
      schema: {
        params: itemTransferStreamParamsSchema,
        body: itemTransferCommitRequestSchema,
        response: { 200: itemTransferResultSchema },
      },
    },
    async (request, reply): Promise<ItemTransferResult> => {
      reply.header('Cache-Control', 'no-store');
      assertCsrfToken(
        request.cookies[CSRF_COOKIE_NAME],
        request.headers['x-dream-stream-csrf'],
      );
      const sessionHash = session(request.cookies[SESSION_COOKIE_NAME]);
      const { sourceStreamId } = request.params;
      const { operationId, prepareToken } = request.body;
      const targets = deps.storage.readTransferTargetCount(
        sourceStreamId,
        operationId,
        prepareToken,
      );
      const outcome = deps.storage.commitTransfer({
        sessionHash,
        now: now(),
        sourceStreamId,
        operationId,
        prepareToken,
        epoch: deps.storage.transferTokens.epoch,
        preconditions: Array.from({ length: targets + 1 }, () => randomUUID()),
      });
      if (outcome.kind === 'applied' || outcome.kind === 'cancelled')
        return {
          operationId,
          outcome: outcome.kind === 'applied' ? 'applied' : 'cancelled',
        };
      await removeCopies(outcome.discarded);
      if (outcome.kind === 'forbidden') throw new OnlineAccessError(403);
      if (outcome.kind === 'quota') throw imageErrors.quotaExceeded();
      throw new OnlineConflict('Transfer precondition failed');
    },
  );

  for (const action of ['resolve', 'abort'] as const)
    app.post<SourceParams & { Body: ItemTransferOperationRequest }>(
      `${base}/${action}`,
      {
        schema: {
          params: itemTransferStreamParamsSchema,
          body: itemTransferOperationRequestSchema,
          response: { 200: itemTransferResultSchema },
        },
      },
      async (request, reply): Promise<ItemTransferResult> => {
        reply.header('Cache-Control', 'no-store');
        assertCsrfToken(
          request.cookies[CSRF_COOKIE_NAME],
          request.headers['x-dream-stream-csrf'],
        );
        const { operationId } = request.body;
        const result = deps.storage.resolveTransfer(
          session(request.cookies[SESSION_COOKIE_NAME]),
          now(),
          request.params.sourceStreamId,
          operationId,
        );
        await removeCopies(result.discarded);
        return { operationId, outcome: result.outcome };
      },
    );
}
