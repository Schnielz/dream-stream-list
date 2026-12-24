import { createHash, randomBytes } from 'node:crypto';
import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import * as contracts from '@dream-stream/contracts';
import {
  SHARING_LIMITS,
  apiErrorSchema,
  invitationAcceptResponseSchema,
  invitationCreateResponseSchema,
  invitationPreviewResponseSchema,
  invitationTokenRequestSchema,
  isInvitationToken,
  memberRemoveRequestSchema,
  routeContracts,
  sharingApiErrorSchema,
  sharingOverviewResponseSchema,
} from '@dream-stream/contracts';
import { contractExamples } from '@dream-stream/contracts/examples';

const ajv = new Ajv({ allErrors: true, strict: true });
const runtimeToken = () => `dsl_inv_${randomBytes(32).toString('base64url')}`;

/**
 * ADR-30 §4/§6 and Verifikation: the PWA (cached) and the MCP server check
 * these answers strictly. Sharing must not change a single byte of them;
 * the hashes were taken from `main` before ADR-30 (schema 5).
 */
const UNCHANGED_SCHEMAS = {
  streamSummarySchema:
    '317936d1ede67c7f20d41398f5c91b54cf119843e31fc1941583f92be3fd2e8f',
  streamsListResponseSchema:
    '606c1bcd174f7f6d9d02c75b8e40e58d4b36e897379d6df158c704ef98a7803b',
  streamEntriesResponseSchema:
    '0fc99c3a0aff57deeb1bdeb5545326cb54d26b8b980f2eb582429adadfba5644',
  entrySchema:
    '1475dd6928ff26a6a87cdb9872931b2b3942917931080b0a09f17d3209757937',
  onlineMutationRequestSchema:
    '7593977718a472bdf910a75f85bab003313e19d9eb8a8d7b57e010ccbe9e8b6f',
  onlineResultSchema:
    '70ebe920bdd768e66f18563c715cb53879bb0f4812a0dec467302025989c118c',
  searchResponseSchema:
    'fadc020806573e5ab6301e274868c9052a690a18e9f20450769eb88ac4285018',
  apiErrorSchema:
    '32df24f02d487c93cd5d835c0ceed5ca596666a2e8ff36798e9fe26f24351419',
  agentTokenSummarySchema:
    'cdaeeb48cf25c9a6ece3626b82635c4792c87f5aa758a6cebb69737a4b612a31',
  agentTokenListResponseSchema:
    'aa28b042215229d0112f7dd8c8dc325608cdfbde2ae28bcec5b1b30f2fb9d0f7',
  agentTokenCreateRequestSchema:
    'e1daddda700edb4e8a6942cc5d7a6de24e5610ae09445498a13b4d9428ffcad8',
  agentTokenCreateResponseSchema:
    'dd38a3a99faf7b10bed01e3a38236f126140d61753569289091589e0add7e479',
  agentWhoamiResponseSchema:
    '60f82d3c6f27a82c65d1cf5b48b57ce306650955c0facfffa44b84203d3c18ba',
  agentStreamStateResponseSchema:
    '21b91e0de1c9f8f658620d7d2befcf2843ce1a70966c0627bea5ef94d2fb0fd0',
  // ADR-30 Phase 2 (#223): taken from `main` before the scoped routes.
  onlineCommandSchema:
    '158e8b079cfe898db141d1a223fe0624e872a7d743195a14bcb0639d88744206',
  onlineResolveRequestSchema:
    'f5397ae2b63a36c7acfa9e7f6e8001bc0b7aa7927c4c132e72ee89c2e4448c08',
  // #232: the deployed PWA checks the scoped answer strictly; taken from
  // `main` (cde727e) before creator attribution.
  scopedStreamEntriesResponseSchema:
    '38696ddd8664b1202f217dd5849fc44d2a8a595ef1a855bc616337400277c933',
  scopedOnlineMutationRequestSchema:
    '53c9a6ef8afb653b4ad78659326142353eff2f394a00c153077915fdc8c9173a',
} as const;

/**
 * #125 (ADR-32 §2) adds the optional `due` to item content on purpose, which
 * only the entry and mutation schemas embed. Exactly these are compared with
 * that one property removed, which proves `due` is their only change; every
 * other schema and route (search hits, results, the textless agent state …)
 * is hashed as it is, so a `due` slipping into it fails here (ADR-32 §2
 * „Unverändert“).
 */
