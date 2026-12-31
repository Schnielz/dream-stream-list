import cookie from '@fastify/cookie';
import { OnlineAccessError, OnlineConflict } from './storage/online.js';
import Fastify, {
  type FastifyError,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';
import {
  IMAGE_LIMITS,
  SCOPED_ENTRIES_INCLUDE_CREATORS,
  apiErrorSchema,
  createHealthResponse,
  healthResponseSchema,
  scopedEntriesQuerySchema,
  routeContracts,
  type OnlineMutationRequest,
  type ScopedOnlineMutationRequest,
  scopedPreconditionFitsCommand,
  type StreamCreateRequest,
  streamDeleteBodySchema,
  streamRenameBodySchema,
  type LoginRequest,
  type RegisterRequest,
  type SearchArchiveMode,
} from '@dream-stream/contracts';
import {
  RegistrationConflictError,
  createRegistrationService,
  normalizeUsername,
  type RegistrationService,
} from './auth/registration.js';
import {
  LoginAttemptLimiter,
  RateLimitedError,
  type LoginAttemptClock,
} from './auth/rate-limit.js';
import {
  InvalidCredentialsError,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MILLISECONDS,
  SESSION_TTL_SECONDS,
  createLoginService,
  createLogoutService,
  hashSessionToken,
  type LoginService,
  type LogoutService,
  type SessionClock,
} from './auth/session.js';
import {
  CSRF_COOKIE_NAME,
  DEFAULT_APPLICATION_ORIGIN,
  ForbiddenRequestError,
  assertCsrfToken,
  assertPermittedRequestOrigin,
  createCsrfToken,
  normalizeApplicationOrigin,
} from './auth/security.js';
import type { Storage } from './storage/index.js';
import { describeSafeError } from './safe-error.js';
import { AgentTokenLimitReachedError } from './storage/agent-tokens.js';
import {
  AgentRateLimitedError,
  AgentRequestLimiter,
  AgentUnauthenticatedError,
  InvalidRequestError,
  isAgentPath,
} from './auth/agent-token.js';
import {
  registerAgentApiRoutes,
  registerAgentReminderRoutes,
  registerAgentTokenRoutes,
} from './agent-routes.js';
import { MissingScopeError } from './storage/agent-writes.js';
import {
  InvitationInvalidError,
  InvitationLimitError,
  MemberLimitError,
  OwnerCannotLeaveError,
} from './storage/sharing.js';
import { registerSharingRoutes } from './sharing-routes.js';
import { registerFolderRoutes } from './folder-routes.js';
import { FolderNotFoundError } from './storage/folders.js';
import { registerArchivedStreamRoutes } from './archived-stream-routes.js';
import { registerDeletedEntryRoutes } from './deleted-entry-routes.js';
import { ArchivedStreamNotFoundError } from './storage/archived-streams.js';
import { registerPinnedStreamRoutes } from './pinned-stream-routes.js';
import { registerHiddenOpenCountRoutes } from './hidden-open-count-routes.js';
import { HiddenOpenCountNotFoundError } from './storage/hidden-open-counts.js';
import { registerStreamPreviewRoutes } from './stream-preview-routes.js';
import {
  ArchivedStreamNotPinnableError,
  PinLimitError,
  PinnedStreamNotFoundError,
} from './storage/pinned-streams.js';
import {
  registerStreamIconRoutes,
  StreamIconInvalidError,
} from './stream-icon-routes.js';
import { StreamIconNotFoundError } from './storage/stream-icons.js';
import { registerPreferenceRoutes } from './preference-routes.js';
import {
  PushEndpointNotAllowedError,
  registerReminderRoutes,
} from './reminder-routes.js';
import {
  NotFoundError,
  PushSubscriptionConflictError,
  ReminderLimitError,
} from './storage/reminders.js';
import type { PushSender } from './push/push-sender.js';
import {
  PreviewUnavailable,
  type LinkPreviewBackend,
} from './link-preview/backend.js';
import { ImageIdReservations, UploadSlots } from './images/admission.js';
import { ImageRouteError } from './images/errors.js';
import type { MediaBackend } from './images/media-backend.js';
import { registerImageRoutes } from './image-routes.js';
import { registerTransferRoutes } from './transfer-routes.js';

/** ADR-31 Phase 1: images at entries over the internal `media` service. */
export interface ImageOptions {
  /** Without it, uploads and image bytes answer 503 (index/mutations work). */
  readonly media?: MediaBackend;
  /** Shared with the cleaner's orphan sweep (one API process). */
  readonly reservations?: ImageIdReservations;
  /** Route-local body timers (ADR-31 §2: 60 s total, 10 s idle). */
  readonly uploadTimeouts?: {
    readonly totalMilliseconds: number;
    readonly idleMilliseconds: number;
  };
}

export interface BuildAppOptions {
  readonly storage: Storage;
  readonly registrationService?: RegistrationService;
  readonly loginService?: LoginService;
  readonly logoutService?: LogoutService;
  readonly sessionClock?: SessionClock;
  readonly applicationOrigin?: string;
  readonly loginAttemptLimit?: number;
  readonly loginAttemptWindowMilliseconds?: number;
  readonly loginAttemptClock?: LoginAttemptClock;
  readonly trustedProxyAddresses?: readonly string[];
  /** ADR-25 preview container; without it previews answer 503. */
  readonly linkPreview?: LinkPreviewBackend;
  /** ADR-33 push delivery; without it `GET /v1/push/config` is unavailable. */
  readonly push?: PushSender;
  readonly images?: ImageOptions;
  /** #410: one JSON line per unexpected error; never request data. */
  readonly logError?: (line: string) => void;
}

/** Previews per account and minute; a stream full of links stays well below. */
const PREVIEW_LIMIT = 120;

const registerRoute = getRoute('auth.register');
const loginRoute = getRoute('auth.login');
const logoutRoute = getRoute('auth.logout');

function getRoute<Id extends (typeof routeContracts)[number]['id']>(
  id: Id,
): Extract<(typeof routeContracts)[number], { id: Id }> {
  const route = routeContracts.find((candidate) => candidate.id === id);
  if (route === undefined) {
    throw new Error(`Route contract is missing: ${id}`);
  }
  return route as Extract<(typeof routeContracts)[number], { id: Id }>;
}

export function buildApp(options: BuildAppOptions) {
  const app = Fastify({
    logger: false,
    bodyLimit: 16 * 1_024,
    trustProxy: (address, hop) =>
      hop === 0 && (options.trustedProxyAddresses ?? []).includes(address),
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
  });
  const registrationService =
    options.registrationService ?? createRegistrationService(options.storage);
  const loginService =
    options.loginService ?? createLoginService(options.storage);
  const logoutService =
    options.logoutService ?? createLogoutService(options.storage);
  const sessionClock = options.sessionClock ?? { now: () => new Date() };
  const applicationOrigin = normalizeApplicationOrigin(
    options.applicationOrigin ?? DEFAULT_APPLICATION_ORIGIN,
  );
  const authenticationAttemptLimiterOptions = {
    maxAttempts: options.loginAttemptLimit ?? 5,
    windowMilliseconds:
      options.loginAttemptWindowMilliseconds ?? 15 * 60 * 1_000,
    ...(options.loginAttemptClock === undefined
      ? {}
      : { clock: options.loginAttemptClock }),
  };
  const registrationAttemptLimiter = new LoginAttemptLimiter(
    authenticationAttemptLimiterOptions,
  );
  const loginAttemptLimiter = new LoginAttemptLimiter(
    authenticationAttemptLimiterOptions,
  );

  // #410: the route pattern, never the URL (it carries IDs and queries).
  const logServerError = (error: unknown, request: FastifyRequest) => {
    try {
      options.logError?.(
        JSON.stringify({
          error: {
            time: sessionClock.now().toISOString(),
            method: request.method,
            route: request.routeOptions.url ?? '(unmatched)',
            ...describeSafeError(error),
          },
        }),
      );
    } catch {
      // A broken log sink must not change the answer to the client.
    }
  };

  void app.register(cookie);

  // AUTH-04 (#411): call only after the session proved valid for this request.
  // Returns the new expiry if it moved; then both cookies move with it.
  const extendSession = (
    token: string,
    request: FastifyRequest,
    reply: FastifyReply,
  ): string | undefined => {
    const now = sessionClock.now();
    let session;
    try {
      session = options.storage.authenticateAndExtendSession({
        sessionTokenHash: hashSessionToken(token),
        now: now.toISOString(),
        expiresAt: new Date(
          now.getTime() + SESSION_TTL_MILLISECONDS,
        ).toISOString(),
      });
    } catch (error: unknown) {
      // The read already succeeded; the next request tries again.
      logServerError(error, request);
      return undefined;
    }
    if (!session?.extended) return undefined;
    reply.setCookie(
      SESSION_COOKIE_NAME,
      token,
      cookieOptions(session.expiresAt),
    );
    // Same value, so that open tabs can keep writing.
    const csrfToken = request.cookies[CSRF_COOKIE_NAME];
    if (csrfToken)
      reply.setCookie(
        CSRF_COOKIE_NAME,
        csrfToken,
        csrfCookieOptions(session.expiresAt),
      );
    return session.expiresAt;
  };

  // ADR-28 §2: bearer tokens only below /v1/agent/, cookies and Origin never
  // there, and no Authorization header anywhere else. The matched route
  // pattern decides; unmatched requests fall back to the raw path.
  const agentRequest = (request: FastifyRequest) =>
    isAgentPath(request.routeOptions.url ?? request.url);
  app.addHook('onRequest', async (request, reply) => {
    if (agentRequest(request)) {
      if (
        carriesAppCookie(request.headers.cookie) ||
        request.headers.origin !== undefined
      )
        return reply.code(400).send({
          error: {
            code: 'INVALID_REQUEST',
            message: 'Agent routes accept neither cookies nor Origin.',
          },
        });
    } else if (request.headers.authorization !== undefined) {
      return reply.code(400).send({
        error: {
          code: 'INVALID_REQUEST',
          message: 'Authorization is only accepted on agent routes.',
        },
      });
    }
  });

  app.addHook('preHandler', (request, _reply, done) => {
    try {
      // Agent routes replace the Origin check by the bearer requirement.
      if (
        request.method !== 'GET' &&
        request.method !== 'HEAD' &&
        !agentRequest(request)
      ) {
        assertPermittedRequestOrigin(request, applicationOrigin);
      }
      done();
    } catch (error: unknown) {
      done(error instanceof Error ? error : new Error('Request failed.'));
    }
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ImageRouteError) {
      if (error.retryAfterSeconds !== undefined)
        reply.header('Retry-After', String(error.retryAfterSeconds));
      return reply
        .code(error.status)
        .header('Cache-Control', 'no-store')
        .send({ error: { code: error.code, message: error.message } });
    }
    if (error instanceof AgentUnauthenticatedError)
      return reply
        .code(401)
        .header('WWW-Authenticate', 'Bearer')
        .send({ error: { code: 'UNAUTHENTICATED', message: error.message } });
    if (error instanceof AgentRateLimitedError)
      return reply
        .code(429)
        .header('Retry-After', String(error.retryAfterSeconds))
        .send({ error: { code: 'RATE_LIMITED', message: error.message } });
    if (error instanceof InvalidRequestError)
      return reply
        .code(400)
        .send({ error: { code: 'INVALID_REQUEST', message: error.message } });
    if (error instanceof AgentTokenLimitReachedError)
      return reply
        .code(409)
        .send({ error: { code: 'CONFLICT', message: error.message } });
    if (error instanceof OnlineConflict)
      return reply.code(409).send({
        error: {
          code: 'CONFLICT',
          message: 'State changed or operation unavailable. Reload required.',
        },
      });
    // ADR-44 (#391): a full level and an archived stream refuse a pin.
    if (error instanceof PinLimitError)
      return reply.code(409).send({
        error: { code: 'PIN_LIMIT', message: error.message },
      });
    if (error instanceof ArchivedStreamNotPinnableError)
      return reply.code(409).send({
        error: { code: 'CONFLICT', message: error.message },
      });
    if (error instanceof InvitationInvalidError)
      return reply.code(404).send({
        error: { code: 'INVITATION_INVALID', message: error.message },
      });
    if (error instanceof InvitationLimitError)
      return reply.code(409).send({
        error: { code: 'INVITATION_LIMIT', message: error.message },
      });
    if (error instanceof MemberLimitError)
      return reply.code(409).send({
        error: { code: 'MEMBER_LIMIT', message: error.message },
      });
    if (error instanceof OwnerCannotLeaveError)
      return reply.code(409).send({
        error: { code: 'CONFLICT', message: error.message },
      });
    // #262 (ADR-33): reminder and push routes (`reminderApiErrorSchema`).
    if (error instanceof NotFoundError)
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: 'Entry not found.' },
      });
    // ADR-36 (#283 part 2): unknown/foreign stream or folder ID.
    // ADR-40 (#284), ADR-44 (#391) and ADR-46 (#432) answer the same way for
    // the stream archive, the pins and the hidden open counts.
    if (
      error instanceof FolderNotFoundError ||
      error instanceof ArchivedStreamNotFoundError ||
      error instanceof PinnedStreamNotFoundError ||
      error instanceof HiddenOpenCountNotFoundError
    )
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: 'Not found.' },
      });
    // ADR-38 (#282 PR 1): non-member/unknown/soft-deleted stream.
    if (error instanceof StreamIconNotFoundError)
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: 'Not found.' },
      });
    if (error instanceof StreamIconInvalidError)
      return reply.code(400).send({
        error: { code: 'STREAM_ICON_INVALID', message: error.message },
      });
    if (error instanceof ReminderLimitError)
      return reply.code(409).send({
        error: { code: 'REMINDER_LIMIT', message: error.message },
      });
    if (error instanceof PushSubscriptionConflictError)
      return reply.code(409).send({
        error: { code: 'PUSH_SUBSCRIPTION_CONFLICT', message: error.message },
      });
    if (error instanceof PushEndpointNotAllowedError)
      return reply.code(400).send({
        error: { code: 'PUSH_ENDPOINT_NOT_ALLOWED', message: error.message },
      });
    if (error instanceof OnlineAccessError)
      return reply.code(error.status).send({
        error: {
          code: error.status === 401 ? 'UNAUTHENTICATED' : 'FORBIDDEN',
          message: 'Access denied.',
        },
      });
    if (error instanceof MissingScopeError)
      return reply.code(403).send({
        error: { code: 'FORBIDDEN', message: error.message },
      });
    if (error instanceof ForbiddenRequestError) {
      return reply.code(403).send({
        error: { code: 'FORBIDDEN', message: error.message },
      });
    }
    if (error instanceof RateLimitedError) {
      if (error.retryAfterSeconds !== undefined)
        reply.header('Retry-After', String(error.retryAfterSeconds));
      return reply.code(429).send({
        error: { code: 'RATE_LIMITED', message: error.message },
      });
    }
    if (error instanceof RegistrationConflictError) {
      return reply.code(409).send({
        error: { code: 'CONFLICT', message: error.message },
      });
    }
    if (error instanceof InvalidCredentialsError) {
      return reply.code(401).send({
        error: { code: 'UNAUTHENTICATED', message: error.message },
      });
    }
    if (isRequestBodyTooLargeError(error)) {
      return reply.code(413).send({
        error: {
          code: 'INVALID_REQUEST',
          message: 'Request body is too large.',
        },
      });
    }
    if (isInvalidRequestError(error)) {
      return reply.code(400).send({
        error: { code: 'INVALID_REQUEST', message: 'Invalid request.' },
      });
    }
    logServerError(error, request);
    return reply.code(500).send({
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' },
    });
  });

  // #410: only the database decides; media, push and preview are optional.
  let readable = true;
  app.get(
    '/health',
    {
      schema: {
        response: { 200: healthResponseSchema, 503: apiErrorSchema },
      },
    },
    (request, reply) => {
      try {
        options.storage.checkReadable();
      } catch (error: unknown) {
        // Probes repeat every few seconds: log the change, not every probe.
        if (readable) logServerError(error, request);
        readable = false;
        return reply
          .code(503)
          .header('Cache-Control', 'no-store')
          .send({
            error: { code: 'INTERNAL_ERROR', message: 'Service unavailable.' },
          });
      }
      readable = true;
      return createHealthResponse();
    },
  );

  app.post<{ Body: RegisterRequest }>(
    registerRoute.path,
    {
      schema: {
        body: registerRoute.requestSchema,
        response: { 201: registerRoute.responseSchema },
      },
    },
    async (request, reply) => {
      registrationAttemptLimiter.consume(request.ip);
      const response = await registrationService.register(request.body);
      return reply.code(201).send(response);
    },
  );

  app.post<{ Body: LoginRequest }>(
    loginRoute.path,
    {
      schema: {
        body: loginRoute.requestSchema,
        response: { 200: loginRoute.responseSchema },
      },
    },
    async (request, reply) => {
      loginAttemptLimiter.consume(
        `${request.ip}:${normalizeUsername(request.body.username)}`,
      );
      const result = await loginService.login(request.body);
      reply.setCookie(
        SESSION_COOKIE_NAME,
        result.sessionToken,
        cookieOptions(result.response.sessionExpiresAt),
      );
      reply.setCookie(
        CSRF_COOKIE_NAME,
        createCsrfToken(),
        csrfCookieOptions(result.response.sessionExpiresAt),
      );
      return reply.code(200).send(result.response);
    },
  );

  app.post(
    logoutRoute.path,
    {
      schema: {
        body: logoutRoute.requestSchema,
        response: { 200: logoutRoute.responseSchema },
      },
    },
    (request, reply) => {
      assertCsrfToken(
        request.cookies[CSRF_COOKIE_NAME],
        request.headers['x-dream-stream-csrf'],
      );
      logoutService.logout(
        request.cookies[SESSION_COOKIE_NAME],
        sessionClock.now(),
      );
      reply.clearCookie(SESSION_COOKIE_NAME, cookieOptions());
      reply.clearCookie(CSRF_COOKIE_NAME, csrfCookieOptions());
      return reply.code(200).send({ loggedOut: true });
    },
  );

  const sessionRoute = getRoute('auth.session');
  app.get(
    sessionRoute.path,
    {
      schema: {
        response: { 200: sessionRoute.responseSchema, 401: apiErrorSchema },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const token = request.cookies[SESSION_COOKIE_NAME];
      const identity = token
        ? options.storage.readSessionIdentity(
            hashSessionToken(token),
            sessionClock.now().toISOString(),
          )
        : undefined;
      if (!token || !identity)
        return reply.code(401).send({
          error: {
            code: 'UNAUTHENTICATED',
            message: 'Authentication is required.',
          },
        });
      const sessionExpiresAt = extendSession(token, request, reply);
      return reply.send(
        sessionExpiresAt ? { ...identity, sessionExpiresAt } : identity,
      );
    },
  );

  const streamsRoute = getRoute('streams.list');
  app.get(
    streamsRoute.path,
    {
      schema: {
        response: { 200: streamsRoute.responseSchema, 401: apiErrorSchema },
      },
    },
    (request, reply) => {
      const token = request.cookies[SESSION_COOKIE_NAME];
      const streams =
        token === undefined
          ? undefined
          : options.storage.listStreamsForSession(
              hashSessionToken(token),
              sessionClock.now().toISOString(),
            );
      reply.header('Cache-Control', 'no-store');
      if (token === undefined || streams === undefined)
        return reply.code(401).send({
          error: {
            code: 'UNAUTHENTICATED',
            message: 'Authentication is required.',
          },
        });
      extendSession(token, request, reply);
      return reply.send({ streams });
    },
  );

  const entriesRoute = getRoute('streams.entries');
  const createStreamRoute = getRoute('streams.create');
  app.post<{ Body: StreamCreateRequest }>(
    createStreamRoute.path,
    {
      schema: {
        body: createStreamRoute.requestSchema,
        response: {
          201: createStreamRoute.responseSchema,
          400: apiErrorSchema,
          401: apiErrorSchema,
          403: apiErrorSchema,
        },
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
      const stream = options.storage.createStreamForSession(
        hashSessionToken(token),
        sessionClock.now().toISOString(),
        request.body.name,
      );
      return reply.code(201).send({ stream });
    },
  );
  const renameStreamRoute = getRoute('streams.rename');
  app.patch<{ Params: { streamId: string }; Body: { name: string } }>(
    renameStreamRoute.path,
    {
      schema: {
        params: entriesRoute.requestSchema,
        body: streamRenameBodySchema,
        response: { 200: renameStreamRoute.responseSchema },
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
      const stream = options.storage.renameStreamForSession(
        hashSessionToken(token),
        sessionClock.now().toISOString(),
        request.params.streamId,
        request.body.name,
      );
      return reply.send({ stream });
    },
  );
  const deleteStreamRoute = getRoute('streams.delete');
  app.delete<{ Params: { streamId: string }; Body: { precondition: string } }>(
    deleteStreamRoute.path,
    {
      schema: {
        params: entriesRoute.requestSchema,
        body: streamDeleteBodySchema,
        response: { 200: deleteStreamRoute.responseSchema },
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
      return reply.send(
        options.storage.deleteStreamForSession(
          hashSessionToken(token),
          sessionClock.now().toISOString(),
          request.params.streamId,
          request.body.precondition,
        ),
      );
    },
  );
  app.get<{ Params: { streamId: string } }>(
    entriesRoute.path,
    {
      schema: {
        params: entriesRoute.requestSchema,
        response: {
          200: entriesRoute.responseSchema,
          401: apiErrorSchema,
          403: apiErrorSchema,
        },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const token = request.cookies[SESSION_COOKIE_NAME];
      const result =
        token === undefined
          ? { kind: 'unauthenticated' as const }
          : options.storage.readStreamEntriesForSession(
              hashSessionToken(token),
              sessionClock.now().toISOString(),
              request.params.streamId,
            );
      if (result.kind === 'unauthenticated')
        return reply.code(401).send({
          error: {
            code: 'UNAUTHENTICATED',
            message: 'Authentication is required.',
          },
        });
      if (result.kind === 'forbidden')
        return reply.code(403).send({
          error: {
            code: 'FORBIDDEN',
            message: 'Stream access is not permitted.',
          },
        });
      return reply.send(result.value);
    },
  );

  // ADR-27: read-only like the entries route, so no CSRF token and no rate
  // limit (no other read has one; the client debounces its input).
  const searchRoute = getRoute('search.entries');
  app.get<{ Querystring: { q: string; archive?: SearchArchiveMode } }>(
    searchRoute.path,
    {
      schema: {
        querystring: searchRoute.requestSchema,
        response: {
          200: searchRoute.responseSchema,
          400: apiErrorSchema,
          401: apiErrorSchema,
        },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const token = request.cookies[SESSION_COOKIE_NAME];
      const result =
        token === undefined
          ? { kind: 'unauthenticated' as const }
          : options.storage.searchEntriesForSession(
              hashSessionToken(token),
              sessionClock.now().toISOString(),
              request.query.q,
              request.query.archive,
            );
      if (result.kind === 'unauthenticated')
        return reply.code(401).send({
          error: {
            code: 'UNAUTHENTICATED',
            message: 'Authentication is required.',
          },
        });
      return reply.send(result.value);
    },
  );

  const mutationRoute = getRoute('streams.mutate');
  app.post<{ Params: { streamId: string }; Body: OnlineMutationRequest }>(
    mutationRoute.path,
    {
      schema: {
        params: entriesRoute.requestSchema,
        body: mutationRoute.requestSchema,
        response: { 200: mutationRoute.responseSchema },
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
      return options.storage.mutateOnline(
        hashSessionToken(token),
        sessionClock.now().toISOString(),
        request.params.streamId,
        request.body,
      );
    },
  );

  // ADR-30 §4 Phase 2: opt-in routes with a narrower conflict scope; the
  // classic routes above stay unchanged for old PWAs and the MCP server.
  const scopedEntriesRoute = getRoute('streams.scopedEntries');
  // #232: `?include=creators` adds who created each entry. Only then is the
  // attributed schema used; without it the answer stays byte-identical
  // (cached PWAs check it strictly). Any other query is a 400.
  const attributedEntriesRoute = getRoute('streams.attributedEntries');
  app.get<{
    Params: { streamId: string };
    Querystring: { include?: 'creators' };
  }>(
    scopedEntriesRoute.path,
    {
      schema: {
        params: scopedEntriesRoute.requestSchema,
        querystring: scopedEntriesQuerySchema,
        response: {
          200: scopedEntriesRoute.responseSchema,
          401: apiErrorSchema,
          403: apiErrorSchema,
        },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const token = request.cookies[SESSION_COOKIE_NAME];
      const attributed =
        request.query.include === SCOPED_ENTRIES_INCLUDE_CREATORS;
      const result =
        token === undefined
          ? { kind: 'unauthenticated' as const }
          : attributed
            ? options.storage.readAttributedStreamEntriesForSession(
                hashSessionToken(token),
                sessionClock.now().toISOString(),
                request.params.streamId,
              )
            : options.storage.readScopedStreamEntriesForSession(
                hashSessionToken(token),
                sessionClock.now().toISOString(),
                request.params.streamId,
              );
      if (result.kind === 'unauthenticated')
        return reply.code(401).send({
          error: {
            code: 'UNAUTHENTICATED',
            message: 'Authentication is required.',
          },
        });
      if (result.kind === 'forbidden')
        return reply.code(403).send({
          error: {
            code: 'FORBIDDEN',
            message: 'Stream access is not permitted.',
          },
        });
      if (attributed)
        reply
          .type('application/json; charset=utf-8')
          .serializer(
            reply.compileSerializationSchema(
              attributedEntriesRoute.responseSchema,
            ),
          );
      return reply.send(result.value);
    },
  );

  const scopedMutationRoute = getRoute('streams.scopedMutate');
  app.post<{
    Params: { streamId: string };
    Body: ScopedOnlineMutationRequest;
  }>(
    scopedMutationRoute.path,
    {
      schema: {
        params: entriesRoute.requestSchema,
        body: scopedMutationRoute.requestSchema,
        response: { 200: scopedMutationRoute.responseSchema },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      // Like a schema error: the entry tokens must name exactly the
      // affected IDs (JSON Schema cannot express it).
      if (!scopedPreconditionFitsCommand(request.body))
        throw new InvalidRequestError('Precondition does not fit the command.');
      assertCsrfToken(
        request.cookies[CSRF_COOKIE_NAME],
        request.headers['x-dream-stream-csrf'],
      );
      const token = request.cookies[SESSION_COOKIE_NAME];
      if (!token) throw new OnlineAccessError(401);
      return options.storage.mutateScopedOnline(
        hashSessionToken(token),
        sessionClock.now().toISOString(),
        request.params.streamId,
        request.body,
      );
    },
  );

  const resolveRoute = getRoute('streams.resolve');
  app.post<{ Params: { streamId: string }; Body: { operationId: string } }>(
    resolveRoute.path,
    {
      schema: {
        params: entriesRoute.requestSchema,
        body: resolveRoute.requestSchema,
        response: { 200: resolveRoute.responseSchema },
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
      return options.storage.resolveOnline(
        hashSessionToken(token),
        sessionClock.now().toISOString(),
        request.params.streamId,
        request.body.operationId,
      );
    },
  );

  const previewRoute = getRoute('links.preview');
  const previewUse = new Map<string, { window: number; count: number }>();
  const previewAccount = (token: string | undefined): string => {
    const identity = token
      ? options.storage.readSessionIdentity(
          hashSessionToken(token),
          sessionClock.now().toISOString(),
        )
      : undefined;
    if (!identity) throw new OnlineAccessError(401);
    return identity.accountId;
  };
  const unavailable = {
    error: { code: 'UNAVAILABLE', message: 'Link preview is unavailable.' },
  };
  app.post<{ Body: { url: string } }>(
    previewRoute.path,
    {
      schema: {
        body: previewRoute.requestSchema,
        response: { 200: previewRoute.responseSchema },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      assertCsrfToken(
        request.cookies[CSRF_COOKIE_NAME],
        request.headers['x-dream-stream-csrf'],
      );
      const accountId = previewAccount(request.cookies[SESSION_COOKIE_NAME]);
      const minute = Math.floor(sessionClock.now().getTime() / 60_000);
      const use = previewUse.get(accountId);
      const count = use?.window === minute ? use.count + 1 : 1;
      previewUse.set(accountId, { window: minute, count });
      if (count > PREVIEW_LIMIT) throw new RateLimitedError();
      if (!options.linkPreview) return reply.code(503).send(unavailable);
      try {
        const preview = await options.linkPreview.preview(request.body.url);
        if (!preview)
          return reply.code(422).send({
            error: { code: 'INVALID_REQUEST', message: 'Not previewable.' },
          });
        return reply.send(preview);
      } catch (error) {
        if (error instanceof PreviewUnavailable)
          return reply.code(503).send(unavailable);
        throw error;
      }
    },
  );

  app.get<{ Params: { imageId: string } }>(
    '/v1/link-preview/images/:imageId',
    {
      schema: {
        params: {
          type: 'object',
          properties: {
            imageId: { type: 'string', pattern: '^[0-9a-f]{32}$' },
          },
          required: ['imageId'],
          additionalProperties: false,
        },
      },
    },
    async (request, reply) => {
      previewAccount(request.cookies[SESSION_COOKIE_NAME]);
      if (!options.linkPreview) return reply.code(503).send(unavailable);
      let image;
      try {
        image = await options.linkPreview.image(request.params.imageId);
      } catch (error) {
        if (error instanceof PreviewUnavailable)
          return reply.code(503).send(unavailable);
        throw error;
      }
      if (
        !image ||
        !/^image\/(png|jpeg|gif|webp|avif|x-icon)$/u.test(image.contentType)
      )
        return reply.code(404).send({
          error: { code: 'NOT_FOUND', message: 'Image not found.' },
        });
      // Foreign bytes: never sniffed, never scripted, cached only privately.
      return reply
        .header('Content-Type', image.contentType)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', "default-src 'none'; sandbox")
        .header('Cache-Control', 'private, max-age=604800, immutable')
        .send(image.body);
    },
  );

  const agentRouteDependencies = {
    storage: options.storage,
    clock: sessionClock,
    loginAttemptLimiter,
    agentLimiter: new AgentRequestLimiter({ clock: sessionClock }),
    media: options.images?.media,
  };
  registerAgentTokenRoutes(app, agentRouteDependencies);
  registerAgentApiRoutes(app, agentRouteDependencies);
  registerAgentReminderRoutes(app, agentRouteDependencies);
  registerSharingRoutes(app, {
    storage: options.storage,
    clock: sessionClock,
  });
  registerFolderRoutes(app, {
    storage: options.storage,
    clock: sessionClock,
  });
  registerArchivedStreamRoutes(app, {
    storage: options.storage,
    clock: sessionClock,
  });
  registerPinnedStreamRoutes(app, {
    storage: options.storage,
    clock: sessionClock,
  });
  registerHiddenOpenCountRoutes(app, {
    storage: options.storage,
    clock: sessionClock,
  });
  registerStreamPreviewRoutes(app, {
    storage: options.storage,
    clock: sessionClock,
  });
  registerDeletedEntryRoutes(app, {
    storage: options.storage,
    clock: sessionClock,
  });
  registerStreamIconRoutes(app, {
    storage: options.storage,
    clock: sessionClock,
  });
  registerPreferenceRoutes(app, {
    storage: options.storage,
    clock: sessionClock,
  });
  registerReminderRoutes(app, {
    storage: options.storage,
    clock: sessionClock,
    push: options.push,
  });
  const imageReservations =
    options.images?.reservations ?? new ImageIdReservations();
  registerImageRoutes(app, {
    storage: options.storage,
    clock: sessionClock,
    media: options.images?.media,
    reservations: imageReservations,
    slots: new UploadSlots(2, 1),
    uploadLimiter: new LoginAttemptLimiter({
      maxAttempts: IMAGE_LIMITS.uploadsPerHour,
      windowMilliseconds: 60 * 60 * 1_000,
      clock: sessionClock,
    }),
    timeouts: options.images?.uploadTimeouts ?? {
      totalMilliseconds: 60_000,
      idleMilliseconds: 10_000,
    },
  });

  registerTransferRoutes(app, {
    storage: options.storage,
    clock: sessionClock,
    media: options.images?.media,
    reservations: imageReservations,
  });

  app.addHook('onClose', () => options.storage.close());

  return app;
}

function cookieOptions(expiresAt?: string) {
  return {
    httpOnly: true,
    path: '/',
    sameSite: 'strict' as const,
    secure: true,
    ...(expiresAt === undefined
      ? {}
      : {
          expires: new Date(expiresAt),
          maxAge: SESSION_TTL_SECONDS,
        }),
  };
}

function csrfCookieOptions(expiresAt?: string) {
  return {
    httpOnly: false,
    path: '/',
    sameSite: 'strict' as const,
    secure: true,
    ...(expiresAt === undefined
      ? {}
      : {
          expires: new Date(expiresAt),
          maxAge: SESSION_TTL_SECONDS,
        }),
  };
}

/**
 * Session or CSRF cookie of the app (ADR-28 §2: never on agent routes). Names
 * are trimmed like the cookie parser does, so ` name =value` counts too.
 */
function carriesAppCookie(header: string | undefined): boolean {
  if (!header) return false;
  return header
    .split(';')
    .map((part) => part.split('=')[0]!.trim())
    .some((name) => name === SESSION_COOKIE_NAME || name === CSRF_COOKIE_NAME);
}

function isRequestBodyTooLargeError(error: unknown): error is FastifyError {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as FastifyError).code === 'FST_ERR_CTP_BODY_TOO_LARGE'
  );
}

function isInvalidRequestError(error: unknown): error is FastifyError {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const fastifyError = error as FastifyError;
  return (
    fastifyError.code === 'FST_ERR_CTP_INVALID_JSON_BODY' ||
    fastifyError.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE' ||
    fastifyError.code === 'FST_ERR_VALIDATION' ||
    fastifyError.validation !== undefined
  );
}
