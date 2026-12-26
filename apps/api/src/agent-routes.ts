import '@fastify/cookie';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  apiErrorSchema,
  imageApiErrorSchema,
  imagePathParamsSchema,
  imageVariantQuerySchema,
  personalReminderBodySchema,
  personalReminderParamsSchema,
  reminderApiErrorSchema,
  routeContracts,
  type PersonalReminderBody,
  type AgentTokenCreateRequest,
  type AgentTokenScope,
  type ImageVariant,
  type OnlineMutationRequest,
  type OnlineResult,
} from '@dream-stream/contracts';
import {
  AgentUnauthenticatedError,
  InvalidRequestError,
  assertCreatableScopes,
  assertDeleteAcknowledged,
  createAgentTokenId,
  createAgentTokenPlaintext,
  hashAgentToken,
  readBearerToken,
  type AgentRequestLimiter,
} from './auth/agent-token.js';
import { verifyPassword } from './auth/password.js';
import type { LoginAttemptLimiter } from './auth/rate-limit.js';
import { imageErrors } from './images/errors.js';
import type { MediaBackend } from './images/media-backend.js';
import { sendImage } from './image-routes.js';
import { normalizeUsername } from './auth/registration.js';
import {
  ForbiddenRequestError,
  CSRF_COOKIE_NAME,
  assertCsrfToken,
} from './auth/security.js';
import {
  SESSION_COOKIE_NAME,
  hashSessionToken,
  type SessionClock,
} from './auth/session.js';
import type { AgentPrincipal } from './storage/agent-tokens.js';
import { STATE_REQUIREMENT, assertScope } from './storage/agent-writes.js';
import type { Storage } from './storage/index.js';
import { OnlineAccessError } from './storage/online.js';
import { validReminderBody } from './reminder-routes.js';

export interface AgentRouteDependencies {
  readonly storage: Storage;
  readonly clock: SessionClock;
  /** The login limiter itself: token creation shares its budget (ADR-28 §6). */
  readonly loginAttemptLimiter: LoginAttemptLimiter;
  readonly agentLimiter: AgentRequestLimiter;
  /** Only the image routes need it; absent without the `media` service. */
  readonly media?: MediaBackend | undefined;
  readonly passwordVerifier?: (
    hash: string,
    password: string,
  ) => Promise<boolean>;
}

type ContractId = (typeof routeContracts)[number]['id'];
function route<Id extends ContractId>(
  id: Id,
): Extract<(typeof routeContracts)[number], { id: Id }> {
  const found = routeContracts.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`Route contract is missing: ${id}`);
  return found as Extract<(typeof routeContracts)[number], { id: Id }>;
}

const unauthenticated = {
  error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' },
} as const;
const streamForbidden = {
  error: { code: 'FORBIDDEN', message: 'Stream access is not permitted.' },
} as const;

/**
 * `/v1/account/agent-tokens`: cookie session, CSRF and Origin only (the
 * global Origin check covers every non-agent mutation). Bearer requests
 * never get here (Authorization outside `/v1/agent/` is a 400).
 */
