import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { Ajv } from 'ajv';
import { afterEach, expect } from 'vitest';
import {
  routeContracts,
  type AgentTokenCreateResponse,
  type AgentTokenListResponse,
  type RouteId,
  type StreamEntriesResponse,
} from '@dream-stream/contracts';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { openStorage } from '../src/storage/index.js';

/**
 * Shared fixture of the ADR-28 API tests: real temporary SQLite file, real
 * app via `Fastify.inject`, accounts registered through the API and tokens
 * generated at runtime (never stored in the repository).
 */
export const origin = 'https://dream-stream.invalid';
export const password = 'fixture password';
export const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const ajv = new Ajv({ strict: true });
export const validator = (id: RouteId) =>
  ajv.compile(routeContracts.find((route) => route.id === id)!.responseSchema);
const validCreate = validator('agentTokens.create');
const validList = validator('agentTokens.list');

export const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('base64url');
/** Well-formed but never issued: generated at runtime, never in the repo. */
export const unknownToken = () =>
  `dsl_at_${randomBytes(32).toString('base64url')}`;

export function fixture(options: Partial<BuildAppOptions> = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'dream-stream-agent-'));
  const path = join(directory, 'data.sqlite');
  let now: Date | null = null;
  const storage = openStorage({ databasePath: path });
  const app = buildApp({
    storage,
    sessionClock: { now: () => now ?? new Date() },
    loginAttemptLimit: 20,
    ...options,
  });
  cleanups.push(async () => {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const raw = () => {
    const db = new Database(path);
    cleanups.push(() => {
      if (db.open) db.close();
    });
    return db;
  };
  const account = async (username: string) => {
    const credentials = { username, password };
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/auth/register',
          headers: { origin },
          payload: credentials,
        })
      ).statusCode,
    ).toBe(201);
    const login = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: { origin },
      payload: credentials,
    });
    expect(login.statusCode).toBe(200);
    const cookie = login.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    const csrf = login.cookies.find(
      (c) => c.name === 'dream_stream_csrf',
    )!.value;
    const headers = { origin, cookie, 'x-dream-stream-csrf': csrf };
    const { defaultStreamId: defaultId, accountId } = login.json<{
      defaultStreamId: string;
      accountId: string;
    }>();
    const read = async (streamId: string) =>
      (
        await app.inject({
          method: 'GET',
          url: `/v1/streams/${streamId}/entries`,
          headers: { cookie },
        })
      ).json<StreamEntriesResponse>();
    const createItem = async (streamId: string, text: string) => {
      const response = await app.inject({
        method: 'POST',
        url: `/v1/streams/${streamId}/mutations`,
        headers,
        payload: {
          operationId: randomUUID(),
          precondition: (await read(streamId)).precondition,
          command: {
            kind: 'create',
            type: 'item',
            content: { text, checked: false },
          },
        },
      });
      expect(response.statusCode).toBe(200);
    };
    const createStream = async (name: string) => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/streams',
        headers,
        payload: { name },
      });
      expect(response.statusCode).toBe(201);
      return response.json<{ stream: { streamId: string } }>().stream.streamId;
    };
    const deleteStream = async (streamId: string) => {
      const response = await app.inject({
        method: 'DELETE',
        url: `/v1/streams/${streamId}`,
        headers,
        payload: { precondition: (await read(streamId)).precondition },
      });
      expect(response.statusCode).toBe(200);
    };
    const createTokenRaw = (body: Record<string, unknown> = {}, extra = {}) =>
      app.inject({
        method: 'POST',
        url: '/v1/account/agent-tokens',
        headers: { ...headers, ...extra },
        payload: {
          name: 'Hermann',
          scopes: ['read'],
          streamIds: null,
          expiresAt: null,
          password,
          ...body,
        },
      });
    const createToken = async (body: Record<string, unknown> = {}) => {
      const response = await createTokenRaw(body);
      expect(response.statusCode).toBe(201);
      const created = response.json<AgentTokenCreateResponse>();
      expect(validCreate(created)).toBe(true);
      return created;
    };
    const listTokens = async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/v1/account/agent-tokens',
        headers: { cookie },
      });
      expect(response.statusCode).toBe(200);
      const body = response.json<AgentTokenListResponse>();
      expect(validList(body)).toBe(true);
      return { response, body };
    };
    const revoke = (tokenId: string) =>
      app.inject({
        method: 'DELETE',
        url: `/v1/account/agent-tokens/${tokenId}`,
        headers,
        payload: {},
      });
    const revokeAll = () =>
      app.inject({
        method: 'POST',
        url: '/v1/account/agent-tokens/revoke-all',
        headers,
        payload: {},
      });
    const logout = () =>
      app.inject({
        method: 'POST',
        url: '/v1/auth/logout',
        headers,
        payload: {},
      });
    return {
      accountId,
      cookie,
      headers,
      defaultId,
      read,
      createItem,
      createStream,
      deleteStream,
      createTokenRaw,
      createToken,
      listTokens,
      revoke,
      revokeAll,
      logout,
    };
  };
  const agent = (token: string, url: string, headers = {}) =>
    app.inject({
      method: 'GET',
      url,
      headers: { authorization: `Bearer ${token}`, ...headers },
    });
  const agentPost = (token: string, url: string, payload: unknown) =>
    app.inject({
      method: 'POST',
      url,
      headers: { authorization: `Bearer ${token}` },
      payload: payload as Record<string, unknown>,
    });
  const setNow = (value: Date | null) => {
    now = value;
  };
  return {
    app,
    storage,
    path,
    directory,
    raw,
    account,
    agent,
    agentPost,
    setNow,
  };
}

/** Error bodies must never echo the token or its hash (ADR-28 §7). */
export function expectNoSecret(body: string, token: string) {
  expect(body).not.toContain(token);
  expect(body).not.toContain(token.slice('dsl_at_'.length));
  expect(body).not.toContain(sha256(token));
}
