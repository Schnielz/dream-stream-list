import '@fastify/cookie';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  SHARING_LIMITS,
  invitationTokenRequestSchema,
  memberRemoveQuerySchema,
  routeContracts,
  sharingApiErrorSchema,
  type InvitationTokenRequest,
} from '@dream-stream/contracts';
import { createPrefixedSecret, hashAgentToken } from './auth/agent-token.js';
import { LoginAttemptLimiter } from './auth/rate-limit.js';
import { normalizeUsername } from './auth/registration.js';
import { CSRF_COOKIE_NAME, assertCsrfToken } from './auth/security.js';
import {
  SESSION_COOKIE_NAME,
  hashSessionToken,
  type SessionClock,
} from './auth/session.js';
import type { Storage } from './storage/index.js';
import { OnlineAccessError } from './storage/online.js';

export interface SharingRouteDependencies {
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

const INVITATION_PREFIX = 'dsl_inv_';
const emptyBody = {
  type: 'object',
  properties: {},
  additionalProperties: false,
} as const;
const streamParams = {
  type: 'object',
  properties: {
    streamId: route('streams.leave').requestSchema.properties.streamId,
  },
  required: ['streamId'],
  additionalProperties: false,
} as const;

/**
 * ADR-30 §2/§3: invitation links and memberships. Cookie session, CSRF and
 * Origin (the global hook checks Origin on every non-GET outside
 * `/v1/agent/`); bearer requests never get here. Rights are re-checked in
 * each storage transaction; nothing here logs a token or a body.
 */
export function registerSharingRoutes(
  app: FastifyInstance,
  deps: SharingRouteDependencies,
): void {
  const now = () => deps.clock.now().toISOString();
  // Per account, never per IP (one nginx in front), counted before lookup.
  const createLimiter = new LoginAttemptLimiter({
    maxAttempts: SHARING_LIMITS.createPerHour,
    windowMilliseconds: 60 * 60 * 1_000,
    clock: deps.clock,
  });
  const redeemLimiter = new LoginAttemptLimiter({
    maxAttempts: SHARING_LIMITS.redeemPer15Minutes,
    windowMilliseconds: 15 * 60 * 1_000,
    clock: deps.clock,
  });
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
  /** The session's account for the limiter; the write re-checks it. */
  const accountOf = (hash: string): string => {
    const account = deps.storage.readSessionAccount(hash, now());
    if (!account) throw new OnlineAccessError(401);
    return account.userId;
  };
  const errors = {
    400: sharingApiErrorSchema,
    401: sharingApiErrorSchema,
    403: sharingApiErrorSchema,
    404: sharingApiErrorSchema,
    409: sharingApiErrorSchema,
    429: sharingApiErrorSchema,
  };

  const overview = route('sharing.overview');
  app.get(
    overview.path,
    {
      schema: { response: { 200: overview.responseSchema, 401: errors[401] } },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const token = request.cookies[SESSION_COOKIE_NAME];
      const overview = token
        ? deps.storage.sharingOverviewForSession(hashSessionToken(token), now())
        : undefined;
      if (!overview) throw new OnlineAccessError(401);
      return reply.send(overview);
    },
  );

  const create = route('invitations.create');
  app.post<{ Params: { streamId: string } }>(
    create.path,
    {
      schema: {
        params: streamParams,
        body: emptyBody,
        response: { 201: create.responseSchema, ...errors },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      csrf(request);
      const hash = sessionHash(request);
      createLimiter.consumeWithRetryAfter(accountOf(hash));
      // Secret and hash before the write lock; only the hash is stored.
      const token = createPrefixedSecret(INVITATION_PREFIX);
      const invitation = deps.storage.createInvitationForSession(
        hash,
        now(),
        request.params.streamId,
        {
          invitationId: `inv_${randomBytes(16).toString('base64url')}`,
          tokenHash: hashAgentToken(token),
        },
      );
      return reply.code(201).send({ invitation, token });
    },
  );

  const revoke = route('invitations.revoke');
  app.delete<{ Params: { streamId: string; invitationId: string } }>(
    revoke.path,
    { schema: { params: revoke.requestSchema, response: errors } },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      csrf(request);
      deps.storage.revokeInvitationForSession(
        sessionHash(request),
        now(),
        request.params.streamId,
        request.params.invitationId,
      );
      return reply.code(204).send();
    },
  );

  /** Shared by preview, accept and decline: one budget per account. */
  const redeem = (
    request: FastifyRequest<{ Body: InvitationTokenRequest }>,
  ) => {
    csrf(request);
    const hash = sessionHash(request);
    redeemLimiter.consumeWithRetryAfter(accountOf(hash));
    return { session: hash, tokenHash: hashAgentToken(request.body.token) };
  };
  const preview = route('invitations.preview');
  app.post<{ Body: InvitationTokenRequest }>(
    preview.path,
    {
      schema: {
        body: invitationTokenRequestSchema,
        response: { 200: preview.responseSchema, ...errors },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const { session, tokenHash } = redeem(request);
      return reply.send(
        deps.storage.previewInvitationForSession(session, now(), tokenHash),
      );
    },
  );
  const accept = route('invitations.accept');
  app.post<{ Body: InvitationTokenRequest }>(
    accept.path,
    {
      schema: {
        body: invitationTokenRequestSchema,
        response: { 200: accept.responseSchema, ...errors },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const { session, tokenHash } = redeem(request);
      return reply.send(
        deps.storage.acceptInvitationForSession(session, now(), tokenHash),
      );
    },
  );
  const decline = route('invitations.decline');
  app.post<{ Body: InvitationTokenRequest }>(
    decline.path,
    { schema: { body: invitationTokenRequestSchema, response: errors } },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const { session, tokenHash } = redeem(request);
      deps.storage.declineInvitationForSession(session, now(), tokenHash);
      return reply.code(204).send();
    },
  );

  const remove = route('members.remove');
  app.delete<{
    Params: { streamId: string; username: string };
    Querystring: { revokeOpenInvitations?: '1' };
  }>(
    remove.path,
    {
      schema: {
        params: {
          type: 'object',
          properties: {
            streamId: remove.requestSchema.properties.streamId,
            username: remove.requestSchema.properties.username,
          },
          required: ['streamId', 'username'],
          additionalProperties: false,
        },
        querystring: memberRemoveQuerySchema,
        response: errors,
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      csrf(request);
      deps.storage.removeMemberForSession(
        sessionHash(request),
        now(),
        request.params.streamId,
        normalizeUsername(request.params.username),
        request.query.revokeOpenInvitations === '1',
      );
      return reply.code(204).send();
    },
  );

  const leave = route('streams.leave');
  app.post<{ Params: { streamId: string } }>(
    leave.path,
    { schema: { params: streamParams, body: emptyBody, response: errors } },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      csrf(request);
      deps.storage.leaveStreamForSession(
        sessionHash(request),
        now(),
        request.params.streamId,
      );
      return reply.code(204).send();
    },
  );
}
