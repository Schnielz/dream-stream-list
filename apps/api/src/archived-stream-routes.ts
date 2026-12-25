import '@fastify/cookie';
import type { FastifyInstance } from 'fastify';
import {
  archivedStreamPutRequestSchema,
  folderApiErrorSchema,
  routeContracts,
} from '@dream-stream/contracts';
import { CSRF_COOKIE_NAME, assertCsrfToken } from './auth/security.js';
import {
  SESSION_COOKIE_NAME,
  hashSessionToken,
  type SessionClock,
} from './auth/session.js';
import type { Storage } from './storage/index.js';
import { OnlineAccessError } from './storage/online.js';

export interface ArchivedStreamRouteDependencies {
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
 * ADR-40 (#284): the personal stream archive. Cookie session, CSRF and
 * Origin like the folder routes; agent bearer tokens get no access.
 */
export function registerArchivedStreamRoutes(
  app: FastifyInstance,
  deps: ArchivedStreamRouteDependencies,
): void {
  const now = () => deps.clock.now().toISOString();

  const list = route('archivedStreams.list');
  app.get(
    list.path,
    {
      schema: {
        response: { 200: list.responseSchema, 401: folderApiErrorSchema },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const token = request.cookies[SESSION_COOKIE_NAME];
      const streamIds = token
        ? deps.storage.readArchivedStreamsForSession(
            hashSessionToken(token),
            now(),
          )
        : undefined;
      if (!streamIds) throw new OnlineAccessError(401);
      return reply.send({ streamIds });
    },
  );

  const put = route('archivedStreams.put');
  app.put<{ Params: { streamId: string }; Body: { archived: boolean } }>(
    put.path,
    {
      schema: {
        params: {
          type: 'object',
          properties: { streamId: put.requestSchema.properties.streamId },
          required: ['streamId'],
          additionalProperties: false,
        },
        body: archivedStreamPutRequestSchema,
        response: {
          200: put.responseSchema,
          401: folderApiErrorSchema,
          404: folderApiErrorSchema,
          409: folderApiErrorSchema,
        },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      assertCsrfToken(
        request.cookies[CSRF_COOKIE_NAME],
        request.headers['x-dream-stream-csrf'] as string | undefined,
      );
      const token = request.cookies[SESSION_COOKIE_NAME];
      if (!token) throw new OnlineAccessError(401);
      return reply.send({
        streamIds: deps.storage.putArchivedStreamForSession(
          hashSessionToken(token),
          now(),
          request.params.streamId,
          request.body.archived,
        ),
      });
    },
  );
}
