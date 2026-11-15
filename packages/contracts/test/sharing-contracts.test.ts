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
} as const;

describe('ADR-30 sharing contracts', () => {
  it('keeps every schema read strictly by PWA and MCP server byte-identical', () => {
    for (const [name, expected] of Object.entries(UNCHANGED_SCHEMAS)) {
      const schema = (contracts as Record<string, unknown>)[name];
      expect(schema, name).toBeDefined();
      const hash = createHash('sha256')
        .update(JSON.stringify(schema))
        .digest('hex');
      expect(`${name}:${hash}`).toBe(`${name}:${expected}`);
    }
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