export function registerAgentTokenRoutes(
  app: FastifyInstance,
  deps: AgentRouteDependencies,
): void {
  const verify = deps.passwordVerifier ?? verifyPassword;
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

  const list = route('agentTokens.list');
  app.get(
    list.path,
    { schema: { response: { 200: list.responseSchema, 401: apiErrorSchema } } },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const agentTokens = deps.storage.listAgentTokensForSession(
        sessionHash(request),
        deps.clock.now().toISOString(),
      );
      if (!agentTokens) return reply.code(401).send(unauthenticated);
      return reply.send({ agentTokens });
    },
  );

  const create = route('agentTokens.create');
  app.post<{ Body: AgentTokenCreateRequest }>(
    create.path,
    {
      schema: {
        body: create.requestSchema,
        response: { 201: create.responseSchema },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      csrf(request);
      const hash = sessionHash(request);
      const requestedAt = deps.clock.now();
      const account = deps.storage.readSessionAccount(
        hash,
        requestedAt.toISOString(),
      );
      if (!account) throw new OnlineAccessError(401);
      const scopes = assertCreatableScopes(request.body.scopes);
      assertDeleteAcknowledged(scopes, request.body.deleteAcknowledged);
      const expiresAt = futureInstant(request.body.expiresAt, requestedAt);
      // Same key and limiter as the login of this account.
      deps.loginAttemptLimiter.consume(
        `${request.ip}:${normalizeUsername(account.username)}`,
      );
      // Argon2 runs before, never inside, the write transaction.
      if (!(await verify(account.passwordHash, request.body.password)))
        throw new ForbiddenRequestError('Password confirmation failed.');
      const token = createAgentTokenPlaintext();
      const agentToken = deps.storage.createAgentTokenForSession(
        hash,
        deps.clock.now().toISOString(),
        {
          tokenId: createAgentTokenId(),
          tokenHash: hashAgentToken(token),
          name: request.body.name,
          scopes,
          streamIds: request.body.streamIds,
          expiresAt,
          authGeneration: account.authGeneration,
        },
      );
      // The only response that ever carries the plaintext.
      return reply.code(201).send({ agentToken, token });
    },
  );

  const revokeAll = route('agentTokens.revokeAll');
  app.post(
    revokeAll.path,
    { schema: { response: { 200: revokeAll.responseSchema } } },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      csrf(request);
      return reply.send(
        deps.storage.revokeAllAgentTokensForSession(
          sessionHash(request),
          deps.clock.now().toISOString(),
        ),
      );
    },
  );

  const revoke = route('agentTokens.revoke');
  app.delete<{ Params: { tokenId: string } }>(
    revoke.path,
    {
      schema: {
        params: revoke.requestSchema,
        response: { 200: revoke.responseSchema },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      csrf(request);
      return reply.send(
        deps.storage.revokeAgentTokenForSession(
          sessionHash(request),
          deps.clock.now().toISOString(),
          request.params.tokenId,
        ),
      );
    },
  );
}

/**
 * `/v1/agent/*` routes. Every request verifies the bearer token, then counts
 * it against the per-token limit (mutations also against their own budget),
 * then checks the scope; the data access verifies the token again in its own
 * transaction – for writes the same `BEGIN IMMEDIATE` as the mutation.
 */
