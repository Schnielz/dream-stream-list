import Fastify, { type FastifyError } from 'fastify';
import {
  createHealthResponse,
  healthResponseSchema,
  registerRequestSchema,
  routeContracts,
  type RegisterRequest,
} from '@dream-stream/contracts';
import {
  RegistrationConflictError,
  createRegistrationService,
  type RegistrationService,
} from './auth/registration.js';
import type { Storage } from './storage/index.js';

export interface BuildAppOptions {
  readonly storage: Storage;
  readonly registrationService?: RegistrationService;
}

const registerRoute = getRegisterRoute();

function getRegisterRoute(): (typeof routeContracts)[number] {
  const route = routeContracts.find(
    (candidate) => candidate.id === 'auth.register',
  );
  if (route === undefined) {
    throw new Error('Registration route contract is missing.');
  }
  return route;
}

export function buildApp(options: BuildAppOptions) {
  const app = Fastify({
    logger: false,
    ajv: { customOptions: { removeAdditional: false } },
  });
  const registrationService =
    options.registrationService ?? createRegistrationService(options.storage);

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof RegistrationConflictError) {
      return reply.code(409).send({
        error: { code: 'CONFLICT', message: error.message },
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
        body: registerRequestSchema,
        response: { 201: registerRoute.responseSchema },
      },
    },
    async (request, reply) => {
      const response = await registrationService.register(request.body);
      return reply.code(201).send(response);
    },
  );

  app.addHook('onClose', () => options.storage.close());

  return app;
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
