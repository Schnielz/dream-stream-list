import '@fastify/cookie';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  isValidRemindBefore,
  isValidTimeZone,
  normalizePushEndpoint,
  personalReminderBodySchema,
  personalReminderParamsSchema,
  reminderApiErrorSchema,
  routeContracts,
  type PersonalReminderBody,
  type PushSubscriptionRequest,
  type PushTestResponse,
} from '@dream-stream/contracts';
import { RateLimitedError } from './auth/rate-limit.js';
import { CSRF_COOKIE_NAME, assertCsrfToken } from './auth/security.js';
import {
  SESSION_COOKIE_NAME,
  hashSessionToken,
  type SessionClock,
} from './auth/session.js';
import { InvalidRequestError } from './auth/agent-token.js';
import { testNotification } from './push/payload.js';
import { deliveryFinish } from './push/planner.js';
import type { PushSender } from './push/push-sender.js';
import { isValidAuthSecret, isValidP256Point } from './push/web-push-crypto.js';
import type { Storage } from './storage/index.js';
import { OnlineAccessError } from './storage/online.js';

/** 400 with its own code: the browser uses a push service not allowlisted. */
export class PushEndpointNotAllowedError extends Error {
  constructor() {
    super('Dieser Browser nutzt einen nicht freigegebenen Push-Dienst.');
  }
}

export interface ReminderRouteDependencies {
  readonly storage: Storage;
  readonly clock: SessionClock;
  /** Without it the server has no push delivery (`available: false`). */
  readonly push?: PushSender | undefined;
}

type ContractId = (typeof routeContracts)[number]['id'];
function route<Id extends ContractId>(
  id: Id,
): Extract<(typeof routeContracts)[number], { id: Id }> {
  const found = routeContracts.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`Route contract is missing: ${id}`);
  return found as Extract<(typeof routeContracts)[number], { id: Id }>;
}

/** Per account and minute (in memory, single writer). */
class MinuteLimiter {
  private readonly use = new Map<string, { minute: number; count: number }>();
  constructor(
    private readonly limit: number,
    private readonly clock: SessionClock,
  ) {}
  consume(key: string): void {
    const minute = Math.floor(this.clock.now().getTime() / 60_000);
    const current = this.use.get(key);
    const count = current?.minute === minute ? current.count + 1 : 1;
    // Old windows are overwritten per key; the map holds one row per account.
    this.use.set(key, { minute, count });
    if (count > this.limit) throw new RateLimitedError(60);
  }
}

const streamParams = {
  type: 'object',
  properties: { streamId: personalReminderParamsSchema.properties.streamId },
  required: ['streamId'],
  additionalProperties: false,
} as const;

/**
 * #262 (ADR-33 §3, §5): cookie routes for personal reminders and push
 * devices. Session (incl. `auth_generation`), CSRF header on writes, Origin
 * by the global hook; never another account's data or ID. Endpoints are
 * capability URLs: only in bodies, never logged.
 */
