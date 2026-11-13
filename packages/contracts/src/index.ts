import { Type, type Static, type TSchema } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';

/**
 * Fastify 5's default AJV validator supports JSON Schema draft-07. Route
 * consumers must compile these schemas with that dialect; see ADR-16.
 */
export const API_SCHEMA_DIALECT = 'http://json-schema.org/draft-07/schema#';
export const API_VERSION = '1';
export const SYNC_PROTOCOL_VERSION = '1';

export const CONTRACT_LIMITS = {
  username: { minLength: 3, maxLength: 32 },
  password: { minLength: 1, maxLength: 128 },
  itemText: { maxLength: 2_000 },
  headingText: { maxLength: 200 },
  streamName: { maxLength: 80 },
  identifier: { maxLength: 128 },
  batch: { maxItems: 10_000 },
  /** ADR-27: cross-stream content search in the stream overview. */
  search: { queryMaxLength: 200, maxHits: 50 },
} as const;

export const IMMUTABLE_FIELD_RULES = {
  entry: ['entryId', 'streamId', 'type', 'createdAt'] as const,
  envelope: [
    'protocolVersion',
    'serverEpoch',
    'streamId',
    'writerOrigin',
    'envelopeNumber',
    'commands',
  ] as const,
  cursor: ['epoch', 'revision'] as const,
} as const;

function withMetadata<T extends TSchema>(_id: string, schema: T) {
  return {
    ...schema,
    $schema: API_SCHEMA_DIALECT,
  } as T & {
    readonly $schema: typeof API_SCHEMA_DIALECT;
  };
}

const identifierSchema = Type.String({
  minLength: 1,
  maxLength: CONTRACT_LIMITS.identifier.maxLength,
  pattern: '^[A-Za-z0-9_-]+$',
});

/** Decimal strings prevent JavaScript Number precision loss in wire counters. */
export const decimalCounterSchema = Type.String({
  pattern: '^(0|[1-9][0-9]*)$',
});

const nonBlankText = (maxLength: number) =>
  Type.String({ minLength: 1, maxLength, pattern: '\\S' });

const usernameSchema = Type.String({
  minLength: CONTRACT_LIMITS.username.minLength,
  maxLength: CONTRACT_LIMITS.username.maxLength,
  pattern: '^[A-Za-z0-9._-]+$',
});

/** No trim/transform: every supplied password character, including spaces, is preserved. */
const passwordSchema = Type.String({
  minLength: CONTRACT_LIMITS.password.minLength,
  maxLength: CONTRACT_LIMITS.password.maxLength,
});

const itemContentSchema = Type.Object(
  {
    text: nonBlankText(CONTRACT_LIMITS.itemText.maxLength),
    checked: Type.Boolean(),
  },
  { additionalProperties: false },
);

const headingTextSchema = Type.String({
  minLength: 1,
  maxLength: CONTRACT_LIMITS.headingText.maxLength,
  pattern: '^(?=[^\\r\\n]*\\S)[^\\r\\n]+$',
});

const headingContentSchema = Type.Object(
  {
    text: headingTextSchema,
  },
  { additionalProperties: false },
);

const itemEntrySchema = Type.Object(
  {
    entryId: identifierSchema,
    streamId: identifierSchema,
    type: Type.Literal('item'),
    createdAt: Type.String({ minLength: 1, maxLength: 64 }),
    content: itemContentSchema,
  },
  { additionalProperties: false },
);

const headingEntrySchema = Type.Object(
  {
    entryId: identifierSchema,
    streamId: identifierSchema,
    type: Type.Literal('heading'),
    createdAt: Type.String({ minLength: 1, maxLength: 64 }),
    content: headingContentSchema,
  },
  { additionalProperties: false },
);

/** Entry identity and original creation time are immutable after CREATE. */
export const entrySchema = withMetadata(
  'entry',
  Type.Union([itemEntrySchema, headingEntrySchema]),
);
export type Entry = Static<typeof entrySchema>;

const entryTombstoneSchema = Type.Object(
  {
    entryId: identifierSchema,
    streamId: identifierSchema,
    type: Type.Union([Type.Literal('item'), Type.Literal('heading')]),
    createdAt: Type.String({ minLength: 1, maxLength: 64 }),
    deleted: Type.Literal(true),
    changedRevision: decimalCounterSchema,
  },
  { additionalProperties: false },
);

export const cursorSchema = withMetadata(
  'cursor',
  Type.Object(
    {
      epoch: identifierSchema,
      revision: decimalCounterSchema,
    },
    { additionalProperties: false },
  ),
);
export type Cursor = Static<typeof cursorSchema>;

const createCommandSchema = Type.Object(
  {
    kind: Type.Literal('CREATE'),
    entry: entrySchema,
  },
  { additionalProperties: false },
);

const putItemContentCommandSchema = Type.Object(
  {
    kind: Type.Literal('PUT_CONTENT'),
    entryId: identifierSchema,
    entryType: Type.Literal('item'),
    content: itemContentSchema,
  },
  { additionalProperties: false },
);

const putHeadingContentCommandSchema = Type.Object(
  {
    kind: Type.Literal('PUT_CONTENT'),
    entryId: identifierSchema,
    entryType: Type.Literal('heading'),
    content: headingContentSchema,
  },
  { additionalProperties: false },
);

const deleteBatchCommandSchema = Type.Object(
  {
    kind: Type.Literal('DELETE_BATCH'),
    entryIds: Type.Array(identifierSchema, {
      minItems: 1,
      maxItems: CONTRACT_LIMITS.batch.maxItems,
      uniqueItems: true,
    }),
  },
  { additionalProperties: false },
);

