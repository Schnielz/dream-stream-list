import { randomBytes } from 'node:crypto';
import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  AGENT_TOKEN_CREATABLE_SCOPES,
  AGENT_TOKEN_LIMITS,
  AGENT_TOKEN_RESERVED_SCOPE,
  AGENT_TOKEN_SCOPES,
  agentStreamStateResponseSchema,
  onlineMutationRequestSchema,
  onlineResolveRequestSchema,
  onlineResultSchema,
  routeContracts,
  searchResponseSchema,
  streamEntriesResponseSchema,
  streamsListResponseSchema,
  type RouteId,
} from '@dream-stream/contracts';
import { contractExamples } from '@dream-stream/contracts/examples';

const ajv = new Ajv({ allErrors: true, strict: true });
const route = (id: RouteId) => {
  const found = routeContracts.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`missing route ${id}`);
  return found;
};
/** Generated at runtime: the repository never contains a real-looking token. */
const runtimeToken = () => `dsl_at_${randomBytes(32).toString('base64url')}`;

const withoutKey = (value: Record<string, unknown>, key: string) =>
  Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));

const summary = {
  tokenId: 'tok_abc',
  name: 'Hermann',
  scopes: ['read'],
  streamIds: null,
  createdAt: '2030-01-01T00:00:00.000Z',
  expiresAt: null,
  lastUsedAt: null,
};