const GAINED_DUE: ReadonlySet<string> = new Set([
  'streamEntriesResponseSchema',
  'entrySchema',
  'onlineMutationRequestSchema',
  'onlineCommandSchema',
  'scopedStreamEntriesResponseSchema',
  'scopedOnlineMutationRequestSchema',
  'streams.entries',
  'streams.mutate',
  'agent.entries',
  'agent.mutate',
  'streams.scopedEntries',
  'streams.scopedMutate',
]);
/**
 * #283 part 1 adds the required `lastActivityAt` to `StreamSummary` on
 * purpose, embedded only by these two schemas. Hashed with that one
 * property removed, which proves nothing else in them drifted.
 */
const GAINED_LAST_ACTIVITY: ReadonlySet<string> = new Set([
  'streamSummarySchema',
  'streamsListResponseSchema',
  'agent.streams',
]);
/**
 * #382 appends the scope `images`, which only the schemas naming the scope
 * list embed. Exactly these are compared with that one literal removed (and
 * the matching array bound lowered by one), which proves nothing else moved.
 */
const GAINED_IMAGES_SCOPE: ReadonlySet<string> = new Set([
  'agentTokenSummarySchema',
  'agentTokenListResponseSchema',
  'agentTokenCreateRequestSchema',
  'agentTokenCreateResponseSchema',
  'agentWhoamiResponseSchema',
  'agent.whoami',
]);
const pinnedForm = (name: string, value: unknown): string =>
  GAINED_DUE.has(name)
    ? withoutDue(value)
    : GAINED_LAST_ACTIVITY.has(name)
      ? withoutProperty(value, 'lastActivityAt')
      : GAINED_IMAGES_SCOPE.has(name)
        ? withoutImagesScope(value)
        : JSON.stringify(value);

function withoutImagesScope(value: unknown): string {
  const strip = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return;
    const record = node as {
      anyOf?: { const?: unknown }[];
      items?: unknown;
      maxItems?: number;
    };
    if (
      record.maxItems !== undefined &&
      JSON.stringify(record.items).includes('"const":"images"')
    )
      record.maxItems -= 1;
    if (record.anyOf)
      record.anyOf = record.anyOf.filter((option) => option.const !== 'images');
    for (const child of Object.values(node)) strip(child);
  };
  const copy: unknown = JSON.parse(JSON.stringify(value));
  strip(copy);
  return JSON.stringify(copy);
}

function withoutDue(value: unknown): string {
  const strip = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return;
    const properties = (node as { properties?: Record<string, unknown> })
      .properties;
    if (properties && 'text' in properties && 'checked' in properties) {
      delete properties['due'];
      // #262 (ADR-33 §1): `remind` joins item content at exactly the same
      // places as `due`; every other schema is hashed as it is.
      delete properties['remind'];
    }
    for (const child of Object.values(node)) strip(child);
  };
  const copy: unknown = JSON.parse(JSON.stringify(value));
  strip(copy);
  return JSON.stringify(copy);
}

/** Removes `propertyName` wherever it sits in `properties`/`required`. */
function withoutProperty(value: unknown, propertyName: string): string {
  const strip = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return;
    const record = node as {
      properties?: Record<string, unknown>;
      required?: unknown[];
    };
    if (record.properties && propertyName in record.properties)
      delete record.properties[propertyName];
    if (Array.isArray(record.required))
      record.required = record.required.filter(
        (entry) => entry !== propertyName,
      );
    for (const child of Object.values(node)) strip(child);
  };
  const copy: unknown = JSON.parse(JSON.stringify(value));
  strip(copy);
  return JSON.stringify(copy);
}

/**
 * ADR-30 §4 Phase 2: the classic entries/mutate/resolve routes and every
 * agent route (method, path and all schemas) stay byte-identical; hashes
 * from `main` before the scoped routes were added (#223).
 */
const UNCHANGED_ROUTES = {
  'streams.entries':
    'ad4576684e926511a510093e011d63de8ef7b8e4ae190374c78e180318b641ad',
  'streams.mutate':
    '9ada7f4f38248d840f8f0bd074235bb0215b76745520ebe485a4b775df5dd956',
  'streams.resolve':
    '6095b6d457bb88cf0f20fe6f9d1b106c94d68a2e36184e52acf282112659993c',
  'agent.whoami':
    'bf9efe796c9a0523765896ee427d266674b2bb2195acab0bc743b5df9ffa89d7',
  'agent.streams':
    '55e652c15999f260ce9bd18c5a9b97f7df5368ce7cbb753750f4ccf6c6f7320e',
  'agent.entries':
    '2ed82f763135e4a96b724ddad368134af2ea87768488e4e69a6425a8cf046a6d',
  'agent.search':
    '89e00623f9dc2372e938f52c2c246c6a7cf646385f1fb8667ce8a06217f41ada',
  'agent.state':
    '26855b356ddcba4acad800440915165fd880dd9f426244a1b175a50fd8dd897b',
  'agent.mutate':
    'e307711ce93ba6c751770541f04a2dd8d86540fb80de32907cdaf8a24afcc44a',
  'agent.resolve':
    'f23329da638367d85e87367bc0fee7248e5413cdb822a93a21cc114a89743972',
  // #232: scoped routes as of `main` (cde727e) before creator attribution.
  'streams.scopedEntries':
    '9c3f95fd1f61571c4ea63bea74947098cff28c6ddf0cad16121cdeafd3008a46',
  'streams.scopedMutate':
    '7c1ac9bbdd5f6e890fbe7c0923fbeaafc509884f0dc2e3f741b04eabd909fc03',
} as const;

