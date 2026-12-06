import '@fastify/cookie';
import type { FastifyInstance } from 'fastify';
import {
  folderApiErrorSchema,
  folderAssignmentPutRequestSchema,
  folderDeleteRequestSchema,
  folderPutRequestSchema,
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

export interface FolderRouteDependencies {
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
 * ADR-36 (#283 part 2): personal stream folders. Cookie session, CSRF and
 * Origin (checked by the global hook for every non-GET outside
 * `/v1/agent/`) like every other app route; agent bearer tokens never see
 * folders. A revision conflict or the 50-folder limit both answer `409`
 * with the unchanged current `FolderState`, never the error envelope
 * (ADR-36 §2); only an unknown/foreign stream or folder answers `404`.
 */
export function registerFolderRoutes(
  app: FastifyInstance,
  deps: FolderRouteDependencies,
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

  const list = route('folders.list');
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
      const state = token
        ? deps.storage.readFolderStateForSession(
            hashSessionToken(token),
            now(),
          )
        : undefined;
      if (!state) throw new OnlineAccessError(401);
      return reply.send(state);
    },
  );

  const put = route('folders.put');
  app.put<{ Params: { folderId: string }; Body: { name: string; revision: string } }>(
    put.path,
    {
      schema: {
        params: {
          type: 'object',
          properties: { folderId: put.requestSchema.properties.folderId },
          required: ['folderId'],
          additionalProperties: false,
        },
        body: folderPutRequestSchema,
        response: {
          200: put.responseSchema,
          409: put.responseSchema,
          401: folderApiErrorSchema,
        },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      csrf(request);
      const result = deps.storage.putFolderForSession(
        sessionHash(request),
        now(),
        request.params.folderId,
        request.body.name,
        request.body.revision,
      );
      return reply.code(result.ok ? 200 : 409).send(result.state);
    },
  );

  const del = route('folders.delete');
  app.delete<{ Params: { folderId: string }; Body: { revision: string } }>(
    del.path,
    {
      schema: {
        params: {
          type: 'object',
          properties: { folderId: del.requestSchema.properties.folderId },
          required: ['folderId'],
          additionalProperties: false,
        },
        body: folderDeleteRequestSchema,
        response: {
          200: del.responseSchema,
          409: del.responseSchema,
          401: folderApiErrorSchema,
        },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      csrf(request);
      const result = deps.storage.deleteFolderForSession(
        sessionHash(request),
        now(),
        request.params.folderId,
        request.body.revision,
      );
      return reply.code(result.ok ? 200 : 409).send(result.state);
    },
  );

  const assign = route('folderAssignments.put');
  app.put<{
    Params: { streamId: string };
    Body: { folderId: string | null; revision: string };
  }>(
    assign.path,
    {
      schema: {
        params: {
          type: 'object',
          properties: { streamId: assign.requestSchema.properties.streamId },
          required: ['streamId'],
          additionalProperties: false,
        },
        body: folderAssignmentPutRequestSchema,
        response: {
          200: assign.responseSchema,
          409: assign.responseSchema,
          401: folderApiErrorSchema,
          404: folderApiErrorSchema,
        },
      },
    },
    (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      csrf(request);
      const result = deps.storage.putFolderAssignmentForSession(
        sessionHash(request),
        now(),
        request.params.streamId,
        request.body.folderId,
        request.body.revision,
      );
      return reply.code(result.ok ? 200 : 409).send(result.state);
    },
  );
}
