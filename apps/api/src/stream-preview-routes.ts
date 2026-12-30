import '@fastify/cookie';
import type { FastifyInstance } from 'fastify';
import { folderApiErrorSchema, routeContracts } from '@dream-stream/contracts';
import {
  SESSION_COOKIE_NAME,
  hashSessionToken,
  type SessionClock,
} from './auth/session.js';
import type { Storage } from './storage/index.js';
import { OnlineAccessError } from './storage/online.js';

export interface StreamPreviewRouteDependencies {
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
 * ADR-45 §1: stream previews for the overview. Cookie session only; agent
 * bearer tokens get no access. The texts are never logged.
 */
export function registerStreamPreviewRoutes(
  app: FastifyInstance,
  deps: StreamPreviewRouteDependencies,
): void {
  const list = route('streamPreviews.list');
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
      const previews = token
        ? deps.storage.readStreamPreviewsForSession(
            hashSessionToken(token),
            deps.clock.now().toISOString(),
          )
        : undefined;
      if (!previews) throw new OnlineAccessError(401);
      return reply.send({ previews });
    },
  );
}