export function registerAgentApiRoutes(
  app: FastifyInstance,
  deps: AgentRouteDependencies,
): void {
  interface Caller {
    readonly principal: AgentPrincipal;
    readonly tokenHash: string;
    readonly now: string;
  }
  const authenticate = (
    request: FastifyRequest,
    kind: 'read' | 'mutation' = 'read',
  ): Caller => {
    const token = readBearerToken(request);
    if (!token) throw new AgentUnauthenticatedError();
    const tokenHash = hashAgentToken(token);
    const now = deps.clock.now().toISOString();
    const principal = deps.storage.authenticateAgentToken(tokenHash, now);
    if (!principal) throw new AgentUnauthenticatedError();
    deps.agentLimiter.consume(principal.tokenId, kind);
    return { principal, tokenHash, now };
  };
  const requireScope = (caller: Caller, scope: AgentTokenScope) => {
    if (!caller.principal.scopes.includes(scope))
      throw new ForbiddenRequestError(`Scope required: ${scope}`);
  };
  /** After the finished read: best effort, never fails the answer. */
  const touched = (caller: Caller, reply: FastifyReply) => {
    deps.storage.touchAgentToken(caller.principal, caller.now);
    return reply.header('Cache-Control', 'no-store');
  };

  const whoami = route('agent.whoami');
  app.get(
    whoami.path,
    { schema: { response: { 200: whoami.responseSchema } } },
    (request, reply) => {
      const caller = authenticate(request);
      const { tokenId, name, scopes, streamIds, expiresAt } = caller.principal;
      return touched(caller, reply).send({
        tokenId,
        name,
        scopes,
        streamIds,
        expiresAt,
      });
    },
  );

  const streams = route('agent.streams');
  app.get(
    streams.path,
    { schema: { response: { 200: streams.responseSchema } } },
    (request, reply) => {
      const caller = authenticate(request);
      const list = deps.storage.listStreamsForAgent(
        caller.tokenHash,
        caller.now,
      );
      if (!list) throw new AgentUnauthenticatedError();
      return touched(caller, reply).send({ streams: list });
    },
  );

  const entries = route('agent.entries');
  app.get<{ Params: { streamId: string } }>(
    entries.path,
    {
      schema: {
        params: entries.requestSchema,
        response: { 200: entries.responseSchema, 403: apiErrorSchema },
      },
    },
    (request, reply) => {
      const caller = authenticate(request);
      requireScope(caller, 'read');
      const result = deps.storage.readStreamEntriesForAgent(
        caller.tokenHash,
        caller.now,
        request.params.streamId,
      );
      if (result.kind === 'unauthenticated')
        throw new AgentUnauthenticatedError();
      if (result.kind === 'forbidden')
        return touched(caller, reply).code(403).send(streamForbidden);
      return touched(caller, reply).send(result.value);
    },
  );

  // #382 (ADR-31 §5): entry images, opt-in scope `images` on top of `read`.
  const authenticateForImages = (request: FastifyRequest): Caller => {
    const caller = authenticate(request);
    requireScope(caller, 'read');
    requireScope(caller, 'images');
    return caller;
  };
  const imageErrorResponses = {
    403: imageApiErrorSchema,
    404: imageApiErrorSchema,
  };

  const imageIndex = route('agent.images.index');
  app.get<{ Params: { streamId: string } }>(
    imageIndex.path,
    {
      schema: {
        params: imageIndex.requestSchema,
        response: { 200: imageIndex.responseSchema, ...imageErrorResponses },
      },
    },
    (request, reply) => {
      const caller = authenticateForImages(request);
      const result = deps.storage.readImageIndexForAgent(
        caller.tokenHash,
        caller.now,
        request.params.streamId,
      );
      if (result.kind === 'unauthenticated')
        throw new AgentUnauthenticatedError();
      if (result.kind === 'forbidden')
        return touched(caller, reply).code(403).send(streamForbidden);
      if (result.kind === 'not_found') throw imageErrors.notFound();
      return touched(caller, reply).send(result.value);
    },
  );

  const imageBytes = route('agent.images.get');
  app.get<{
    Params: { streamId: string; imageId: string };
    Querystring: { variant?: ImageVariant };
  }>(
    imageBytes.path,
    {
      exposeHeadRoute: false,
      schema: {
        params: imagePathParamsSchema,
        querystring: imageVariantQuerySchema,
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const caller = authenticateForImages(request);
      const { streamId, imageId } = request.params;
      const result = deps.storage.readImageForAgent(
        caller.tokenHash,
        caller.now,
        streamId,
        imageId,
      );
      if (result.kind === 'unauthenticated')
        throw new AgentUnauthenticatedError();
      deps.storage.touchAgentToken(caller.principal, caller.now);
      if (result.kind === 'forbidden')
        return reply.code(403).send(streamForbidden);
      if (result.kind === 'not_found') throw imageErrors.notFound();
      return sendImage(
        reply,
        deps.media,
        streamId,
        imageId,
        request.query.variant,
      );
    },
  );

  const search = route('agent.search');
  app.get<{ Querystring: { q: string } }>(
    search.path,
    {
      schema: {
        querystring: search.requestSchema,
        response: { 200: search.responseSchema },
      },
    },
    (request, reply) => {
      const caller = authenticate(request);
      requireScope(caller, 'read');
      const result = deps.storage.searchEntriesForAgent(
        caller.tokenHash,
        caller.now,
        request.query.q,
      );
      if (result.kind === 'unauthenticated')
        throw new AgentUnauthenticatedError();
      return touched(caller, reply).send(result.value);
    },
  );

  // Phase 2: text-free state and writes (ADR-28 §3).
  const state = route('agent.state');
  app.get<{ Params: { streamId: string } }>(
    state.path,
    {
      schema: {
        params: state.requestSchema,
        response: { 200: state.responseSchema, 403: apiErrorSchema },
      },
    },
    (request, reply) => {
      const caller = authenticate(request);
      assertScope(caller.principal.scopes, STATE_REQUIREMENT);
      const result = deps.storage.readStreamStateForAgent(
        caller.tokenHash,
        caller.now,
        request.params.streamId,
      );
      if (result.kind === 'unauthenticated')
        throw new AgentUnauthenticatedError();
      if (result.kind === 'forbidden')
        return touched(caller, reply).code(403).send(streamForbidden);
      return touched(caller, reply).send(result.value);
    },
  );

  /**
   * The write transaction re-verifies token, stream and role; its access
   * errors are answered like on the read routes (uniform 401, stream 403).
   */
  const write = (run: () => OnlineResult): OnlineResult => {
    try {
      return run();
    } catch (error) {
      if (error instanceof OnlineAccessError)
        throw error.status === 401
          ? new AgentUnauthenticatedError()
          : new ForbiddenRequestError(streamForbidden.error.message);
      throw error;
    }
  };

  const mutate = route('agent.mutate');
  app.post<{ Params: { streamId: string }; Body: OnlineMutationRequest }>(
    mutate.path,
    {
      schema: {
        params: state.requestSchema,
        body: mutate.requestSchema,
        response: { 200: mutate.responseSchema },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const caller = authenticate(request, 'mutation');
      return write(() =>
        deps.storage.mutateOnlineForAgent(
          caller.tokenHash,
          caller.now,
          request.params.streamId,
          request.body,
        ),
      );
    },
  );

  // Reconciliation is not a mutation for the limit (ADR-28 §7): a token at
  // its mutation budget can still find out whether its last write applied.
  const resolve = route('agent.resolve');
  app.post<{ Params: { streamId: string }; Body: { operationId: string } }>(
    resolve.path,
    {
      schema: {
        params: state.requestSchema,
        body: resolve.requestSchema,
        response: { 200: resolve.responseSchema },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const caller = authenticate(request);
      return write(() =>
        deps.storage.resolveOnlineForAgent(
          caller.tokenHash,
          caller.now,
          request.params.streamId,
          request.body.operationId,
        ),
      );
    },
  );
}

/**
 * #262 (ADR-33 §3): the token owner's personal reminders. `read` lists,
 * `edit` sets and removes (no new scope: token rights are immutable);
 * writes count against the token's mutation budget. Stream selection and
 * membership apply like on every agent route.
 */
export function registerAgentReminderRoutes(
  app: FastifyInstance,
  deps: AgentRouteDependencies,
): void {
  const authenticate = (
    request: FastifyRequest,
    kind: 'read' | 'mutation',
    scope: AgentTokenScope,
  ) => {
    const token = readBearerToken(request);
    if (!token) throw new AgentUnauthenticatedError();
    const tokenHash = hashAgentToken(token);
    const now = deps.clock.now().toISOString();
    const principal = deps.storage.authenticateAgentToken(tokenHash, now);
    if (!principal) throw new AgentUnauthenticatedError();
    deps.agentLimiter.consume(principal.tokenId, kind);
    if (!principal.scopes.includes(scope))
      throw new ForbiddenRequestError(`Scope required: ${scope}`);
    return { principal, tokenHash, now };
  };
  /** Access errors of the data layer answered like other agent routes. */
  const guarded = <T>(run: () => T): T => {
    try {
      return run();
    } catch (error) {
      if (error instanceof OnlineAccessError)
        throw error.status === 401
          ? new AgentUnauthenticatedError()
          : new ForbiddenRequestError(streamForbidden.error.message);
      throw error;
    }
  };
  const errors = {
    400: reminderApiErrorSchema,
    401: reminderApiErrorSchema,
    403: reminderApiErrorSchema,
    404: reminderApiErrorSchema,
    409: reminderApiErrorSchema,
    429: reminderApiErrorSchema,
  };

  const list = route('agent.personalReminders');
  app.get<{ Params: { streamId: string } }>(
    list.path,
    {
      schema: {
        params: list.requestSchema,
        response: { 200: list.responseSchema, ...errors },
      },
    },
    (request, reply) => {
      const caller = authenticate(request, 'read', 'read');
      const reminders = guarded(() =>
        deps.storage.listPersonalRemindersForAgent(
          caller.tokenHash,
          caller.now,
          request.params.streamId,
        ),
      );
      deps.storage.touchAgentToken(caller.principal, caller.now);
      return reply.header('Cache-Control', 'no-store').send({ reminders });
    },
  );

  const put = route('agent.personalReminderPut');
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
      const caller = authenticate(request, 'mutation', 'edit');
      const value = validReminderBody(request.body);
      const saved = guarded(() =>
        deps.storage.putPersonalReminderForAgent(
          caller.tokenHash,
          caller.now,
          request.params.streamId,
          request.params.entryId,
          value,
        ),
      );
      deps.storage.touchAgentToken(caller.principal, caller.now);
      return reply.send(saved);
    },
  );

  const remove = route('agent.personalReminderDelete');
  app.delete<{ Params: { streamId: string; entryId: string } }>(
    remove.path,
    {
      schema: { params: personalReminderParamsSchema, response: errors },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const caller = authenticate(request, 'mutation', 'edit');
      guarded(() =>
        deps.storage.deletePersonalReminderForAgent(
          caller.tokenHash,
          caller.now,
          request.params.streamId,
          request.params.entryId,
        ),
      );
      deps.storage.touchAgentToken(caller.principal, caller.now);
      return reply.code(204).send();
    },
  );
}

/** `null` stays `null`; otherwise a strictly future, normalized UTC instant. */
function futureInstant(value: string | null, now: Date): string | null {
  if (value === null) return null;
  const time = Date.parse(value);
  if (Number.isNaN(time) || time <= now.getTime())
    throw new InvalidRequestError('Expiry must be in the future.');
  return new Date(time).toISOString();
}