describe('agent token contracts (ADR-28)', () => {
  it('declares the management routes as cookie routes under /v1/account/agent-tokens', () => {
    expect(
      (
        [
          'agentTokens.list',
          'agentTokens.create',
          'agentTokens.revoke',
          'agentTokens.revokeAll',
        ] as const
      ).map((id) => [route(id).method, route(id).path]),
    ).toEqual([
      ['GET', '/v1/account/agent-tokens'],
      ['POST', '/v1/account/agent-tokens'],
      ['DELETE', '/v1/account/agent-tokens/:tokenId'],
      ['POST', '/v1/account/agent-tokens/revoke-all'],
    ]);
    // Not under the bearer prefix (ADR-28 §2: `/v1/agent/` with slash).
    for (const id of [
      'agentTokens.list',
      'agentTokens.create',
      'agentTokens.revoke',
      'agentTokens.revokeAll',
    ] as const)
      expect(route(id).path.startsWith('/v1/agent/')).toBe(false);
  });

  it('declares the bearer read routes under /v1/agent/ with the existing response schemas', () => {
    expect(route('agent.whoami').path).toBe('/v1/agent/whoami');
    expect(route('agent.streams').responseSchema).toBe(
      streamsListResponseSchema,
    );
    expect(route('agent.entries').path).toBe(
      '/v1/agent/streams/:streamId/entries',
    );
    expect(route('agent.entries').responseSchema).toBe(
      streamEntriesResponseSchema,
    );
    expect(route('agent.search').path).toBe('/v1/agent/search');
    expect(route('agent.search').responseSchema).toBe(searchResponseSchema);
    for (const id of [
      'agent.whoami',
      'agent.streams',
      'agent.entries',
      'agent.search',
    ] as const) {
      expect(route(id).method).toBe('GET');
      expect(route(id).implementationStatus).toBe('implemented');
    }
  });

  it('accepts a create request with bounded name, scopes, optional streams and expiry', () => {
    const validate = ajv.compile(route('agentTokens.create').requestSchema);
    const valid = {
      name: 'Hermann',
      scopes: ['read'],
      streamIds: null,
      expiresAt: null,
      password: 'secret password',
    };
    expect(validate(valid)).toBe(true);
    expect(
      validate({
        ...valid,
        scopes: [...AGENT_TOKEN_SCOPES],
        streamIds: ['stream-1', 'stream-2'],
        expiresAt: '2030-07-01T00:00:00.000Z',
      }),
    ).toBe(true);
    // The reserved scope passes the wire so the server can name it in a 400.
    expect(validate({ ...valid, scopes: [AGENT_TOKEN_RESERVED_SCOPE] })).toBe(
      true,
    );
    expect(validate({ ...valid, name: 'x'.repeat(80) })).toBe(true);
    for (const invalid of [
      { ...valid, name: '' },
      { ...valid, name: ' Hermann' },
      { ...valid, name: 'Her\nmann' },
      { ...valid, name: 'x'.repeat(81) },
      { ...valid, scopes: [] },
      { ...valid, scopes: ['read', 'read'] },
      { ...valid, scopes: ['admin'] },
      { ...valid, streamIds: [] },
      { ...valid, streamIds: ['stream-1', 'stream-1'] },
      {
        ...valid,
        streamIds: Array.from(
          { length: AGENT_TOKEN_LIMITS.maxStreams + 1 },
          (_, i) => `s-${i}`,
        ),
      },
      { ...valid, expiresAt: '2030-07-01' },
      { ...valid, expiresAt: '2030-07-01T00:00:00+02:00' },
      { ...valid, password: '' },
      withoutKey(valid, 'password'),
      withoutKey(valid, 'streamIds'),
      { ...valid, allStreams: true },
    ])
      expect(validate(invalid)).toBe(false);
  });

  it('returns the plaintext only in the create response and never in a summary', () => {
    const validateCreate = ajv.compile(
      route('agentTokens.create').responseSchema,
    );
    const validateList = ajv.compile(route('agentTokens.list').responseSchema);
    const validateWhoami = ajv.compile(route('agent.whoami').responseSchema);
    const token = runtimeToken();
    expect(token).toMatch(new RegExp(AGENT_TOKEN_LIMITS.plaintextPattern));
    expect(token).toHaveLength(50);
    expect(validateCreate({ agentToken: summary, token })).toBe(true);
    expect(validateCreate({ agentToken: summary, token: 'dsl_at_short' })).toBe(
      false,
    );
    expect(
      validateCreate({
        agentToken: summary,
        token: token.replace('dsl_at_', 'xxx_at_'),
      }),
    ).toBe(false);
    expect(validateList({ agentTokens: [summary] })).toBe(true);
    for (const leaked of [
      { ...summary, token },
      { ...summary, tokenHash: 'hash' },
      { ...summary, tokenPrefix: 'dsl_at_ab' },
    ]) {
      expect(validateList({ agentTokens: [leaked] })).toBe(false);
      expect(validateCreate({ agentToken: leaked, token })).toBe(false);
    }
    expect(
      validateWhoami({
        tokenId: 'tok_abc',
        name: 'Hermann',
        scopes: ['read'],
        streamIds: ['stream-1'],
        expiresAt: null,
      }),
    ).toBe(true);
    // All selected streams deleted since creation: an empty, not a null list.
    expect(
      validateWhoami({
        tokenId: 'tok_abc',
        name: 'Hermann',
        scopes: ['read'],
        streamIds: [],
        expiresAt: null,
      }),
    ).toBe(true);
    expect(
      validateWhoami({
        tokenId: 'tok_abc',
        name: 'Hermann',
        scopes: ['read'],
        streamIds: null,
        expiresAt: null,
        token,
      }),
    ).toBe(false);
    // Summaries never carry the reserved scope.
    expect(
      validateList({
        agentTokens: [{ ...summary, scopes: [AGENT_TOKEN_RESERVED_SCOPE] }],
      }),
    ).toBe(false);
  });

  it('declares the bearer write routes with the app mutation schemas (Phase 2)', () => {
    expect(
      (['agent.state', 'agent.mutate', 'agent.resolve'] as const).map((id) => [
        route(id).method,
        route(id).path,
        route(id).implementationStatus,
      ]),
    ).toEqual([
      ['GET', '/v1/agent/streams/:streamId/state', 'implemented'],
      ['POST', '/v1/agent/streams/:streamId/mutations', 'implemented'],
      ['POST', '/v1/agent/streams/:streamId/mutations/resolve', 'implemented'],
    ]);
    // Same exports as the app routes, no DTO copies (ADR-28 §2).
    expect(route('agent.mutate').requestSchema).toBe(
      onlineMutationRequestSchema,
    );
    expect(route('agent.mutate').responseSchema).toBe(onlineResultSchema);
    expect(route('agent.resolve').requestSchema).toBe(
      onlineResolveRequestSchema,
    );
    expect(route('agent.resolve').responseSchema).toBe(onlineResultSchema);
    expect(route('agent.state').responseSchema).toBe(
      agentStreamStateResponseSchema,
    );
  });

  it('keeps the stream state free of text, checkmarks and timestamps', () => {
    const validate = ajv.compile(route('agent.state').responseSchema);
    const state = {
      precondition: 'version-1',
      entries: [
        { entryId: 'entry-1', type: 'item' },
        { entryId: 'entry-2', type: 'heading' },
      ],
    };
    expect(validate(state)).toBe(true);
    expect(validate({ precondition: 'version-1', entries: [] })).toBe(true);
    const [first] = state.entries;
    for (const leaked of [
      { ...first, text: 'Milch' },
      { ...first, checked: false },
      { ...first, createdAt: '2030-01-01T00:00:00Z' },
      { ...first, content: { text: 'Milch', checked: false } },
    ])
      expect(validate({ ...state, entries: [leaked] })).toBe(false);
    for (const invalid of [
      { ...state, revision: '1' },
      { ...state, order: ['entry-1'] },
      withoutKey(state, 'precondition'),
      { ...state, entries: [{ entryId: 'entry-1', type: 'note' }] },
    ])
      expect(validate(invalid)).toBe(false);
  });

  it('accepts the delete acknowledgement only as an explicit boolean', () => {
    const validate = ajv.compile(route('agentTokens.create').requestSchema);
    const valid = {
      name: 'Hermann',
      scopes: ['create', 'delete'],
      streamIds: null,
      expiresAt: null,
      password: 'secret password',
    };
    // Without delete the field may be omitted; the server enforces it for delete.
    expect(validate(valid)).toBe(true);
    expect(validate({ ...valid, deleteAcknowledged: true })).toBe(true);
    expect(validate({ ...valid, deleteAcknowledged: false })).toBe(true);
    for (const value of ['true', 1, null])
      expect(validate({ ...valid, deleteAcknowledged: value })).toBe(false);
  });

  it('allows every scope except the reserved one to be created in phase 2', () => {
    expect(AGENT_TOKEN_CREATABLE_SCOPES).toEqual([...AGENT_TOKEN_SCOPES]);
    expect(AGENT_TOKEN_SCOPES).toEqual([
      'read',
      'create',
      'check',
      'edit',
      'delete',
      'images',
    ]);
    expect(AGENT_TOKEN_LIMITS.maxActive).toBe(10);
  });

  it('keeps the synthetic example token obviously fake', () => {
    expect(contractExamples['agentTokens.create'].validResponse.token).toBe(
      `dsl_at_${'x'.repeat(43)}`,
    );
  });
});
