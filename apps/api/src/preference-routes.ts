import '@fastify/cookie';
import type { FastifyInstance } from 'fastify';
import { isLanguage, routeContracts } from '@dream-stream/contracts';
import { CSRF_COOKIE_NAME, assertCsrfToken } from './auth/security.js';
import {
  SESSION_COOKIE_NAME,
  hashSessionToken,
  type SessionClock,
} from './auth/session.js';
import type { Storage } from './storage/index.js';
import { OnlineAccessError } from './storage/online.js';

export interface PreferenceRouteDependencies {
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
 * #352 (ADR-39 §3): the account's own language preference. Cookie session,
 * CSRF and Origin (checked by the global hook for every non-GET outside
 * `/v1/agent/`) like every other app route; agent bearer tokens never see
 * it (never registered under `/v1/agent/`, and non-agent routes reject any
 * Authorization header outright, ADR-28 §2). `PUT` is idempotent, no
 * revision, last writer wins (ADR-39 §3).
 */
export function registerPreferenceRoutes(
  app: FastifyInstance,
  deps: PreferenceRouteDependencies,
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

  const get = route('preferences.get');
  app.get(
    get.path,
    { schema: { response: { 200: get.responseSchema } } },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const token = request.cookies[SESSION_COOKIE_NAME];
      const language = token
        ? deps.storage.getAccountLanguage(hashSessionToken(token), now())
        : undefined;
      if (language === undefined) throw new OnlineAccessError(401);
      return reply.send({ language });
    },
  );

  const put = route('preferences.put');
  app.put<{ Body: { language: string } }>(
    put.path,
    {
      schema: {
        body: put.requestSchema,
        response: { 200: put.responseSchema },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      csrf(request);
      const { language } = request.body;
      if (!isLanguage(language))
        throw new Error('Unreachable: schema already rejected it.');
      const saved = deps.storage.setAccountLanguage(
        sessionHash(request),
        now(),
        language,
      );
      return reply.code(200).send({ language: saved });
    },
  );
}