export function registerReminderRoutes(
  app: FastifyInstance,
  deps: ReminderRouteDependencies,
): void {
  const now = () => deps.clock.now().toISOString();
  const sessionHash = (request: FastifyRequest): string => {
    const token = request.cookies[SESSION_COOKIE_NAME];
    if (!token) throw new OnlineAccessError(401);
    return hashSessionToken(token);
  };
  const csrf = (request: FastifyRequest) =>
    assertCsrfToken(
      request.cookies[CSRF_COOKIE_NAME],
      request.headers['x-dream-stream-csrf'],
    );
  const errors = {
    400: reminderApiErrorSchema,
    401: reminderApiErrorSchema,
    403: reminderApiErrorSchema,
    404: reminderApiErrorSchema,
    409: reminderApiErrorSchema,
  };

  const list = route('personalReminders.list');
  app.get<{ Params: { streamId: string } }>(
    list.path,
    {
      schema: {
        params: streamParams,
        response: { 200: list.responseSchema, ...errors },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      return reply.send({
        reminders: deps.storage.listPersonalRemindersForSession(
          sessionHash(request),
          now(),
          request.params.streamId,
        ),
      });
    },
  );

  const put = route('personalReminders.put');
  app.put<{
    Params: { streamId: string; entryId: string };
    Body: PersonalReminderBody;
  }>(
    put.path,
    {
      schema: {
        params: personalReminderParamsSchema,
        body: personalReminderBodySchema,
        response: { 200: put.responseSchema, ...errors },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      csrf(request);
      return reply.send(
        deps.storage.putPersonalReminderForSession(
          sessionHash(request),
          now(),
          request.params.streamId,
          request.params.entryId,
          validReminderBody(request.body),
        ),
      );
    },
  );

  const remove = route('personalReminders.delete');
  app.delete<{ Params: { streamId: string; entryId: string } }>(
    remove.path,
    {
      schema: {
        params: personalReminderParamsSchema,
        response: errors,
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      csrf(request);
      deps.storage.deletePersonalReminderForSession(
        sessionHash(request),
        now(),
        request.params.streamId,
        request.params.entryId,
      );
      return reply.code(204).send();
    },
  );

  const config = route('push.config');
  app.get(
    config.path,
    { schema: { response: { 200: config.responseSchema, ...errors } } },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      deps.storage.readSessionAccountId(sessionHash(request), now());
      return reply.send(
        deps.push
          ? { available: true, publicKey: deps.push.publicKey }
          : { available: false },
      );
    },
  );

  // #358 (ADR-33 §5): this session's own registered endpoints, so the
  // device can recognise a 410/404-evicted endpoint and re-subscribe.
  const pushList = route('push.list');
  app.get(
    pushList.path,
    { schema: { response: { 200: pushList.responseSchema, ...errors } } },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const endpoints = deps.storage.pushSubscriptionEndpointsForSession(
        sessionHash(request),
        now(),
      );
      return reply.send({ endpoints });
    },
  );

  const subscribeLimiter = new MinuteLimiter(10, deps.clock);
  const subscribe = route('push.subscribe');
  app.put<{ Body: PushSubscriptionRequest }>(
    subscribe.path,
    {
      schema: {
        body: subscribe.requestSchema,
        response: { 200: subscribe.responseSchema, ...errors },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      csrf(request);
      const hash = sessionHash(request);
      const account = deps.storage.readSessionAccountId(hash, now());
      subscribeLimiter.consume(account.userId);
      const endpoint = normalizePushEndpoint(request.body.endpoint);
      if (endpoint === null) throw new PushEndpointNotAllowedError();
      const { p256dh, auth } = request.body.keys;
      if (!isValidP256Point(p256dh) || !isValidAuthSecret(auth))
        throw new InvalidRequestError('Invalid subscription keys.');
      const zone = validZone(request.body.zone);
      deps.storage.upsertPushSubscriptionForSession(hash, now(), {
        endpoint,
        p256dh,
        auth,
        zone,
      });
      return reply.send({ registered: true });
    },
  );

  const unsubscribe = route('push.unsubscribe');
  app.post<{ Body: { endpoint: string } }>(
    unsubscribe.path,
    {
      schema: {
        body: unsubscribe.requestSchema,
        response: errors,
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      csrf(request);
      const endpoint =
        normalizePushEndpoint(request.body.endpoint) ?? request.body.endpoint;
      deps.storage.removePushSubscriptionForSession(
        sessionHash(request),
        now(),
        endpoint,
      );
      return reply.code(204).send();
    },
  );

  const testLimiter = new MinuteLimiter(3, deps.clock);
  const test = route('push.test');
  app.post<{ Body: { endpoint: string } }>(
    test.path,
    {
      schema: {
        body: test.requestSchema,
        response: { 200: test.responseSchema, ...errors },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      csrf(request);
      const hash = sessionHash(request);
      const account = deps.storage.readSessionAccountId(hash, now());
      testLimiter.consume(account.userId);
      const endpoint = normalizePushEndpoint(request.body.endpoint);
      const subscription =
        endpoint === null
          ? undefined
          : deps.storage.ownPushSubscriptionForSession(hash, now(), endpoint);
      if (!subscription)
        return reply.code(404).send({
          error: { code: 'NOT_FOUND', message: 'Device not registered.' },
        });
      if (!deps.push)
        return reply.code(409).send({
          error: { code: 'CONFLICT', message: 'Push is not configured.' },
        });
      const sentMs = deps.clock.now().getTime();
      const language = deps.storage.languageForUser(account.userId) ?? 'en';
      const outcome = await deps.push.send(
        subscription,
        testNotification(sentMs, language),
        { ttl: 60, nowMs: sentMs },
      );
      const finish = deliveryFinish(outcome, 3, sentMs, sentMs);
      deps.storage.reminders.subscriptionOutcome(
        subscription.id,
        finish,
        now(),
      );
      const answer: PushTestResponse = {
        outcome:
          outcome.outcome === 'accepted'
            ? 'accepted'
            : outcome.outcome === 'rejected'
              ? 'rejected'
              : 'unclear',
      };
      return reply.send(answer);
    },
  );
}

/** ADR-33: known IANA zone (canonical), else 400 like an unknown due zone. */
export function validZone(zone: string): string {
  if (!isValidTimeZone(zone)) throw new InvalidRequestError('Unknown zone.');
  return zone;
}

export function validReminderBody(body: PersonalReminderBody) {
  if (!isValidRemindBefore(body.before))
    throw new InvalidRequestError('Invalid reminder.');
  return { before: body.before, zone: validZone(body.zone) };
}
