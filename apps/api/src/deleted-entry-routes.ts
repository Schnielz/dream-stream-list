import '@fastify/cookie';
import type { FastifyInstance } from 'fastify';
import {
  folderApiErrorSchema,
  restoreEntryRequestSchema,
  routeContracts,
  type RestoreEntryRequest,
} from '@dream-stream/contracts';
import { CSRF_COOKIE_NAME, assertCsrfToken } from './auth/security.js';
import {
  SESSION_COOKIE_NAME,
  hashSessionToken,
  type SessionClock,
} from './auth/session.js';
import type { Storage } from './storage/index.js';
import { OnlineAccessError } from './storage/online.js';

export interface DeletedEntryRouteDependencies {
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
 * ADR-42 (#189): deleted entries of one stream. Cookie session, CSRF and
 * Origin like the archive routes; agent bearer tokens get no access.
 */
export function registerDeletedEntryRoutes(
  app: FastifyInstance,
  deps: DeletedEntryRouteDependencies,
): void {
  const now = () => deps.clock.now().toISOString();
  const errors = {
    401: folderApiErrorSchema,
    403: folderApiErrorSchema,
    404: folderApiErrorSchema,
    409: folderApiErrorSchema,
  };

  const list = route('deletedEntries.list');
  app.get<{ Params: { streamId: string } }>(
    list.path,
    {
      schema: {
        params: list.requestSchema,
        response: { 200: list.responseSchema, ...errors },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const token = request.cookies[SESSION_COOKIE_NAME];
      if (!token) throw new OnlineAccessError(401);
      return reply.send(
        deps.storage.readDeletedEntriesForSession(
          hashSessionToken(token),
          now(),
          request.params.streamId,
        ),
      );
    },
  );

  const restore = route('deletedEntries.restore');
  app.post<{ Params: { streamId: string }; Body: RestoreEntryRequest }>(
    restore.path,
    {
      schema: {
        params: {
          type: 'object',
          properties: { streamId: restore.requestSchema.properties.streamId },
          required: ['streamId'],
          additionalProperties: false,
        },
        body: restoreEntryRequestSchema,
        response: { 200: restore.responseSchema, ...errors },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      assertCsrfToken(
        request.cookies[CSRF_COOKIE_NAME],
        request.headers['x-dream-stream-csrf'],
      );
      const token = request.cookies[SESSION_COOKIE_NAME];
      if (!token) throw new OnlineAccessError(401);
      deps.storage.restoreDeletedEntryForSession(
        hashSessionToken(token),
        now(),
        request.params.streamId,
        request.body,
      );
      return reply.send({ entryId: request.body.entryId, restored: true });
    },
  );
}