/** Agent routes added after ADR-30; every older one stays pinned above. */
const ADDED_AGENT_ROUTES = [
  'agent.personalReminders',
  'agent.personalReminderPut',
  'agent.personalReminderDelete',
  // #382 (ADR-31 §5): read-only image routes behind the `images` scope.
  'agent.images.index',
  'agent.images.get',
] as const;

describe('ADR-30 sharing contracts', () => {
  it('keeps every schema read strictly by PWA and MCP server byte-identical', () => {
    for (const [name, expected] of Object.entries(UNCHANGED_SCHEMAS)) {
      const schema = (contracts as Record<string, unknown>)[name];
      expect(schema, name).toBeDefined();
      const hash = createHash('sha256')
        .update(pinnedForm(name, schema))
        .digest('hex');
      expect(`${name}:${hash}`).toBe(`${name}:${expected}`);
    }
  });

  it('keeps the classic entries, mutation, resolve and all agent routes byte-identical', () => {
    for (const [id, expected] of Object.entries(UNCHANGED_ROUTES)) {
      const route = routeContracts.find((candidate) => candidate.id === id);
      expect(route, id).toBeDefined();
      const hash = createHash('sha256')
        .update(pinnedForm(id, route))
        .digest('hex');
      expect(`${id}:${hash}`).toBe(`${id}:${expected}`);
    }
    const agentRoutes = routeContracts.filter((route) =>
      route.id.startsWith('agent.'),
    );
    expect(agentRoutes.map((route) => route.id).sort()).toEqual(
      [
        ...Object.keys(UNCHANGED_ROUTES).filter((id) =>
          id.startsWith('agent.'),
        ),
        // #262 (ADR-33 §3): new opt-in agent routes for personal reminders.
        ...ADDED_AGENT_ROUTES,
      ].sort(),
    );
  });

  it('strips due only where #125 really added it (ADR-32 §2)', () => {
    for (const name of GAINED_DUE) {
      const value =
        (contracts as Record<string, unknown>)[name] ??
        routeContracts.find((candidate) => candidate.id === name);
      expect(value, name).toBeDefined();
      expect(JSON.stringify(value), name).toContain('"due"');
      // #262: remind sits next to due, nowhere else among pinned schemas.
      expect(JSON.stringify(value), name).toContain('"remind"');
    }
    for (const name of Object.keys(UNCHANGED_SCHEMAS).filter(
      (candidate) => !GAINED_DUE.has(candidate),
    ))
      expect(
        JSON.stringify((contracts as Record<string, unknown>)[name]),
        name,
      ).not.toContain('"remind"');
  });

  it('declares every sharing route as an implemented cookie route with the sharing error envelope', () => {
    const ids = [
      'sharing.overview',
      'invitations.create',
      'invitations.revoke',
      'invitations.preview',
      'invitations.accept',
      'invitations.decline',
      'members.remove',
      'streams.leave',
    ] as const;
    for (const id of ids) {
      const route = routeContracts.find((candidate) => candidate.id === id);
      expect(route?.implementationStatus, id).toBe('implemented');
      expect(route?.errorResponseSchema, id).toBe(sharingApiErrorSchema);
      expect(route?.path.startsWith('/v1/agent/'), id).toBe(false);
      // The link token never travels in a path or query.
      expect(route?.path, id).not.toMatch(/token/iu);
    }
  });

  it('accepts only the prefixed 256-bit token shape', () => {
    const validate = ajv.compile(invitationTokenRequestSchema);
    const token = runtimeToken();
    expect(token).toMatch(new RegExp(SHARING_LIMITS.tokenPattern, 'u'));
    expect(validate({ token })).toBe(true);
    expect(isInvitationToken(token)).toBe(true);
    for (const bad of [
      '',
      token.slice(0, -1),
      `${token}x`,
      token.replace('dsl_inv_', 'dsl_at_x'),
      token.replace(/.$/u, '='),
      token.replace(/.$/u, '+'),
    ])
      expect(validate({ token: bad }), bad.length.toString()).toBe(false);
    expect(validate({ token, streamId: 'stream-1' })).toBe(false);
    expect(validate({})).toBe(false);
  });

  it('accepts the optional membership start of joined streams and nothing else', () => {
    const overview = ajv.compile(sharingOverviewResponseSchema);
    const example = contractExamples['sharing.overview'].validResponse;
    expect(overview(example)).toBe(true);
    expect(overview({ streams: example.streams })).toBe(true);
    const joined = example.joined[0];
    expect(overview({ ...example, joined: [] })).toBe(true);
    expect(
      overview({ ...example, joined: [{ ...joined, joinedAt: 'gestern' }] }),
    ).toBe(false);
    expect(
      overview({ ...example, joined: [{ ...joined, role: 'editor' }] }),
    ).toBe(false);
    expect(overview({ ...example, joined: [{ streamId: 'stream-2' }] })).toBe(
      false,
    );
  });

  it('never lets a hash, token or stream ID leak into the preview or the overview', () => {
    const preview = ajv.compile(invitationPreviewResponseSchema);
    const base = contractExamples['invitations.preview'].validResponse;
    expect(preview(base)).toBe(true);
    for (const relation of ['invitee', 'member', 'owner'])
      expect(preview({ ...base, relation })).toBe(true);
    expect(preview({ ...base, relation: 'viewer' })).toBe(false);
    expect(preview({ ...base, streamId: 'stream-1' })).toBe(false);
    expect(preview({ ...base, members: ['ben'] })).toBe(false);

    const overview = ajv.compile(sharingOverviewResponseSchema);
    const stream =
      contractExamples['sharing.overview'].validResponse.streams[0];
    expect(overview({ streams: [] })).toBe(true);
    expect(
      overview({
        streams: [
          {
            ...stream,
            openInvitations: [
              { ...stream.openInvitations[0], tokenHash: 'abc' },
            ],
          },
        ],
      }),
    ).toBe(false);
    expect(
      overview({
        streams: [
          {
            ...stream,
            openInvitations: [
              { ...stream.openInvitations[0], token: runtimeToken() },
            ],
          },
        ],
      }),
    ).toBe(false);
    expect(overview({ streams: [{ ...stream, role: 'owner' }] })).toBe(false);
    expect(
      overview({
        streams: [
          {
            ...stream,
            members: Array.from(
              { length: SHARING_LIMITS.maxMembers },
              (_, i) => `member${i}`,
            ),
          },
        ],
      }),
    ).toBe(false);
  });

  it('shows the plaintext only in the create answer and bounds accept outcomes', () => {
    const create = ajv.compile(invitationCreateResponseSchema);
    const example = contractExamples['invitations.create'].validResponse;
    expect(create({ ...example, token: runtimeToken() })).toBe(true);
    expect(create({ invitation: example.invitation })).toBe(false);
    expect(create({ ...example, tokenHash: 'abc' })).toBe(false);
    const accept = ajv.compile(invitationAcceptResponseSchema);
    expect(accept({ outcome: 'alreadyMember', streamId: 'stream-1' })).toBe(
      true,
    );
    expect(accept({ outcome: 'declined', streamId: 'stream-1' })).toBe(false);
    expect(accept({ outcome: 'joined' })).toBe(false);
  });

  it('accepts the removal query flag only as "1"', () => {
    const validate = ajv.compile(memberRemoveRequestSchema);
    expect(validate({ streamId: 'stream-1', username: 'ben' })).toBe(true);
    expect(
      validate({
        streamId: 'stream-1',
        username: 'ben',
        revokeOpenInvitations: '1',
      }),
    ).toBe(true);
    for (const flag of ['0', 'true', 1, true])
      expect(
        validate({
          streamId: 'stream-1',
          username: 'ben',
          revokeOpenInvitations: flag,
        }),
      ).toBe(false);
    expect(validate({ streamId: 'stream-1', username: 'a b' })).toBe(false);
  });

  it('adds the sharing error codes without widening the common error envelope', () => {
    const sharing = ajv.compile(sharingApiErrorSchema);
    const common = ajv.compile(apiErrorSchema);
    for (const code of [
      'INVITATION_INVALID',
      'INVITATION_LIMIT',
      'MEMBER_LIMIT',
    ]) {
      const body = { error: { code, message: 'Einladung ungültig.' } };
      expect(sharing(body), code).toBe(true);
      expect(common(body), code).toBe(false);
    }
    for (const code of ['FORBIDDEN', 'RATE_LIMITED', 'CONFLICT'])
      expect(sharing({ error: { code, message: 'x' } })).toBe(true);
    expect(sharing({ error: { code: 'NOT_A_CODE', message: 'x' } })).toBe(
      false,
    );
    expect(
      sharing({
        error: { code: 'INVITATION_INVALID', message: 'x', token: 'y' },
      }),
    ).toBe(false);
  });
});