const restoreBatchCommandSchema = Type.Object(
  {
    kind: Type.Literal('RESTORE_BATCH'),
    entries: Type.Array(entrySchema, {
      minItems: 1,
      maxItems: CONTRACT_LIMITS.batch.maxItems,
    }),
    placement: Type.Object(
      {
        referenceOrder: Type.Array(identifierSchema, {
          maxItems: CONTRACT_LIMITS.batch.maxItems,
          uniqueItems: true,
        }),
      },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);

const setManualOrderCommandSchema = Type.Object(
  {
    kind: Type.Literal('SET_MANUAL_ORDER'),
    order: Type.Array(identifierSchema, {
      minItems: 1,
      maxItems: CONTRACT_LIMITS.batch.maxItems,
      uniqueItems: true,
    }),
  },
  { additionalProperties: false },
);

/**
 * CREATE, PUT_CONTENT, DELETE_BATCH, RESTORE_BATCH and SET_MANUAL_ORDER are
 * deliberately separate variants. PUT_CONTENT replaces the whole content
 * snapshot; it is neither a checkbox toggle nor a field merge.
 */
export const syncCommandSchema = withMetadata(
  'sync-command',
  Type.Union([
    createCommandSchema,
    putItemContentCommandSchema,
    putHeadingContentCommandSchema,
    deleteBatchCommandSchema,
    restoreBatchCommandSchema,
    setManualOrderCommandSchema,
  ]),
);
export type SyncCommand = Static<typeof syncCommandSchema>;

/**
 * Executable command examples cover every wire variant. They document schema
 * boundaries only and do not make contract-only sync routes available.
 */
export const syncCommandExamples = {
  create: {
    valid: {
      kind: 'CREATE',
      entry: {
        entryId: 'entry-1',
        streamId: 'stream-1',
        type: 'item',
        createdAt: '2030-01-01T00:00:00Z',
        content: { text: 'example', checked: false },
      },
    },
    invalid: {
      kind: 'CREATE',
      entry: {
        entryId: 'entry-1',
        streamId: 'stream-1',
        type: 'item',
        createdAt: '2030-01-01T00:00:00Z',
        content: { text: 'example' },
      },
    },
  },
  putContentItem: {
    valid: {
      kind: 'PUT_CONTENT',
      entryId: 'entry-1',
      entryType: 'item',
      content: { text: 'replacement', checked: false },
    },
    invalid: {
      kind: 'PUT_CONTENT',
      entryId: 'entry-1',
      entryType: 'item',
      content: { text: 'replacement' },
    },
  },
  putContentHeading: {
    valid: {
      kind: 'PUT_CONTENT',
      entryId: 'heading-1',
      entryType: 'heading',
      content: { text: 'One line heading' },
    },
    invalid: {
      kind: 'PUT_CONTENT',
      entryId: 'heading-1',
      entryType: 'heading',
      content: { text: 'First line\nSecond line' },
    },
  },
  deleteBatch: {
    valid: { kind: 'DELETE_BATCH', entryIds: ['entry-1', 'entry-2'] },
    invalid: { kind: 'DELETE_BATCH', entryIds: ['entry-1', 'entry-1'] },
  },
  restoreBatch: {
    valid: {
      kind: 'RESTORE_BATCH',
      entries: [
        {
          entryId: 'entry-1',
          streamId: 'stream-1',
          type: 'heading',
          createdAt: '2030-01-01T00:00:00Z',
          content: { text: 'Restored heading' },
        },
      ],
      placement: { referenceOrder: ['entry-1', 'entry-2'] },
    },
    invalid: {
      kind: 'RESTORE_BATCH',
      entries: [],
      placement: { referenceOrder: [] },
    },
  },
  setManualOrder: {
    valid: { kind: 'SET_MANUAL_ORDER', order: ['entry-2', 'entry-1'] },
    invalid: { kind: 'SET_MANUAL_ORDER', order: ['entry-1', 'entry-1'] },
  },
} as const satisfies Record<
  string,
  { readonly valid: SyncCommand; readonly invalid: unknown }
>;

/** A persisted envelope is retried byte-for-byte; all its fields are immutable. */
export const syncEnvelopeSchema = withMetadata(
  'sync-envelope',
  Type.Object(
    {
      protocolVersion: Type.Literal(SYNC_PROTOCOL_VERSION),
      serverEpoch: identifierSchema,
      streamId: identifierSchema,
      writerOrigin: identifierSchema,
      envelopeNumber: decimalCounterSchema,
      commands: Type.Array(syncCommandSchema, {
        minItems: 1,
        maxItems: CONTRACT_LIMITS.batch.maxItems,
      }),
    },
    { additionalProperties: false },
  ),
);
export type SyncEnvelope = Static<typeof syncEnvelopeSchema>;

export const apiErrorSchema = withMetadata(
  'api-error',
  Type.Object(
    {
      error: Type.Object(
        {
          code: Type.Union([
            Type.Literal('INVALID_REQUEST'),
            Type.Literal('UNAUTHENTICATED'),
            Type.Literal('FORBIDDEN'),
            Type.Literal('PROTOCOL_GAP'),
            Type.Literal('DIGEST_CONFLICT'),
            Type.Literal('EPOCH_MISMATCH'),
            Type.Literal('CONFLICT'),
            Type.Literal('RATE_LIMITED'),
            Type.Literal('INTERNAL_ERROR'),
          ]),
          message: Type.String({ minLength: 1, maxLength: 256 }),
        },
        { additionalProperties: false },
      ),
    },
    { additionalProperties: false },
  ),
);
export type ApiError = Static<typeof apiErrorSchema>;

export const healthResponseSchema = withMetadata(
  'health-response',
  Type.Object({ status: Type.Literal('ok') }, { additionalProperties: false }),
);
export type HealthResponse = Static<typeof healthResponseSchema>;

export function createHealthResponse(): HealthResponse {
  return { status: 'ok' };
}

const emptyObjectSchema = Type.Object({}, { additionalProperties: false });

export const registerRequestSchema = withMetadata(
  'auth-register-request',
  Type.Object(
    { username: usernameSchema, password: passwordSchema },
    { additionalProperties: false },
  ),
);
export type RegisterRequest = Static<typeof registerRequestSchema>;
export const loginRequestSchema = withMetadata(
  'auth-login-request',
  Type.Object(
    { username: usernameSchema, password: passwordSchema },
    { additionalProperties: false },
  ),
);
const registerResponseSchema = withMetadata(
  'auth-register-response',
  Type.Object(
    {
      accountId: identifierSchema,
      defaultStreamId: identifierSchema,
      authenticationGeneration: decimalCounterSchema,
    },
    { additionalProperties: false },
  ),
);
export type RegisterResponse = Static<typeof registerResponseSchema>;
export const authResponseSchema = withMetadata(
  'auth-response',
  Type.Object(
    {
      accountId: identifierSchema,
      defaultStreamId: identifierSchema,
      authenticationGeneration: decimalCounterSchema,
      sessionExpiresAt: Type.String({ minLength: 1, maxLength: 64 }),
      /** Display name for the profile button; optional so older clients/mocks stay valid. */
      username: Type.Optional(usernameSchema),
    },
    { additionalProperties: false },
  ),
);
export type LoginRequest = Static<typeof loginRequestSchema>;
export type AuthResponse = Static<typeof authResponseSchema>;
export function isAuthResponse(value: unknown): value is AuthResponse {
  return Value.Check(authResponseSchema, value);
}
const passwordResetRequestSchema = withMetadata(
  'password-reset-request',
  Type.Object(
    { accountId: identifierSchema, password: passwordSchema },
    { additionalProperties: false },
  ),
);
const passwordResetResponseSchema = withMetadata(
  'password-reset-response',
  Type.Object(
    {
      accountId: identifierSchema,
      authenticationGeneration: decimalCounterSchema,
    },
    { additionalProperties: false },
  ),
);
/** Names are stored exactly as supplied; reject surrounding whitespace and controls. */
export const streamNameSchema = Type.String({
  minLength: 1,
  maxLength: CONTRACT_LIMITS.streamName.maxLength,
  pattern:
    '^(?!\\s)[^\\x00-\\x1F\\x7F-\\x9F\\u2028\\u2029]*(?![\\x00-\\x1F\\x7F-\\x9F\\u2028\\u2029])\\S$',
});
export const streamCreateRequestSchema = withMetadata(
  'stream-create-request',
  Type.Object({ name: streamNameSchema }, { additionalProperties: false }),
);
export type StreamCreateRequest = Static<typeof streamCreateRequestSchema>;
export const streamSummarySchema = Type.Object(
  {
    streamId: identifierSchema,
    name: streamNameSchema,
    createdAt: Type.String({ minLength: 1, maxLength: 64 }),
    role: Type.Union([
      Type.Literal('owner'),
      Type.Literal('editor'),
      Type.Literal('viewer'),
    ]),
    revision: decimalCounterSchema,
    orderRevision: decimalCounterSchema,
  },
  { additionalProperties: false },
);
export type StreamSummary = Static<typeof streamSummarySchema>;
export const streamCreateResponseSchema = withMetadata(
  'stream-create-response',
  Type.Object({ stream: streamSummarySchema }, { additionalProperties: false }),
);
export type StreamCreateResponse = Static<typeof streamCreateResponseSchema>;
/** HTTP bodies; the route path supplies `streamId`. */
export const streamRenameBodySchema = Type.Object(
  { name: streamNameSchema },
  { additionalProperties: false },
);
export const streamDeleteBodySchema = Type.Object(
  { precondition: identifierSchema },
  { additionalProperties: false },
);
export const streamRenameRequestSchema = withMetadata(
  'stream-rename-request',
  Type.Object(
    { streamId: identifierSchema, name: streamNameSchema },
    { additionalProperties: false },
  ),
);
export type StreamRenameRequest = Static<typeof streamRenameRequestSchema>;
export const streamRenameResponseSchema = withMetadata(
  'stream-rename-response',
  Type.Object({ stream: streamSummarySchema }, { additionalProperties: false }),
);
/** Deletion is confirmed against the precondition the client last displayed. */
export const streamDeleteRequestSchema = withMetadata(
  'stream-delete-request',
  Type.Object(
    { streamId: identifierSchema, precondition: identifierSchema },
    { additionalProperties: false },
  ),
);
export type StreamDeleteRequest = Static<typeof streamDeleteRequestSchema>;
export const streamDeleteResponseSchema = withMetadata(
  'stream-delete-response',
  Type.Object(
    { deleted: Type.Literal(true), streamId: identifierSchema },
    { additionalProperties: false },
  ),
);
export type StreamDeleteResponse = Static<typeof streamDeleteResponseSchema>;
export function isValidStreamName(value: unknown): value is string {
  return Value.Check(streamNameSchema, value);
}
export function isStreamCreateResponse(
  value: unknown,
): value is StreamCreateResponse {
  return Value.Check(streamCreateResponseSchema, value);
}
export function isStreamRenameResponse(
  value: unknown,
): value is Static<typeof streamRenameResponseSchema> {
  return Value.Check(streamRenameResponseSchema, value);
}
export function isStreamDeleteResponse(
  value: unknown,
): value is StreamDeleteResponse {
  return Value.Check(streamDeleteResponseSchema, value);
}
export const streamsListResponseSchema = withMetadata(
  'streams-list-response',
  Type.Object(
    {
      streams: Type.Array(streamSummarySchema),
    },
    { additionalProperties: false },
  ),
);
export type StreamsListResponse = Static<typeof streamsListResponseSchema>;
const syncPushResponseSchema = withMetadata(
  'sync-push-response',
  Type.Object(
    {
      receipt: Type.Object(
        {
          envelopeNumber: decimalCounterSchema,
          revision: decimalCounterSchema,
          outcome: Type.Union([
            Type.Literal('APPLIED'),
            Type.Literal('DUPLICATE'),
          ]),
        },
        { additionalProperties: false },
      ),
      cursor: cursorSchema,
    },
    { additionalProperties: false },
  ),
);
const syncPullRequestSchema = withMetadata(
  'sync-pull-request',
  Type.Object(
    { streamId: identifierSchema, cursor: Type.Optional(cursorSchema) },
    { additionalProperties: false },
  ),
);
export const streamEntriesResponseSchema = withMetadata(
  'stream-entries-response',
  Type.Object(
    {
      revision: decimalCounterSchema,
      precondition: identifierSchema,
      orderRevision: decimalCounterSchema,
      order: Type.Array(identifierSchema, { uniqueItems: true }),
      entries: Type.Array(entrySchema),
    },
    { additionalProperties: false },
  ),
);
export type StreamEntriesResponse = Static<typeof streamEntriesResponseSchema>;

const liveItemEntryStateSchema = Type.Object(
  {
    entryId: identifierSchema,
    streamId: identifierSchema,
    type: Type.Literal('item'),
    createdAt: Type.String({ minLength: 1, maxLength: 64 }),
    content: itemContentSchema,
    changedRevision: decimalCounterSchema,
  },
  { additionalProperties: false },
);
const liveHeadingEntryStateSchema = Type.Object(
  {
    entryId: identifierSchema,
    streamId: identifierSchema,
    type: Type.Literal('heading'),
    createdAt: Type.String({ minLength: 1, maxLength: 64 }),
    content: headingContentSchema,
    changedRevision: decimalCounterSchema,
  },
  { additionalProperties: false },
);
const liveEntryStateSchema = Type.Union([
  liveItemEntryStateSchema,
  liveHeadingEntryStateSchema,
]);
const syncPullResponseSchema = withMetadata(
  'sync-pull-response',
  Type.Union([
    Type.Object(
      {
        kind: Type.Literal('SNAPSHOT'),
        cursor: cursorSchema,
        entries: Type.Array(liveEntryStateSchema),
        order: Type.Array(identifierSchema, { uniqueItems: true }),
      },
      { additionalProperties: false },
    ),
    Type.Object(
      {
        kind: Type.Literal('DELTA'),
        cursor: cursorSchema,
        changes: Type.Array(
          Type.Union([liveEntryStateSchema, entryTombstoneSchema]),
        ),
        order: Type.Optional(
          Type.Array(identifierSchema, { uniqueItems: true }),
        ),
      },
      { additionalProperties: false },
    ),
  ]),
);

export const onlineCommandSchema = Type.Union([
  Type.Object(
    {
      kind: Type.Literal('create'),
      type: Type.Literal('item'),
      content: itemContentSchema,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal('create'),
      type: Type.Literal('heading'),
      content: headingContentSchema,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal('edit'),
      entryId: identifierSchema,
      type: Type.Literal('item'),
      content: itemContentSchema,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal('edit'),
      entryId: identifierSchema,
      type: Type.Literal('heading'),
      content: headingContentSchema,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    { kind: Type.Literal('delete'), entryId: identifierSchema },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal('reorder'),
      order: Type.Array(identifierSchema, { uniqueItems: true }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal('deleteMany'),
      entryIds: Type.Array(identifierSchema, {
        uniqueItems: true,
        minItems: 1,
      }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    { kind: Type.Literal('undo'), deleteOperationId: identifierSchema },
    { additionalProperties: false },
  ),
]);
export type OnlineCommand = Static<typeof onlineCommandSchema>;
export const onlineMutationRequestSchema = Type.Object(
  {
    operationId: identifierSchema,
    precondition: identifierSchema,
    command: onlineCommandSchema,
  },
  { additionalProperties: false },
);
export type OnlineMutationRequest = Static<typeof onlineMutationRequestSchema>;
export const onlineResolveRequestSchema = Type.Object(
  { operationId: identifierSchema },
  { additionalProperties: false },
);
export const onlineResultSchema = Type.Object(
  {
    operationId: identifierSchema,
    outcome: Type.Union([Type.Literal('applied'), Type.Literal('cancelled')]),
    precondition: identifierSchema,
    undo: Type.Union([
      Type.Null(),
      Type.Object(
        { deleteOperationId: identifierSchema, expiresAt: Type.String() },
        { additionalProperties: false },
      ),
    ]),
  },
  { additionalProperties: false },
);
export type OnlineResult = Static<typeof onlineResultSchema>;
export function isOnlineResult(value: unknown): value is OnlineResult {
  return Value.Check(onlineResultSchema, value);
}
export function isStreamEntriesResponse(
  value: unknown,
): value is StreamEntriesResponse {
  return Value.Check(streamEntriesResponseSchema, value);
}

/**
 * ADR-27: `GET /v1/search?q=` – the query is already trimmed by the client
 * (no leading/trailing whitespace) and matched literally, case-insensitive.
 */
export const searchQuerySchema = Type.String({
  minLength: 1,
  maxLength: CONTRACT_LIMITS.search.queryMaxLength,
  pattern: '^\\S(?:[\\s\\S]*\\S)?$',
});
export const searchRequestSchema = withMetadata(
  'search-request',
  Type.Object({ q: searchQuerySchema }, { additionalProperties: false }),
);
export type SearchRequest = Static<typeof searchRequestSchema>;
const searchHitBase = {
  streamId: identifierSchema,
  streamName: streamNameSchema,
  entryId: identifierSchema,
};
/**
 * One live entry whose text contains the query. The full text is returned
 * (same data as the entries route); the client builds snippet and highlight
 * as plain text segments, never as HTML.
 */
export const searchHitSchema = Type.Union([
  Type.Object(
    {
      ...searchHitBase,
      type: Type.Literal('item'),
      checked: Type.Boolean(),
      text: nonBlankText(CONTRACT_LIMITS.itemText.maxLength),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      ...searchHitBase,
      type: Type.Literal('heading'),
      checked: Type.Null(),
      text: headingTextSchema,
    },
    { additionalProperties: false },
  ),
]);
export type SearchHit = Static<typeof searchHitSchema>;
export const searchResponseSchema = withMetadata(
  'search-response',
  Type.Object(
    {
      hits: Type.Array(searchHitSchema, {
        maxItems: CONTRACT_LIMITS.search.maxHits,
      }),
      /** More live entries matched than `hits` contains. */
      truncated: Type.Boolean(),
    },
    { additionalProperties: false },
  ),
);
export type SearchResponse = Static<typeof searchResponseSchema>;
export function isSearchResponse(value: unknown): value is SearchResponse {
  return Value.Check(searchResponseSchema, value);
}

/**
 * ADR-28: agent token rights. Freely combinable (at least one). Creation is
 * restricted to `AGENT_TOKEN_CREATABLE_SCOPES` until the write phase.
 */
export const AGENT_TOKEN_SCOPES = [
  'read',
  'create',
  'check',
  'edit',
  'delete',
] as const;
export type AgentTokenScope = (typeof AGENT_TOKEN_SCOPES)[number];
/** Phase 1 (ADR-28 „Einführung in Phasen“): only `read` can be created. */
export const AGENT_TOKEN_CREATABLE_SCOPES: readonly AgentTokenScope[] = [
  'read',
];
/** Reserved until its own decision; creation answers 400 (ADR-28 §3). */
export const AGENT_TOKEN_RESERVED_SCOPE = 'streams:manage';
export const AGENT_TOKEN_LIMITS = {
  /** Active = neither revoked nor expired, per account (ADR-28 §6). */
  maxActive: 10,
  /** Upper bound of an explicit stream selection per token. */
  maxStreams: 100,
  /** `dsl_at_` + base64url of 32 random bytes = 50 characters. */
  plaintextPattern: '^dsl_at_[A-Za-z0-9_-]{43}$',
  /** Requests per token and minute, of which mutations (ADR-28 §7). */
  requestsPerMinute: 120,
  mutationsPerMinute: 30,
} as const;

const agentTokenScopeSchema = Type.Union(
  AGENT_TOKEN_SCOPES.map((scope) => Type.Literal(scope)),
);
/** UTC instant as produced by `Date.prototype.toISOString` (string order = time order). */
const isoInstantSchema = Type.String({
  minLength: 20,
  maxLength: 24,
  pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{3})?Z$',
});
const agentTokenIdSchema = Type.String({
  minLength: 5,
  maxLength: 64,
  pattern: '^tok_[A-Za-z0-9_-]+$',
});
export const agentTokenPlaintextSchema = Type.String({
  minLength: 50,
  maxLength: 50,
  pattern: AGENT_TOKEN_LIMITS.plaintextPattern,
});
/**
 * Names follow the stream name rules (ADR-20): 1–80 UTF-16 characters, one
 * line, no surrounding whitespace, stored exactly.
 */
export const agentTokenNameSchema = streamNameSchema;
/**
 * Management view of a token. Never contains the token, its hash or any part
 * of it. `streamIds: null` = all streams of the account, including future
 * ones. Revoked tokens are not listed.
 */
export const agentTokenSummarySchema = Type.Object(
  {
    tokenId: agentTokenIdSchema,
    name: agentTokenNameSchema,
    scopes: Type.Array(agentTokenScopeSchema, {
      minItems: 1,
      maxItems: AGENT_TOKEN_SCOPES.length,
      uniqueItems: true,
    }),
    streamIds: Type.Union([
      Type.Null(),
      Type.Array(identifierSchema, {
        minItems: 1,
        maxItems: AGENT_TOKEN_LIMITS.maxStreams,
        uniqueItems: true,
      }),
    ]),
    createdAt: isoInstantSchema,
    expiresAt: Type.Union([Type.Null(), isoInstantSchema]),
    /** Minute precision, written at most once per minute. */
    lastUsedAt: Type.Union([Type.Null(), isoInstantSchema]),
  },
  { additionalProperties: false },
);
export type AgentTokenSummary = Static<typeof agentTokenSummarySchema>;
export const agentTokenListResponseSchema = withMetadata(
  'agent-token-list-response',
  Type.Object(
    {
      agentTokens: Type.Array(agentTokenSummarySchema),
    },
    { additionalProperties: false },
  ),
);
export type AgentTokenListResponse = Static<
  typeof agentTokenListResponseSchema
>;
/**
 * Creating a token requires the account password again (ADR-28 §6). The
 * wire accepts the reserved scope only so the server can reject it with a
 * clear 400; scopes outside `AGENT_TOKEN_CREATABLE_SCOPES` are rejected too.
 */
export const agentTokenCreateRequestSchema = withMetadata(
  'agent-token-create-request',
  Type.Object(
    {
      name: agentTokenNameSchema,
      scopes: Type.Array(
        Type.Union([
          agentTokenScopeSchema,
          Type.Literal(AGENT_TOKEN_RESERVED_SCOPE),
        ]),
        {
          minItems: 1,
          maxItems: AGENT_TOKEN_SCOPES.length + 1,
          uniqueItems: true,
        },
      ),
      /** `null` = all streams, including streams created later. */
      streamIds: Type.Union([
        Type.Null(),
        Type.Array(identifierSchema, {
          minItems: 1,
          maxItems: AGENT_TOKEN_LIMITS.maxStreams,
          uniqueItems: true,
        }),
      ]),
      /** `null` = no expiry; otherwise a future instant. */
      expiresAt: Type.Union([Type.Null(), isoInstantSchema]),
      password: passwordSchema,
    },
    { additionalProperties: false },
  ),
);
export type AgentTokenCreateRequest = Static<
  typeof agentTokenCreateRequestSchema
>;
/** The only response that ever contains the plaintext token. */
export const agentTokenCreateResponseSchema = withMetadata(
  'agent-token-create-response',
  Type.Object(
    {
      agentToken: agentTokenSummarySchema,
      token: agentTokenPlaintextSchema,
    },
    { additionalProperties: false },
  ),
);
export type AgentTokenCreateResponse = Static<
  typeof agentTokenCreateResponseSchema
>;
export const agentTokenRevokeRequestSchema = withMetadata(
  'agent-token-revoke-request',
  Type.Object({ tokenId: agentTokenIdSchema }, { additionalProperties: false }),
);
export const agentTokenRevokeResponseSchema = withMetadata(
  'agent-token-revoke-response',
  Type.Object(
    { revoked: Type.Literal(true), tokenId: agentTokenIdSchema },
    { additionalProperties: false },
  ),
);
export type AgentTokenRevokeResponse = Static<
  typeof agentTokenRevokeResponseSchema
>;
export const agentTokenRevokeAllResponseSchema = withMetadata(
  'agent-token-revoke-all-response',
  Type.Object(
    { revokedCount: Type.Integer({ minimum: 0 }) },
    { additionalProperties: false },
  ),
);
export type AgentTokenRevokeAllResponse = Static<
  typeof agentTokenRevokeAllResponseSchema
>;
export function isAgentTokenListResponse(
  value: unknown,
): value is AgentTokenListResponse {
  return Value.Check(agentTokenListResponseSchema, value);
}
export function isAgentTokenCreateResponse(
  value: unknown,
): value is AgentTokenCreateResponse {
  return Value.Check(agentTokenCreateResponseSchema, value);
}
export function isAgentTokenRevokeResponse(
  value: unknown,
): value is AgentTokenRevokeResponse {
  return Value.Check(agentTokenRevokeResponseSchema, value);
}
export function isAgentTokenRevokeAllResponse(
  value: unknown,
): value is AgentTokenRevokeAllResponse {
  return Value.Check(agentTokenRevokeAllResponseSchema, value);
}
/**
 * `GET /v1/agent/whoami`: the calling token's identity and rights, never the
 * token or its hash. `streamIds: null` = all streams. Otherwise only the
 * selected streams the agent can still read, filtered like
 * `GET /v1/agent/streams` (deleted streams and lost memberships are omitted);
 * the list may therefore be empty.
 */
export const agentWhoamiResponseSchema = withMetadata(
  'agent-whoami-response',
  Type.Object(
    {
      tokenId: agentTokenIdSchema,
      name: agentTokenNameSchema,
      scopes: agentTokenSummarySchema.properties.scopes,
      streamIds: Type.Union([
        Type.Null(),
        Type.Array(identifierSchema, {
          maxItems: AGENT_TOKEN_LIMITS.maxStreams,
          uniqueItems: true,
        }),
      ]),
      expiresAt: Type.Union([Type.Null(), isoInstantSchema]),
    },
    { additionalProperties: false },
  ),
);
export type AgentWhoamiResponse = Static<typeof agentWhoamiResponseSchema>;

export type RouteId =
  | 'health'
  | 'auth.register'
  | 'auth.login'
  | 'auth.session'
  | 'auth.logout'
  | 'auth.password-reset'
  | 'streams.list'
  | 'streams.create'
  | 'streams.rename'
  | 'streams.delete'
  | 'streams.entries'
  | 'streams.mutate'
  | 'streams.resolve'
  | 'links.preview'
  | 'search.entries'
  | 'agentTokens.list'
  | 'agentTokens.create'
  | 'agentTokens.revoke'
  | 'agentTokens.revokeAll'
  | 'agent.whoami'
  | 'agent.streams'
  | 'agent.entries'
  | 'agent.search'
  | 'sync.push'
  | 'sync.pull';

export interface RouteContract<Id extends RouteId = RouteId> {
  readonly id: Id;
  readonly implementationStatus: 'implemented' | 'contract-only';
  readonly method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  readonly path: string;
  readonly requestSchema: TSchema;
  readonly responseSchema: TSchema;
  readonly errorResponseSchema: typeof apiErrorSchema;
}

/** ADR-25: preview metadata for one http(s) URL, fetched by the Pi. */
export const linkPreviewRequestSchema = withMetadata(
  'link-preview-request',
  Type.Object(
    {
      url: Type.String({
        minLength: 8,
        maxLength: 2048,
        pattern: '^https?://',
      }),
    },
    { additionalProperties: false },
  ),
);
export type LinkPreviewRequest = Static<typeof linkPreviewRequestSchema>;
const nullableText = (maxLength: number) =>
  Type.Union([Type.String({ maxLength }), Type.Null()]);
export const linkPreviewResponseSchema = withMetadata(
  'link-preview-response',
  Type.Object(
    {
      url: Type.String({ maxLength: 2048 }),
      title: nullableText(200),
      description: nullableText(300),
      siteName: nullableText(80),
      image: Type.Union([
        Type.Object(
          {
            id: Type.String({ pattern: '^[0-9a-f]{32}$' }),
            kind: Type.Union([Type.Literal('photo'), Type.Literal('icon')]),
            width: Type.Integer({ minimum: 0 }),
            height: Type.Integer({ minimum: 0 }),
          },
          { additionalProperties: false },
        ),
        Type.Null(),
      ]),
    },
    { additionalProperties: false },
  ),
);
export type LinkPreviewResponse = Static<typeof linkPreviewResponseSchema>;

/**
 * This registry is a schema catalogue, not route registration. Each entry
 * states its implementation status; historical sync routes remain contract-only.
 */
export const routeContracts = [
  {
    id: 'streams.mutate',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/streams/:streamId/mutations',
    requestSchema: onlineMutationRequestSchema,
    responseSchema: onlineResultSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'streams.resolve',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/streams/:streamId/mutations/resolve',
    requestSchema: onlineResolveRequestSchema,
    responseSchema: onlineResultSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'health',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/health',
    requestSchema: withMetadata('health-request', emptyObjectSchema),
    responseSchema: healthResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'auth.register',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/auth/register',
    requestSchema: registerRequestSchema,
    responseSchema: registerResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'auth.login',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/auth/login',
    requestSchema: loginRequestSchema,
    responseSchema: authResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'auth.session',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/auth/session',
    requestSchema: withMetadata('auth-session-request', emptyObjectSchema),
    responseSchema: authResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'auth.logout',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/auth/logout',
    requestSchema: withMetadata('auth-logout-request', emptyObjectSchema),
    responseSchema: withMetadata(
      'auth-logout-response',
      Type.Object(
        { loggedOut: Type.Literal(true) },
        { additionalProperties: false },
      ),
    ),
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'auth.password-reset',
    implementationStatus: 'contract-only',
    method: 'POST',
    path: '/v1/operations/accounts/:accountId/password-reset',
    requestSchema: passwordResetRequestSchema,
    responseSchema: passwordResetResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'streams.list',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/streams',
    requestSchema: withMetadata('streams-list-request', emptyObjectSchema),
    responseSchema: streamsListResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'streams.create',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/streams',
    requestSchema: streamCreateRequestSchema,
    responseSchema: streamCreateResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'streams.rename',
    implementationStatus: 'implemented',
    method: 'PATCH',
    path: '/v1/streams/:streamId',
    requestSchema: streamRenameRequestSchema,
    responseSchema: streamRenameResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'streams.delete',
    implementationStatus: 'implemented',
    method: 'DELETE',
    path: '/v1/streams/:streamId',
    requestSchema: streamDeleteRequestSchema,
    responseSchema: streamDeleteResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'streams.entries',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/streams/:streamId/entries',
    requestSchema: withMetadata(
      'stream-entries-request',
      Type.Object(
        { streamId: identifierSchema },
        { additionalProperties: false },
      ),
    ),
    responseSchema: streamEntriesResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'links.preview',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/link-preview',
    requestSchema: linkPreviewRequestSchema,
    responseSchema: linkPreviewResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'search.entries',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/search',
    requestSchema: searchRequestSchema,
    responseSchema: searchResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'agentTokens.list',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/account/agent-tokens',
    requestSchema: withMetadata('agent-token-list-request', emptyObjectSchema),
    responseSchema: agentTokenListResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'agentTokens.create',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/account/agent-tokens',
    requestSchema: agentTokenCreateRequestSchema,
    responseSchema: agentTokenCreateResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'agentTokens.revoke',
    implementationStatus: 'implemented',
    method: 'DELETE',
    path: '/v1/account/agent-tokens/:tokenId',
    requestSchema: agentTokenRevokeRequestSchema,
    responseSchema: agentTokenRevokeResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'agentTokens.revokeAll',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/account/agent-tokens/revoke-all',
    requestSchema: withMetadata(
      'agent-token-revoke-all-request',
      emptyObjectSchema,
    ),
    responseSchema: agentTokenRevokeAllResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'agent.whoami',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/agent/whoami',
    requestSchema: withMetadata('agent-whoami-request', emptyObjectSchema),
    responseSchema: agentWhoamiResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'agent.streams',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/agent/streams',
    requestSchema: withMetadata('agent-streams-request', emptyObjectSchema),
    responseSchema: streamsListResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'agent.entries',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/agent/streams/:streamId/entries',
    requestSchema: withMetadata(
      'agent-entries-request',
      Type.Object(
        { streamId: identifierSchema },
        { additionalProperties: false },
      ),
    ),
    responseSchema: streamEntriesResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'agent.search',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/agent/search',
    requestSchema: searchRequestSchema,
    responseSchema: searchResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'sync.push',
    implementationStatus: 'contract-only',
    method: 'POST',
    path: '/v1/sync/push',
    requestSchema: syncEnvelopeSchema,
    responseSchema: syncPushResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'sync.pull',
    implementationStatus: 'contract-only',
    method: 'POST',
    path: '/v1/sync/pull',
    requestSchema: syncPullRequestSchema,
    responseSchema: syncPullResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
] as const satisfies readonly RouteContract[];

export type ContractExample = {
  readonly validRequest: unknown;
  readonly invalidRequest: unknown;
  readonly validResponse: unknown;
};

const exampleAgentToken = {
  tokenId: 'tok_example',
  name: 'Hermann',
  scopes: ['read'],
  streamIds: ['stream-1'],
  createdAt: '2030-01-01T00:00:00.000Z',
  expiresAt: '2030-07-01T00:00:00.000Z',
  lastUsedAt: '2030-01-02T08:15:00.000Z',
} as const satisfies AgentTokenSummary;

/**
 * Executable examples are intentionally synthetic. They document validation
 * boundaries; they do not assert that contract-only routes are available.
 */
export const contractExamples = {
  'streams.mutate': {
    validRequest: {
      operationId: 'op-1',
      precondition: 'version-1',
      command: {
        kind: 'create',
        type: 'item',
        content: { text: 'Example', checked: false },
      },
    },
    invalidRequest: {
      operationId: 'op-1',
      command: { kind: 'create', type: 'item', content: { text: 'Example' } },
    },
    validResponse: {
      operationId: 'op-1',
      outcome: 'applied',
      precondition: 'version-2',
      undo: null,
    },
  },
  'streams.resolve': {
    validRequest: { operationId: 'op-1' },
    invalidRequest: { operationId: '' },
    validResponse: {
      operationId: 'op-1',
      outcome: 'cancelled',
      precondition: 'version-1',
      undo: null,
    },
  },
  health: {
    validRequest: {},
    invalidRequest: { unexpected: true },
    validResponse: { status: 'ok' },
  },
  'auth.register': {
    validRequest: { username: 'Name-01', password: ' ' },
    invalidRequest: { username: 'no space', password: ' ' },
    validResponse: {
      accountId: 'account-1',
      defaultStreamId: 'stream-1',
      authenticationGeneration: '1',
    },
  },
  'auth.login': {
    validRequest: { username: 'Name-01', password: ' ' },
    invalidRequest: { username: 'ab', password: ' ' },
    validResponse: {
      accountId: 'account-1',
      defaultStreamId: 'stream-1',
      authenticationGeneration: '1',
      sessionExpiresAt: '2030-01-01T00:00:00Z',
    },
  },
  'auth.session': {
    validRequest: {},
    invalidRequest: { token: 'not-a-contract-field' },
    validResponse: {
      accountId: 'account-1',
      defaultStreamId: 'stream-1',
      authenticationGeneration: '1',
      sessionExpiresAt: '2030-01-01T00:00:00Z',
    },
  },
  'auth.logout': {
    validRequest: {},
    invalidRequest: { token: 'not-a-contract-field' },
    validResponse: { loggedOut: true },
  },
  'auth.password-reset': {
    validRequest: { accountId: 'account-1', password: ' ' },
    invalidRequest: { accountId: 'account-1', password: '' },
    validResponse: { accountId: 'account-1', authenticationGeneration: '1' },
  },
  'streams.list': {
    validRequest: {},
    invalidRequest: { page: 1 },
    validResponse: {
      streams: [
        {
          streamId: 'stream-1',
          name: 'Standardstream',
          createdAt: '2030-01-01T00:00:00Z',
          role: 'owner',
          revision: '0',
          orderRevision: '0',
        },
      ],
    },
  },
  'streams.create': {
    validRequest: { name: 'Filme & Serien' },
    invalidRequest: { name: ' ' },
    validResponse: {
      stream: {
        streamId: 'stream-2',
        name: 'Filme & Serien',
        createdAt: '2030-01-01T00:00:00Z',
        role: 'owner',
        revision: '0',
        orderRevision: '0',
      },
    },
  },
  'streams.rename': {
    validRequest: { streamId: 'stream-2', name: 'Einkauf' },
    invalidRequest: { streamId: 'stream-2', name: 'Einkauf ' },
    validResponse: {
      stream: {
        streamId: 'stream-2',
        name: 'Einkauf',
        createdAt: '2030-01-01T00:00:00Z',
        role: 'owner',
        revision: '0',
        orderRevision: '0',
      },
    },
  },
  'streams.delete': {
    validRequest: { streamId: 'stream-2', precondition: 'version-1' },
    invalidRequest: { streamId: 'stream-2' },
    validResponse: { deleted: true, streamId: 'stream-2' },
  },
  'streams.entries': {
    validRequest: { streamId: 'stream-1' },
    invalidRequest: { streamId: '' },
    validResponse: {
      precondition: 'version-1',
      revision: '0',
      orderRevision: '0',
      order: [],
      entries: [],
    },
  },
  'links.preview': {
    validRequest: { url: 'https://example.com/article' },
    invalidRequest: { url: 'javascript:alert(1)' },
    validResponse: {
      url: 'https://example.com/article',
      title: 'Example',
      description: null,
      siteName: 'Example',
      image: {
        id: '0123456789abcdef0123456789abcdef',
        kind: 'photo',
        width: 1200,
        height: 630,
      },
    },
  },
  'search.entries': {
    validRequest: { q: 'Äpfel' },
    invalidRequest: { q: ' Äpfel' },
    validResponse: {
      hits: [
        {
          streamId: 'stream-1',
          streamName: 'Einkauf',
          entryId: 'entry-1',
          type: 'item',
          checked: false,
          text: 'Grüne äpfel und Birnen',
        },
        {
          streamId: 'stream-2',
          streamName: 'Garten',
          entryId: 'entry-2',
          type: 'heading',
          checked: null,
          text: 'Äpfel ernten',
        },
      ],
      truncated: false,
    },
  },
  'agentTokens.list': {
    validRequest: {},
    invalidRequest: { includeRevoked: true },
    validResponse: { agentTokens: [exampleAgentToken] },
  },
  'agentTokens.create': {
    validRequest: {
      name: 'Hermann',
      scopes: ['read'],
      streamIds: ['stream-1'],
      expiresAt: '2030-07-01T00:00:00.000Z',
      password: ' ',
    },
    invalidRequest: {
      name: 'Hermann',
      scopes: [],
      streamIds: null,
      expiresAt: null,
      password: ' ',
    },
    validResponse: {
      agentToken: exampleAgentToken,
      // Synthetic, never a real token (ADR-28 §7: no tokens in fixtures).
      token: `dsl_at_${'x'.repeat(43)}`,
    },
  },
  'agentTokens.revoke': {
    validRequest: { tokenId: 'tok_example' },
    invalidRequest: { tokenId: 'not-a-token-id' },
    validResponse: { revoked: true, tokenId: 'tok_example' },
  },
  'agentTokens.revokeAll': {
    validRequest: {},
    invalidRequest: { password: ' ' },
    validResponse: { revokedCount: 2 },
  },
  'agent.whoami': {
    validRequest: {},
    invalidRequest: { tokenId: 'tok_example' },
    validResponse: {
      tokenId: 'tok_example',
      name: 'Hermann',
      scopes: ['read'],
      streamIds: null,
      expiresAt: null,
    },
  },
  'agent.streams': {
    validRequest: {},
    invalidRequest: { all: true },
    validResponse: {
      streams: [
        {
          streamId: 'stream-1',
          name: 'Einkauf',
          createdAt: '2030-01-01T00:00:00Z',
          role: 'owner',
          revision: '0',
          orderRevision: '0',
        },
      ],
    },
  },
  'agent.entries': {
    validRequest: { streamId: 'stream-1' },
    invalidRequest: { streamId: '../stream-1' },
    validResponse: {
      precondition: 'version-1',
      revision: '0',
      orderRevision: '0',
      order: [],
      entries: [],
    },
  },
  'agent.search': {
    validRequest: { q: 'Milch' },
    invalidRequest: { q: '' },
    validResponse: { hits: [], truncated: false },
  },
  'sync.push': {
    validRequest: {
      protocolVersion: '1',
      serverEpoch: 'epoch-1',
      streamId: 'stream-1',
      writerOrigin: 'writer-1',
      envelopeNumber: '1',
      commands: [
        {
          kind: 'CREATE',
          entry: {
            entryId: 'entry-1',
            streamId: 'stream-1',
            type: 'item',
            createdAt: '2030-01-01T00:00:00Z',
            content: { text: 'example', checked: false },
          },
        },
      ],
    },
    invalidRequest: {
      protocolVersion: '1',
      serverEpoch: 'epoch-1',
      streamId: 'stream-1',
      writerOrigin: 'writer-1',
      envelopeNumber: 1,
      commands: [],
    },
    validResponse: {
      receipt: { envelopeNumber: '1', revision: '1', outcome: 'APPLIED' },
      cursor: { epoch: 'epoch-1', revision: '1' },
    },
  },
  'sync.pull': {
    validRequest: {
      streamId: 'stream-1',
      cursor: { epoch: 'epoch-1', revision: '1' },
    },
    invalidRequest: {
      streamId: 'stream-1',
      cursor: { epoch: 'epoch-1', revision: 1 },
    },
    validResponse: {
      kind: 'SNAPSHOT',
      cursor: { epoch: 'epoch-1', revision: '1' },
      entries: [],
      order: [],
    },
  },
} as const satisfies Record<RouteId, ContractExample>;

export const errorExamples = {
  valid: {
    invalidRequest: {
      error: {
        code: 'INVALID_REQUEST',
        message: 'Request does not match contract.',
      },
    },
    unauthenticated: {
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Authentication is required.',
      },
    },
    forbidden: {
      error: { code: 'FORBIDDEN', message: 'Stream access is not permitted.' },
    },
    protocolGap: {
      error: {
        code: 'PROTOCOL_GAP',
        message: 'Envelope number is not contiguous.',
      },
    },
    digestConflict: {
      error: {
        code: 'DIGEST_CONFLICT',
        message: 'Retried envelope differs from the stored payload.',
      },
    },
    epochMismatch: {
      error: {
        code: 'EPOCH_MISMATCH',
        message: 'A fresh snapshot is required.',
      },
    },
    conflict: {
      error: { code: 'CONFLICT', message: 'The requested state conflicts.' },
    },
    rateLimited: {
      error: { code: 'RATE_LIMITED', message: 'Too many requests.' },
    },
    internalError: {
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' },
    },
  },
  invalid: {
    unknownCode: {
      error: { code: 'UNKNOWN_CODE', message: 'Not a declared error code.' },
    },
    missingMessage: { error: { code: 'INVALID_REQUEST' } },
    extraErrorField: {
      error: {
        code: 'INVALID_REQUEST',
        message: 'Request does not match contract.',
        retryAfterSeconds: 30,
      },
    },
    extraEnvelopeField: {
      error: {
        code: 'INVALID_REQUEST',
        message: 'Request does not match contract.',
      },
      requestId: 'request-1',
    },
  },
} as const satisfies {
  readonly valid: Record<string, ApiError>;
  readonly invalid: Record<string, unknown>;
};
