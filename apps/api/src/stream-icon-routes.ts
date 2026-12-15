import '@fastify/cookie';
import type { FastifyInstance } from 'fastify';
import {
  isStreamIconColor,
  normalizeStreamIconEmoji,
  routeContracts,
  streamIconApiErrorSchema,
  streamIconPutRequestSchema,
  type StreamIcon,
} from '@dream-stream/contracts';
import { CSRF_COOKIE_NAME, assertCsrfToken } from './auth/security.js';
import {
  SESSION_COOKIE_NAME,
  hashSessionToken,
  type SessionClock,
} from './auth/session.js';
import type { Storage } from './storage/index.js';
import { OnlineAccessError } from './storage/online.js';

export interface StreamIconRouteDependencies {
  readonly storage: Storage;
  readonly clock: SessionClock;
}

type ContractId = (typeof routeContracts)[number]['id'];
function route<Id extends ContractId>(
  id: Id,
): Extract<(typeof routeContracts)[number], { id: Id }> {
  const found = routeContracts.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`Route contract is missing: ${id}`);
  return found as Extract<(typeof routeContracts)[number], { id: Id }>;
}

/**
 * Thrown by the handler, never storage, before any write: invalid emoji
 * (fails the grapheme rule) or unknown colour. Mapped to
 * `400 STREAM_ICON_INVALID` by the app-wide error handler.
 */
export class StreamIconInvalidError extends Error {
  constructor() {
    super('Invalid emoji or colour.');
    this.name = 'StreamIconInvalidError';
  }
}

/**
 * ADR-38 (#282 PR 1): shared stream icons (emoji + colour). Cookie
 * session, CSRF and Origin (checked by the global hook for every non-GET
 * outside `/v1/agent/`) like the folder routes; agent bearer tokens never
 * see icons. The owner check distinguishes `404` (non-member, unknown or
 * soft-deleted stream) from `403` (member but not owner, ADR-38 §3) inside
 * storage; only the emoji/colour validation happens here, before storage
 * is touched, answering `400 STREAM_ICON_INVALID`.
 */
export function registerStreamIconRoutes(
  app: FastifyInstance,
  deps: StreamIconRouteDependencies,
): void {
  const now = () => deps.clock.now().toISOString();
  const sessionHash = (request: {
    cookies: Record<string, string | undefined>;
  }): string => {
    const token = request.cookies[SESSION_COOKIE_NAME];
    if (!token) throw new OnlineAccessError(401);
    return hashSessionToken(token);
  };
  const csrf = (request: {
    cookies: Record<string, string | undefined>;
    headers: Record<string, unknown>;
  }) =>
    assertCsrfToken(
      request.cookies[CSRF_COOKIE_NAME],
      request.headers['x-dream-stream-csrf'] as string | undefined,
    );

  const list = route('streamIcons.list');
  app.get(
    list.path,
    {
      schema: {
        response: { 200: list.responseSchema, 401: streamIconApiErrorSchema },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const token = request.cookies[SESSION_COOKIE_NAME];
      const icons = token
        ? deps.storage.readStreamIconsForSession(hashSessionToken(token), now())
        : undefined;
      if (!icons) throw new OnlineAccessError(401);
      return reply.send({ icons });
    },
  );

  const put = route('streamIcons.put');
  app.put<{
    Params: { streamId: string };
    Body: { emoji: string | null; color: StreamIcon['color'] };
  }>(
    put.path,
    {
      schema: {
        params: {
          type: 'object',
          properties: { streamId: put.requestSchema.properties.streamId },
          required: ['streamId'],
          additionalProperties: false,
        },
        body: streamIconPutRequestSchema,
        response: {
          200: put.responseSchema,
          400: streamIconApiErrorSchema,
          401: streamIconApiErrorSchema,
          403: streamIconApiErrorSchema,
          404: streamIconApiErrorSchema,
        },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      csrf(request);
      const normalizedEmoji =
        request.body.emoji === null
          ? null
          : normalizeStreamIconEmoji(request.body.emoji);
      if (
        (request.body.emoji !== null && normalizedEmoji === null) ||
        !isStreamIconColor(request.body.color)
      )
        throw new StreamIconInvalidError();
      const icon = deps.storage.putStreamIconForSession(
        sessionHash(request),
        now(),
        request.params.streamId,
        normalizedEmoji,
        request.body.color,
      );
      return reply.code(200).send(icon);
    },
  );

  const del = route('streamIcons.delete');
  app.delete<{ Params: { streamId: string } }>(
    del.path,
    {
      schema: {
        params: {
          type: 'object',
          properties: { streamId: del.requestSchema.properties.streamId },
          required: ['streamId'],
          additionalProperties: false,
        },
        response: {
          401: streamIconApiErrorSchema,
          403: streamIconApiErrorSchema,
          404: streamIconApiErrorSchema,
        },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      csrf(request);
      deps.storage.deleteStreamIconForSession(
        sessionHash(request),
        now(),
        request.params.streamId,
      );
      return reply.code(204).send();
    },
  );
}
