import cookie from '@fastify/cookie';
import Fastify, { type FastifyError } from 'fastify';
import {
  createHealthResponse,
  healthResponseSchema,
  routeContracts,
  type LoginRequest,
  type RegisterRequest,
} from '@dream-stream/contracts';
import {
  RegistrationConflictError,
  createRegistrationService,
  type RegistrationService,
} from './auth/registration.js';
import {
  InvalidCredentialsError,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  createLoginService,
  createLogoutService,
  type LoginService,
  type LogoutService,
  type SessionClock,
} from './auth/session.js';
import type { Storage } from './storage/index.js';

export interface BuildAppOptions {
  readonly storage: Storage;
  readonly registrationService?: RegistrationService;
  readonly loginService?: LoginService;
  readonly logoutService?: LogoutService;
  readonly sessionClock?: SessionClock;
}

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
    ajv: { customOptions: { removeAdditional: false } },
  });
  const registrationService =
    options.registrationService ?? createRegistrationService(options.storage);
  const loginService =
    options.loginService ?? createLoginService(options.storage);
  const logoutService =
    options.logoutService ?? createLogoutService(options.storage);
  const sessionClock = options.sessionClock ?? { now: () => new Date() };

  void app.register(cookie);

  app.setErrorHandler((error, _request, reply) => {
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
    if (isInvalidRequestError(error)) {
      return reply.code(400).send({
        error: { code: 'INVALID_REQUEST', message: 'Invalid request.' },
      });
    }
    return reply.code(500).send({
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' },
    });
  });

  app.get(
    '/health',
    { schema: { response: { 200: healthResponseSchema } } },
    createHealthResponse,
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
      const result = await loginService.login(request.body);
      reply.setCookie(
        SESSION_COOKIE_NAME,
        result.sessionToken,
        cookieOptions(result.response.sessionExpiresAt),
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
      logoutService.logout(
        request.cookies[SESSION_COOKIE_NAME],
        sessionClock.now(),
      );
      reply.clearCookie(SESSION_COOKIE_NAME, cookieOptions());
      return reply.code(200).send({ loggedOut: true });
    },
  );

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
