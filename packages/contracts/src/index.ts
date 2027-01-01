import { Type, type Static, type TSchema } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import {
  DUE_DATE_PATTERN,
  DUE_INSTANT_PATTERN,
  DUE_ZONE_MAX_LENGTH,
  DUE_ZONE_PATTERN,
  type Due,
} from './due.js';
import {
  PRICE_CURRENCIES,
  PRICE_MAX_AMOUNT_MINOR,
  type Price,
} from './price.js';
import { REMINDER_BOUNDS, type Remind } from './reminder.js';
import {
  PUSH_AUTH_PATTERN,
  PUSH_ENDPOINT_MAX_LENGTH,
  PUSH_P256DH_PATTERN,
  VAPID_PUBLIC_KEY_PATTERN,
} from './push.js';
import {
  STREAM_ICON_COLORS,
  STREAM_ICON_EMOJI_MAX_LENGTH,
} from './stream-icon.js';
import { SUPPORTED_LANGUAGES } from './language.js';

export * from './due.js';
export * from './markdown.js';
export * from './price.js';
export * from './due-text.js';
export * from './reminder.js';
export * from './push.js';
export * from './stream-icon.js';
export * from './language.js';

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

/**
 * #202: whole minor units (cents) plus currency, never a float. The currency
 * list lives in `price.ts` only.
 */
export const priceSchema = Type.Object(
  {
    amountMinor: Type.Integer({ minimum: 0, maximum: PRICE_MAX_AMOUNT_MINOR }),
    currency: Type.Union(PRICE_CURRENCIES.map((code) => Type.Literal(code))),
  },
  { additionalProperties: false },
);

/**
 * #125 (ADR-32, E1 = B): exactly one of two shapes – a pure calendar day, or
 * a UTC instant (seconds always 00) plus the IANA zone it was entered in.
 * Both are closed objects with disjoint required keys, so the union accepts
 * a value under exactly one branch (`anyOf` here behaves as `oneOf`). The
 * patterns bound the form; calendar days and zone names are checked by
 * `isValidDue` in the shared write path.
 */
export const dueSchema = Type.Union([
  Type.Object(
    { date: Type.String({ pattern: DUE_DATE_PATTERN }) },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      at: Type.String({ pattern: DUE_INSTANT_PATTERN }),
      zone: Type.String({
        minLength: 1,
        maxLength: DUE_ZONE_MAX_LENGTH,
        pattern: DUE_ZONE_PATTERN,
      }),
    },
    { additionalProperties: false },
  ),
]);

const reminderZoneSchema = Type.String({
  minLength: 1,
  maxLength: DUE_ZONE_MAX_LENGTH,
  pattern: DUE_ZONE_PATTERN,
});
const remindBeforeVariant = <Unit extends keyof typeof REMINDER_BOUNDS>(
  unit: Unit,
) =>
  Type.Object(
    {
      value: Type.Integer({
        minimum: REMINDER_BOUNDS[unit].min,
        maximum: REMINDER_BOUNDS[unit].max,
      }),
      unit: Type.Literal(unit),
    },
    { additionalProperties: false },
  );
/**
 * #262 (ADR-33 §1): the span before the due as a union of three closed
 * shapes, so AJV checks the per-unit bounds itself (minutes 0–999, hours
 * 1–999, days 1–365). Disjoint `unit` literals make `anyOf` act as `oneOf`.
 */
export const remindBeforeSchema = Type.Union([
  remindBeforeVariant('minutes'),
  remindBeforeVariant('hours'),
  remindBeforeVariant('days'),
]);
/**
 * `content.remind` and the value of a personal reminder: span plus the IANA
 * zone of the device that set it (reference zone of a calendar-day due). A
 * known zone is checked by `isValidRemind` in the write path.
 */
export const remindSchema = Type.Object(
  { before: remindBeforeSchema, zone: reminderZoneSchema },
  { additionalProperties: false },
);

/**
 * Item content is written as one unit: text, checkmark, the optional price,
 * due date and shared reminder share one precondition. A missing
 * `price`/`due`/`remind` means none (an edit without it removes it);
 * headings never carry any; `remind` requires `due` (checked in the write
 * path, ADR-33 §1).
 */
const itemContentSchema = Type.Object(
  {
    text: nonBlankText(CONTRACT_LIMITS.itemText.maxLength),
    checked: Type.Boolean(),
    price: Type.Optional(priceSchema),
    due: Type.Optional(dueSchema),
    remind: Type.Optional(remindSchema),
  },
  { additionalProperties: false },
);

/** The optional extras of an item besides text and checkmark. */
export interface ItemExtras {
  price?: Price;
  due?: Due;
  remind?: Remind;
}
/**
 * Copies every optional extra of read item content (#125, ADR-32 §4; #262,
 * ADR-33 §1). Each place that rebuilds content field by field spreads this,
 * so a tick or a text change never drops the price, the due date or the
 * shared reminder silently.
 */
export function itemExtrasOf(content: {
  readonly price?: Price | undefined;
  readonly due?: Due | undefined;
  readonly remind?: Remind | undefined;
}): ItemExtras {
  return {
    ...(content.price ? { price: content.price } : {}),
    ...(content.due ? { due: content.due } : {}),
    // A reminder only exists with a due (ADR-33 §1): removing the due
    // removes the shared reminder in the same write.
    ...(content.due && content.remind ? { remind: content.remind } : {}),
  };
}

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
/** UTC instant as produced by `Date.prototype.toISOString` (string order = time order). */
const isoInstantSchema = Type.String({
  minLength: 20,
  maxLength: 24,
  pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{3})?Z$',
});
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
    /**
     * #283 part 1: max(createdAt, newest non-deleted entry's createdAt of
     * any member); an empty stream equals `createdAt`. Drives the overview
     * order only; never written by the client.
     */
    lastActivityAt: isoInstantSchema,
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
/**
 * #283 part 1: overview order — activity desc, then stream createdAt desc,
 * then streamId asc for a fully deterministic, stable tie-break. Callers
 * with a cached `StreamSummary` from before this field existed must fall
 * back `lastActivityAt` to `createdAt` themselves before comparing.
 */
export function compareStreamsByActivity(
  a: Pick<StreamSummary, 'streamId' | 'createdAt' | 'lastActivityAt'>,
  b: Pick<StreamSummary, 'streamId' | 'createdAt' | 'lastActivityAt'>,
): number {
  if (a.lastActivityAt !== b.lastActivityAt)
    return a.lastActivityAt < b.lastActivityAt ? 1 : -1;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  return a.streamId < b.streamId ? -1 : a.streamId > b.streamId ? 1 : 0;
}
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

// Each command variant is named once so the scoped request (ADR-30 Phase 2)
// can pair it with its precondition; the union below is unchanged.
const createItemCommandSchema = Type.Object(
  {
    kind: Type.Literal('create'),
    type: Type.Literal('item'),
    content: itemContentSchema,
  },
  { additionalProperties: false },
);
const createHeadingCommandSchema = Type.Object(
  {
    kind: Type.Literal('create'),
    type: Type.Literal('heading'),
    content: headingContentSchema,
  },
  { additionalProperties: false },
);
const editItemCommandSchema = Type.Object(
  {
    kind: Type.Literal('edit'),
    entryId: identifierSchema,
    type: Type.Literal('item'),
    content: itemContentSchema,
  },
  { additionalProperties: false },
);
const editHeadingCommandSchema = Type.Object(
  {
    kind: Type.Literal('edit'),
    entryId: identifierSchema,
    type: Type.Literal('heading'),
    content: headingContentSchema,
  },
  { additionalProperties: false },
);
const deleteCommandSchema = Type.Object(
  { kind: Type.Literal('delete'), entryId: identifierSchema },
  { additionalProperties: false },
);
const reorderCommandSchema = Type.Object(
  {
    kind: Type.Literal('reorder'),
    order: Type.Array(identifierSchema, { uniqueItems: true }),
  },
  { additionalProperties: false },
);
const deleteManyCommandSchema = Type.Object(
  {
    kind: Type.Literal('deleteMany'),
    entryIds: Type.Array(identifierSchema, {
      uniqueItems: true,
      minItems: 1,
    }),
  },
  { additionalProperties: false },
);
const undoCommandSchema = Type.Object(
  { kind: Type.Literal('undo'), deleteOperationId: identifierSchema },
  { additionalProperties: false },
);
export const onlineCommandSchema = Type.Union([
  createItemCommandSchema,
  createHeadingCommandSchema,
  editItemCommandSchema,
  editHeadingCommandSchema,
  deleteCommandSchema,
  reorderCommandSchema,
  deleteManyCommandSchema,
  undoCommandSchema,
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
 * ADR-30 §4 Phase 2: opt-in routes with a narrower conflict scope. The
 * classic schemas above stay byte-identical; these are separate. Tokens are
 * opaque: the process epoch changes on every writer start, an entry token
 * also covers the entry's last change, the order token the order revision.
 */
const scopedTokenSchema = identifierSchema;
const entryPreconditionsSchema = Type.Record(
  Type.String({ pattern: '^[A-Za-z0-9_-]+$' }),
  scopedTokenSchema,
  { additionalProperties: false },
);
export const scopedStreamEntriesResponseSchema = withMetadata(
  'scoped-stream-entries-response',
  Type.Object(
    {
      revision: decimalCounterSchema,
      precondition: identifierSchema,
      orderRevision: decimalCounterSchema,
      order: Type.Array(identifierSchema, { uniqueItems: true }),
      entries: Type.Array(entrySchema),
      epoch: scopedTokenSchema,
      orderPrecondition: scopedTokenSchema,
      /** Exactly the IDs of `order`, each with its entry token. */
      entryPreconditions: entryPreconditionsSchema,
    },
    { additionalProperties: false },
  ),
);
export type ScopedStreamEntriesResponse = Static<
  typeof scopedStreamEntriesResponseSchema
>;
export const scopedEpochPreconditionSchema = Type.Object(
  { scope: Type.Literal('epoch'), epoch: scopedTokenSchema },
  { additionalProperties: false },
);
export const scopedEntriesPreconditionSchema = Type.Object(
  {
    scope: Type.Literal('entries'),
    entries: Type.Record(
      Type.String({ pattern: '^[A-Za-z0-9_-]+$' }),
      scopedTokenSchema,
      {
        minProperties: 1,
        maxProperties: CONTRACT_LIMITS.batch.maxItems,
        additionalProperties: false,
      },
    ),
  },
  { additionalProperties: false },
);
export const scopedOrderPreconditionSchema = Type.Object(
  { scope: Type.Literal('order'), order: scopedTokenSchema },
  { additionalProperties: false },
);
/**
 * The precondition must fit the command (otherwise 400): `create`/`undo`
 * carry the epoch, `edit`/`delete`/`deleteMany` the tokens of exactly the
 * affected entries (see `scopedPreconditionFitsCommand`), `reorder` the
 * order token.
 */
export const scopedOnlineMutationRequestSchema = withMetadata(
  'scoped-online-mutation-request',
  Type.Union([
    Type.Object(
      {
        operationId: identifierSchema,
        precondition: scopedEpochPreconditionSchema,
        command: Type.Union([
          createItemCommandSchema,
          createHeadingCommandSchema,
          undoCommandSchema,
        ]),
      },
      { additionalProperties: false },
    ),
    Type.Object(
      {
        operationId: identifierSchema,
        precondition: scopedEntriesPreconditionSchema,
        command: Type.Union([
          editItemCommandSchema,
          editHeadingCommandSchema,
          deleteCommandSchema,
          deleteManyCommandSchema,
        ]),
      },
      { additionalProperties: false },
    ),
    Type.Object(
      {
        operationId: identifierSchema,
        precondition: scopedOrderPreconditionSchema,
        command: reorderCommandSchema,
      },
      { additionalProperties: false },
    ),
  ]),
);
export type ScopedOnlineMutationRequest = Static<
  typeof scopedOnlineMutationRequestSchema
>;
/** IDs whose entry tokens an entries-scoped command must carry. */
export function scopedAffectedEntryIds(
  command: OnlineCommand,
): readonly string[] | null {
  if (command.kind === 'edit' || command.kind === 'delete')
    return [command.entryId];
  if (command.kind === 'deleteMany') return command.entryIds;
  return null;
}
/**
 * The schema pairs scope and command kind; this adds what JSON Schema
 * cannot say: the token keys are exactly the affected entry IDs.
 */
export function scopedPreconditionFitsCommand(
  request: ScopedOnlineMutationRequest,
): boolean {
  const { precondition, command } = request;
  if (precondition.scope !== 'entries') return true;
  const ids = scopedAffectedEntryIds(command);
  const keys = Object.keys(precondition.entries);
  return (
    !!ids &&
    keys.length === ids.length &&
    ids.every((id) => Object.hasOwn(precondition.entries, id))
  );
}
export function isScopedOnlineMutationRequest(
  value: unknown,
): value is ScopedOnlineMutationRequest {
  return (
    Value.Check(scopedOnlineMutationRequestSchema, value) &&
    scopedPreconditionFitsCommand(value)
  );
}
export function isScopedStreamEntriesResponse(
  value: unknown,
): value is ScopedStreamEntriesResponse {
  if (!Value.Check(scopedStreamEntriesResponseSchema, value)) return false;
  const keys = Object.keys(value.entryPreconditions);
  return (
    keys.length === value.order.length &&
    value.order.every((id) => Object.hasOwn(value.entryPreconditions, id))
  );
}

/**
 * #232: who added each entry, only on explicit request
 * (`GET scoped-entries?include=creators`). Without the parameter the answer
 * stays a `ScopedStreamEntriesResponse` byte for byte: cached PWAs check it
 * strictly. No account IDs: `self` marks entries of the signed-in account
 * (also those its agent tokens created), `name` is the creator's username,
 * kept after the creator left the stream.
 */
export const SCOPED_ENTRIES_INCLUDE_CREATORS = 'creators';
export const scopedEntriesQuerySchema = withMetadata(
  'scoped-stream-entries-query',
  Type.Object(
    { include: Type.Optional(Type.Literal(SCOPED_ENTRIES_INCLUDE_CREATORS)) },
    { additionalProperties: false },
  ),
);
export const entryCreatorSchema = Type.Object(
  { self: Type.Boolean(), name: usernameSchema },
  { additionalProperties: false },
);
export type EntryCreator = Static<typeof entryCreatorSchema>;
export const attributedStreamEntriesResponseSchema = withMetadata(
  'attributed-stream-entries-response',
  Type.Object(
    {
      ...scopedStreamEntriesResponseSchema.properties,
      /** Exactly the IDs of `order`, each with its creator. */
      creators: Type.Record(
        Type.String({ pattern: '^[A-Za-z0-9_-]+$' }),
        entryCreatorSchema,
        { additionalProperties: false },
      ),
    },
    { additionalProperties: false },
  ),
);
export type AttributedStreamEntriesResponse = Static<
  typeof attributedStreamEntriesResponseSchema
>;
export function isAttributedStreamEntriesResponse(
  value: unknown,
): value is AttributedStreamEntriesResponse {
  if (!Value.Check(attributedStreamEntriesResponseSchema, value)) return false;
  const tokens = Object.keys(value.entryPreconditions);
  const creators = Object.keys(value.creators);
  return (
    tokens.length === value.order.length &&
    creators.length === value.order.length &&
    value.order.every(
      (id) =>
        Object.hasOwn(value.entryPreconditions, id) &&
        Object.hasOwn(value.creators, id),
    )
  );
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
/**
 * ADR-40 §2: `GET /v1/search` of the app additionally takes `archive`.
 * Without it the search covers every stream; `agent.search` keeps
 * `searchRequestSchema` unchanged.
 */
export const searchArchiveModeSchema = Type.Union([
  Type.Literal('exclude'),
  Type.Literal('only'),
]);
export type SearchArchiveMode = Static<typeof searchArchiveModeSchema>;
export const entrySearchRequestSchema = withMetadata(
  'entry-search-request',
  Type.Object(
    {
      q: searchQuerySchema,
      archive: Type.Optional(searchArchiveModeSchema),
    },
    { additionalProperties: false },
  ),
);
export type EntrySearchRequest = Static<typeof entrySearchRequestSchema>;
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
 * ADR-28: agent token rights. Freely combinable (at least one). Since Phase 2
 * every scope can be created; `delete` needs the acknowledged warning
 * (`deleteAcknowledged: true`, ADR-28 §5 Variante A).
 */
export const AGENT_TOKEN_SCOPES = [
  'read',
  'create',
  'check',
  'edit',
  'delete',
  'images',
] as const;
export type AgentTokenScope = (typeof AGENT_TOKEN_SCOPES)[number];
/**
 * Scopes that are only valid together with another one: `images` requires
 * `read` (ADR-31 §5, #382). Creating such a token without it answers 400.
 */
export const AGENT_TOKEN_SCOPE_REQUIREMENTS: Readonly<
  Partial<Record<AgentTokenScope, AgentTokenScope>>
> = { images: 'read' };
/** Phase 2 (ADR-28 „Einführung in Phasen“): all scopes can be created. */
export const AGENT_TOKEN_CREATABLE_SCOPES: readonly AgentTokenScope[] = [
  ...AGENT_TOKEN_SCOPES,
];
/** Scopes that allow at least one mutation (ADR-28 §3). */
export const AGENT_TOKEN_WRITE_SCOPES: readonly AgentTokenScope[] = [
  'create',
  'check',
  'edit',
  'delete',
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
 * of it. `streamIds: null` = all streams the account is a member of (own and
 * accepted shared ones, ADR-30 §7), including future ones. A selection is
 * stored unchanged; it only takes effect for memberships that began no later
 * than the token was created. Revoked tokens are not listed.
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
 * `delete` additionally requires `deleteAcknowledged: true`: the user
 * confirmed that agent deletions can only be undone by the agent itself
 * within 5 s and otherwise only by a backup restore (ADR-28 §5); without it
 * the server answers 400.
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
      /** `null` = all streams the account is a member of, including later ones. */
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
      /** Required as `true` when `scopes` contains `delete`. */
      deleteAcknowledged: Type.Optional(Type.Boolean()),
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
 * token or its hash. `streamIds: null` = all streams the account is a member
 * of (own and accepted shared ones, ADR-30 §7). Otherwise only the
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
/**
 * `GET /v1/agent/streams/:streamId/state` (ADR-28 §3 „Schreiben ohne read“):
 * the current precondition and the live entries in stream order, with ID
 * and type only – no text, checkmark or timestamp. Enough to address
 * `create`, `delete` and `reorder` without the `read` scope.
 */
export const agentStreamStateResponseSchema = withMetadata(
  'agent-stream-state-response',
  Type.Object(
    {
      precondition: identifierSchema,
      entries: Type.Array(
        Type.Object(
          {
            entryId: identifierSchema,
            type: Type.Union([Type.Literal('item'), Type.Literal('heading')]),
          },
          { additionalProperties: false },
        ),
      ),
    },
    { additionalProperties: false },
  ),
);
export type AgentStreamStateResponse = Static<
  typeof agentStreamStateResponseSchema
>;
export function isAgentStreamStateResponse(
  value: unknown,
): value is AgentStreamStateResponse {
  return Value.Check(agentStreamStateResponseSchema, value);
}

/**
 * ADR-30: sharing a stream through a one-time invitation link with explicit
 * consent. All routes are cookie-only (CSRF/Origin like every app write);
 * agent tokens never reach them. Existing schemas stay byte-identical: the
 * sharing information comes from the separate `GET /v1/sharing`.
 */
export const SHARING_LIMITS = {
  /** Open (`pending` and not expired) links per stream. */
  maxOpenInvitations: 20,
  /** Members per stream including the owner (checked again at accept). */
  maxMembers: 20,
  /** Stored at creation as `expires_at`; a later change never extends old links. */
  invitationTtlDays: 14,
  /** Link creations per account and hour. */
  createPerHour: 30,
  /** `preview`, `accept` and `decline` together per account and 15 minutes. */
  redeemPer15Minutes: 20,
  /** `dsl_inv_` + 32 random bytes as base64url (256 bit). */
  tokenPattern: '^dsl_inv_[A-Za-z0-9_-]{43}$',
} as const;
/** The one-time secret of an invitation link; only its SHA-256 is stored. */
export const invitationTokenSchema = Type.String({
  minLength: 51,
  maxLength: 51,
  pattern: SHARING_LIMITS.tokenPattern,
});
/** Public, non-secret identifier of one link. */
const invitationIdSchema = Type.String({
  minLength: 5,
  maxLength: 64,
  pattern: '^inv_[A-Za-z0-9_-]+$',
});
/** An open link as the owner sees it: never the token or its hash. */
export const invitationSummarySchema = Type.Object(
  {
    invitationId: invitationIdSchema,
    createdAt: isoInstantSchema,
    expiresAt: isoInstantSchema,
  },
  { additionalProperties: false },
);
export type InvitationSummary = Static<typeof invitationSummarySchema>;
/** Path parameters; the HTTP body is the empty object. */
export const invitationCreateRequestSchema = withMetadata(
  'invitation-create-request',
  Type.Object({ streamId: identifierSchema }, { additionalProperties: false }),
);
/** The only response that ever contains the plaintext link token. */
export const invitationCreateResponseSchema = withMetadata(
  'invitation-create-response',
  Type.Object(
    { invitation: invitationSummarySchema, token: invitationTokenSchema },
    { additionalProperties: false },
  ),
);
export type InvitationCreateResponse = Static<
  typeof invitationCreateResponseSchema
>;
/** Preview, accept and decline carry the token in the body, never in a URL. */
export const invitationTokenRequestSchema = withMetadata(
  'invitation-token-request',
  Type.Object(
    { token: invitationTokenSchema },
    { additionalProperties: false },
  ),
);
export type InvitationTokenRequest = Static<
  typeof invitationTokenRequestSchema
>;
/**
 * What the opener may learn before consenting: stream name and inviter, no
 * stream ID, entries or member list. `relation`: `invitee` may accept or
 * decline; `member` already belongs to the stream; `owner` opened a link to
 * the own stream (nothing to do).
 */
export const invitationPreviewResponseSchema = withMetadata(
  'invitation-preview-response',
  Type.Object(
    {
      streamName: streamNameSchema,
      inviterName: usernameSchema,
      expiresAt: isoInstantSchema,
      relation: Type.Union([
        Type.Literal('invitee'),
        Type.Literal('member'),
        Type.Literal('owner'),
      ]),
    },
    { additionalProperties: false },
  ),
);
export type InvitationPreviewResponse = Static<
  typeof invitationPreviewResponseSchema
>;
export const invitationAcceptResponseSchema = withMetadata(
  'invitation-accept-response',
  Type.Object(
    {
      outcome: Type.Union([
        Type.Literal('joined'),
        Type.Literal('alreadyMember'),
      ]),
      streamId: identifierSchema,
    },
    { additionalProperties: false },
  ),
);
export type InvitationAcceptResponse = Static<
  typeof invitationAcceptResponseSchema
>;
/** `204 No Content`: decline, revoke, remove and leave carry no body. */
export const noContentResponseSchema = withMetadata(
  'no-content-response',
  Type.Null(),
);
export const invitationRevokeRequestSchema = withMetadata(
  'invitation-revoke-request',
  Type.Object(
    { streamId: identifierSchema, invitationId: invitationIdSchema },
    { additionalProperties: false },
  ),
);
/**
 * Removal answers the owner uniformly with 204, whatever `username` names.
 * `revokeOpenInvitations: '1'` (query) revokes every open link of the stream
 * in the same transaction.
 */
export const memberRemoveRequestSchema = withMetadata(
  'member-remove-request',
  Type.Object(
    {
      streamId: identifierSchema,
      username: usernameSchema,
      revokeOpenInvitations: Type.Optional(Type.Literal('1')),
    },
    { additionalProperties: false },
  ),
);
export const memberRemoveQuerySchema = Type.Object(
  { revokeOpenInvitations: Type.Optional(Type.Literal('1')) },
  { additionalProperties: false },
);
export const streamLeaveRequestSchema = withMetadata(
  'stream-leave-request',
  Type.Object({ streamId: identifierSchema }, { additionalProperties: false }),
);
/**
 * One shared stream the account belongs to. `members` are the usernames of
 * every member except the owner (role `editor`, the caller included) in
 * joining order; the owner is `ownerName`. `openInvitations` is present
 * only for the owner.
 */
export const sharedStreamSchema = Type.Object(
  {
    streamId: identifierSchema,
    ownerName: usernameSchema,
    members: Type.Array(usernameSchema, {
      maxItems: SHARING_LIMITS.maxMembers - 1,
      uniqueItems: true,
    }),
    openInvitations: Type.Optional(
      Type.Array(invitationSummarySchema, {
        maxItems: SHARING_LIMITS.maxOpenInvitations,
      }),
    ),
  },
  { additionalProperties: false },
);
export type SharedStream = Static<typeof sharedStreamSchema>;
/**
 * Start of the caller's current membership in a stream they joined (role
 * `editor`). An agent token's stream selection made before it has no
 * effect (ADR-30 §7); the app names that in the token list.
 */
export const joinedStreamSchema = Type.Object(
  { streamId: identifierSchema, joinedAt: isoInstantSchema },
  { additionalProperties: false },
);
export type JoinedStream = Static<typeof joinedStreamSchema>;
/**
 * `GET /v1/sharing`: every non-deleted stream of the account that has other
 * members, or (owner only) open links. Streams without either are omitted.
 * `joined` (optional, cookie route only) lists the membership start of
 * every joined stream.
 */
export const sharingOverviewResponseSchema = withMetadata(
  'sharing-overview-response',
  Type.Object(
    {
      streams: Type.Array(sharedStreamSchema),
      joined: Type.Optional(Type.Array(joinedStreamSchema)),
    },
    { additionalProperties: false },
  ),
);
export type SharingOverviewResponse = Static<
  typeof sharingOverviewResponseSchema
>;
/**
 * Error envelope of the sharing routes: the common codes plus
 * `INVITATION_INVALID` (uniform 404 for unknown, expired, revoked, used and
 * foreign links, deleted streams and the owner's own link),
 * `INVITATION_LIMIT` and `MEMBER_LIMIT` (409). `apiErrorSchema` itself stays
 * unchanged for older clients.
 */
export const sharingApiErrorSchema = withMetadata(
  'sharing-api-error',
  Type.Object(
    {
      error: Type.Object(
        {
          code: Type.Union([
            ...apiErrorSchema.properties.error.properties.code.anyOf,
            Type.Literal('INVITATION_INVALID'),
            Type.Literal('INVITATION_LIMIT'),
            Type.Literal('MEMBER_LIMIT'),
          ]),
          message: Type.String({ minLength: 1, maxLength: 256 }),
        },
        { additionalProperties: false },
      ),
    },
    { additionalProperties: false },
  ),
);
export type SharingApiError = Static<typeof sharingApiErrorSchema>;
export function isInvitationCreateResponse(
  value: unknown,
): value is InvitationCreateResponse {
  return Value.Check(invitationCreateResponseSchema, value);
}
export function isInvitationPreviewResponse(
  value: unknown,
): value is InvitationPreviewResponse {
  return Value.Check(invitationPreviewResponseSchema, value);
}
export function isInvitationAcceptResponse(
  value: unknown,
): value is InvitationAcceptResponse {
  return Value.Check(invitationAcceptResponseSchema, value);
}
export function isSharingOverviewResponse(
  value: unknown,
): value is SharingOverviewResponse {
  return Value.Check(sharingOverviewResponseSchema, value);
}
export function isInvitationToken(value: unknown): value is string {
  return Value.Check(invitationTokenSchema, value);
}
export function isSharingApiError(value: unknown): value is SharingApiError {
  return Value.Check(sharingApiErrorSchema, value);
}

/**
 * #262 (ADR-33 §3/§5): personal reminders and push subscriptions. Opt-in
 * routes of their own, so every existing entry answer stays byte-identical
 * for cached PWAs and MCP builds; never another account's ID.
 */
export const personalReminderSchema = Type.Object(
  {
    entryId: identifierSchema,
    before: remindBeforeSchema,
    zone: reminderZoneSchema,
  },
  { additionalProperties: false },
);
export type PersonalReminder = Static<typeof personalReminderSchema>;
export const personalRemindersResponseSchema = withMetadata(
  'personal-reminders-response',
  Type.Object(
    { reminders: Type.Array(personalReminderSchema) },
    { additionalProperties: false },
  ),
);
export type PersonalRemindersResponse = Static<
  typeof personalRemindersResponseSchema
>;
/** HTTP body of `PUT …/personal-reminder`; the path supplies the IDs. */
export const personalReminderBodySchema = Type.Object(
  { before: remindBeforeSchema, zone: reminderZoneSchema },
  { additionalProperties: false },
);
export type PersonalReminderBody = Static<typeof personalReminderBodySchema>;
export const personalReminderParamsSchema = Type.Object(
  { streamId: identifierSchema, entryId: identifierSchema },
  { additionalProperties: false },
);
export const personalReminderPutRequestSchema = withMetadata(
  'personal-reminder-put-request',
  Type.Object(
    {
      streamId: identifierSchema,
      entryId: identifierSchema,
      before: remindBeforeSchema,
      zone: reminderZoneSchema,
    },
    { additionalProperties: false },
  ),
);
export const personalReminderResponseSchema = withMetadata(
  'personal-reminder-response',
  personalReminderSchema,
);
export function isPersonalRemindersResponse(
  value: unknown,
): value is PersonalRemindersResponse {
  return Value.Check(personalRemindersResponseSchema, value);
}
export function isPersonalReminderResponse(
  value: unknown,
): value is PersonalReminder {
  return Value.Check(personalReminderResponseSchema, value);
}

export const pushConfigResponseSchema = withMetadata(
  'push-config-response',
  Type.Object(
    {
      available: Type.Boolean(),
      publicKey: Type.Optional(
        Type.String({ pattern: VAPID_PUBLIC_KEY_PATTERN }),
      ),
    },
    { additionalProperties: false },
  ),
);
export type PushConfigResponse = Static<typeof pushConfigResponseSchema>;
export function isPushConfigResponse(
  value: unknown,
): value is PushConfigResponse {
  return Value.Check(pushConfigResponseSchema, value);
}
const pushEndpointSchema = Type.String({
  minLength: 9,
  maxLength: PUSH_ENDPOINT_MAX_LENGTH,
  pattern: '^https://',
});
/**
 * #358 (ADR-33 §5): the endpoints of push subscriptions registered in THIS
 * session, so a device can recognise an endpoint FCM/Mozilla/etc. evicted
 * with 404/410 and re-subscribe on its own. Session-scoped like every other
 * device read here, never account-wide: devices belong to the session that
 * created them (logout deletes them).
 */
export const pushListResponseSchema = withMetadata(
  'push-list-response',
  Type.Object(
    { endpoints: Type.Array(pushEndpointSchema) },
    { additionalProperties: false },
  ),
);
export type PushListResponse = Static<typeof pushListResponseSchema>;
export function isPushListResponse(value: unknown): value is PushListResponse {
  return Value.Check(pushListResponseSchema, value);
}
export const pushSubscriptionRequestSchema = withMetadata(
  'push-subscription-request',
  Type.Object(
    {
      endpoint: pushEndpointSchema,
      keys: Type.Object(
        {
          p256dh: Type.String({ pattern: PUSH_P256DH_PATTERN }),
          auth: Type.String({ pattern: PUSH_AUTH_PATTERN }),
        },
        { additionalProperties: false },
      ),
      zone: reminderZoneSchema,
    },
    { additionalProperties: false },
  ),
);
export type PushSubscriptionRequest = Static<
  typeof pushSubscriptionRequestSchema
>;
export const pushSubscriptionResponseSchema = withMetadata(
  'push-subscription-response',
  Type.Object(
    { registered: Type.Literal(true) },
    { additionalProperties: false },
  ),
);
/** POST body, never a query: the endpoint is a capability URL. */
export const pushEndpointRequestSchema = withMetadata(
  'push-endpoint-request',
  Type.Object(
    { endpoint: pushEndpointSchema },
    { additionalProperties: false },
  ),
);
export type PushEndpointRequest = Static<typeof pushEndpointRequestSchema>;
export const pushTestResponseSchema = withMetadata(
  'push-test-response',
  Type.Object(
    {
      outcome: Type.Union([
        Type.Literal('accepted'),
        Type.Literal('rejected'),
        Type.Literal('unclear'),
      ]),
    },
    { additionalProperties: false },
  ),
);
export type PushTestResponse = Static<typeof pushTestResponseSchema>;
export function isPushSubscriptionResponse(
  value: unknown,
): value is Static<typeof pushSubscriptionResponseSchema> {
  return Value.Check(pushSubscriptionResponseSchema, value);
}
export function isPushTestResponse(value: unknown): value is PushTestResponse {
  return Value.Check(pushTestResponseSchema, value);
}
/**
 * Error envelope of the reminder and push routes: the common codes plus
 * `PUSH_SUBSCRIPTION_CONFLICT` (known endpoint, other keys; 409),
 * `PUSH_ENDPOINT_NOT_ALLOWED` (400), `REMINDER_LIMIT` (409) and `NOT_FOUND`
 * (unknown entry, 404). `apiErrorSchema` stays unchanged for older clients.
 */
export const reminderApiErrorSchema = withMetadata(
  'reminder-api-error',
  Type.Object(
    {
      error: Type.Object(
        {
          code: Type.Union([
            ...apiErrorSchema.properties.error.properties.code.anyOf,
            Type.Literal('PUSH_SUBSCRIPTION_CONFLICT'),
            Type.Literal('PUSH_ENDPOINT_NOT_ALLOWED'),
            Type.Literal('REMINDER_LIMIT'),
            Type.Literal('NOT_FOUND'),
          ]),
          message: Type.String({ minLength: 1, maxLength: 256 }),
        },
        { additionalProperties: false },
      ),
    },
    { additionalProperties: false },
  ),
);
export type ReminderApiError = Static<typeof reminderApiErrorSchema>;
export function isReminderApiError(value: unknown): value is ReminderApiError {
  return Value.Check(reminderApiErrorSchema, value);
}

/**
 * ADR-36: personal, device/account-scoped stream folders (#283 part 2).
 * `StreamSummary` stays byte-identical; folder membership is a personal
 * overlay read and written through its own routes only. `revision` is the
 * account's folder-state counter (decimal string, like other counters).
 */
export const FOLDER_LIMITS = {
  /** Folders per account (ADR-36 §1). */
  maxFolders: 50,
} as const;
/** Client-chosen; same shape as every other identifier on the wire. */
const folderIdSchema = identifierSchema;
/** ADR-36 §1: same rules as a stream name. */
export const folderNameSchema = streamNameSchema;
export const folderSchema = Type.Object(
  {
    folderId: folderIdSchema,
    name: folderNameSchema,
    createdAt: Type.String({ minLength: 1, maxLength: 64 }),
  },
  { additionalProperties: false },
);
export type Folder = Static<typeof folderSchema>;
export const folderAssignmentSchema = Type.Object(
  { streamId: identifierSchema, folderId: folderIdSchema },
  { additionalProperties: false },
);
export type FolderAssignment = Static<typeof folderAssignmentSchema>;
/**
 * Every folder route answers with the complete personal folder state
 * (ADR-36 §2): the account's revision counter, every folder and every live
 * assignment. The same shape is returned on `200` and, unchanged, on a
 * `409` revision conflict so the client can adopt it directly.
 */
export const folderStateSchema = withMetadata(
  'folder-state',
  Type.Object(
    {
      revision: decimalCounterSchema,
      folders: Type.Array(folderSchema, {
        maxItems: FOLDER_LIMITS.maxFolders,
      }),
      assignments: Type.Array(folderAssignmentSchema),
    },
    { additionalProperties: false },
  ),
);
export type FolderState = Static<typeof folderStateSchema>;
export function isFolderState(value: unknown): value is FolderState {
  return Value.Check(folderStateSchema, value);
}
/** `PUT /v1/folders/:folderId` body: create (new ID) or rename (existing ID). */
export const folderPutRequestSchema = withMetadata(
  'folder-put-request',
  Type.Object(
    { name: folderNameSchema, revision: decimalCounterSchema },
    { additionalProperties: false },
  ),
);
export type FolderPutRequest = Static<typeof folderPutRequestSchema>;
/** `DELETE /v1/folders/:folderId` body. */
export const folderDeleteRequestSchema = withMetadata(
  'folder-delete-request',
  Type.Object(
    { revision: decimalCounterSchema },
    { additionalProperties: false },
  ),
);
export type FolderDeleteRequest = Static<typeof folderDeleteRequestSchema>;
/** `PUT /v1/folder-assignments/:streamId` body: `folderId: null` removes it. */
export const folderAssignmentPutRequestSchema = withMetadata(
  'folder-assignment-put-request',
  Type.Object(
    {
      folderId: Type.Union([folderIdSchema, Type.Null()]),
      revision: decimalCounterSchema,
    },
    { additionalProperties: false },
  ),
);
export type FolderAssignmentPutRequest = Static<
  typeof folderAssignmentPutRequestSchema
>;
/**
 * Error envelope of the folder routes: the common codes plus `NOT_FOUND`
 * (unknown or foreign stream/folder ID, 404, ADR-36 §2). Conflicts
 * (revision mismatch, the 50-folder limit) answer `409` with a
 * `folderStateSchema` body instead, never this envelope.
 */
export const folderApiErrorSchema = withMetadata(
  'folder-api-error',
  Type.Object(
    {
      error: Type.Object(
        {
          code: Type.Union([
            ...apiErrorSchema.properties.error.properties.code.anyOf,
            Type.Literal('NOT_FOUND'),
          ]),
          message: Type.String({ minLength: 1, maxLength: 256 }),
        },
        { additionalProperties: false },
      ),
    },
    { additionalProperties: false },
  ),
);
export type FolderApiError = Static<typeof folderApiErrorSchema>;
export function isFolderApiError(value: unknown): value is FolderApiError {
  return Value.Check(folderApiErrorSchema, value);
}

/**
 * ADR-40 (#284): the account's personal stream archive. Its own routes only;
 * `StreamSummary` and `FolderState` stay byte-identical. Both routes answer
 * with the complete list and use `folderApiErrorSchema`.
 */
export const archivedStreamsResponseSchema = withMetadata(
  'archived-streams-response',
  Type.Object(
    { streamIds: Type.Array(identifierSchema, { uniqueItems: true }) },
    { additionalProperties: false },
  ),
);
export type ArchivedStreamsResponse = Static<
  typeof archivedStreamsResponseSchema
>;
export function isArchivedStreamsResponse(
  value: unknown,
): value is ArchivedStreamsResponse {
  return Value.Check(archivedStreamsResponseSchema, value);
}
/** `PUT /v1/archived-streams/:streamId` body: the target state. */
export const archivedStreamPutRequestSchema = withMetadata(
  'archived-stream-put-request',
  Type.Object({ archived: Type.Boolean() }, { additionalProperties: false }),
);
export type ArchivedStreamPutRequest = Static<
  typeof archivedStreamPutRequestSchema
>;

/**
 * ADR-44 (#391): the account's personal stream pins. Its own routes only;
 * `StreamSummary` stays byte-identical. Both routes answer with the complete
 * list.
 */
export const PINNED_STREAM_LIMITS = {
  /** Pins per account and level (top level or one folder). */
  maxPerLevel: 5,
} as const;
export const pinnedStreamsResponseSchema = withMetadata(
  'pinned-streams-response',
  Type.Object(
    { streamIds: Type.Array(identifierSchema, { uniqueItems: true }) },
    { additionalProperties: false },
  ),
);
export type PinnedStreamsResponse = Static<typeof pinnedStreamsResponseSchema>;
export function isPinnedStreamsResponse(
  value: unknown,
): value is PinnedStreamsResponse {
  return Value.Check(pinnedStreamsResponseSchema, value);
}
/** `PUT /v1/pinned-streams/:streamId` body: the target state. */
export const pinnedStreamPutRequestSchema = withMetadata(
  'pinned-stream-put-request',
  Type.Object({ pinned: Type.Boolean() }, { additionalProperties: false }),
);
export type PinnedStreamPutRequest = Static<
  typeof pinnedStreamPutRequestSchema
>;
/** The folder route codes plus `PIN_LIMIT` (409: the level is full). */
export const pinnedStreamApiErrorSchema = withMetadata(
  'pinned-stream-api-error',
  Type.Object(
    {
      error: Type.Object(
        {
          code: Type.Union([
            ...folderApiErrorSchema.properties.error.properties.code.anyOf,
            Type.Literal('PIN_LIMIT'),
          ]),
          message: Type.String({ minLength: 1, maxLength: 256 }),
        },
        { additionalProperties: false },
      ),
    },
    { additionalProperties: false },
  ),
);
export type PinnedStreamApiError = Static<typeof pinnedStreamApiErrorSchema>;

/**
 * ADR-46 (#432): the streams whose open count this account hides in the
 * overview. Its own routes only; `StreamSummary` stays byte-identical. Both
 * routes answer with the complete list.
 */
export const hiddenOpenCountsResponseSchema = withMetadata(
  'hidden-open-counts-response',
  Type.Object(
    { streamIds: Type.Array(identifierSchema, { uniqueItems: true }) },
    { additionalProperties: false },
  ),
);
export type HiddenOpenCountsResponse = Static<
  typeof hiddenOpenCountsResponseSchema
>;
export function isHiddenOpenCountsResponse(
  value: unknown,
): value is HiddenOpenCountsResponse {
  return Value.Check(hiddenOpenCountsResponseSchema, value);
}
/** `PUT /v1/hidden-open-counts/:streamId` body: the target state. */
export const hiddenOpenCountPutRequestSchema = withMetadata(
  'hidden-open-count-put-request',
  Type.Object({ hidden: Type.Boolean() }, { additionalProperties: false }),
);
export type HiddenOpenCountPutRequest = Static<
  typeof hiddenOpenCountPutRequestSchema
>;

/**
 * ADR-45 §1: what the overview shows per stream. Its own route only;
 * `StreamSummary` stays byte-identical.
 */
export const STREAM_PREVIEW_LIMITS = {
  /** Unicode code points of `last.text`. */
  textCodePoints: 160,
} as const;
export const streamPreviewSchema = withMetadata(
  'stream-preview',
  Type.Object(
    {
      streamId: identifierSchema,
      openCount: Type.Integer({ minimum: 0 }),
      last: Type.Union([
        Type.Object(
          {
            // TypeBox counts UTF-16 code units: two per code point at most.
            text: Type.String({
              maxLength: STREAM_PREVIEW_LIMITS.textCodePoints * 2,
            }),
            by: Type.Union([usernameSchema, Type.Null()]),
          },
          { additionalProperties: false },
        ),
        Type.Null(),
      ]),
    },
    { additionalProperties: false },
  ),
);
export type StreamPreview = Static<typeof streamPreviewSchema>;
export const streamPreviewsResponseSchema = withMetadata(
  'stream-previews-response',
  Type.Object(
    { previews: Type.Array(streamPreviewSchema) },
    { additionalProperties: false },
  ),
);
export type StreamPreviewsResponse = Static<
  typeof streamPreviewsResponseSchema
>;
export function isStreamPreviewsResponse(
  value: unknown,
): value is StreamPreviewsResponse {
  return Value.Check(streamPreviewsResponseSchema, value);
}

/**
 * ADR-42 (#189): entries and headings of one stream deleted within the
 * retention window. Its own routes; `byAgent` never names a token. Both
 * routes use `folderApiErrorSchema`.
 */
export const DELETED_ENTRIES_LIMIT = 100;
const deletedAtSchema = Type.String({ minLength: 1, maxLength: 64 });
export const deletedEntrySchema = Type.Object(
  {
    entryId: identifierSchema,
    type: Type.Union([Type.Literal('item'), Type.Literal('heading')]),
    text: Type.String({ maxLength: CONTRACT_LIMITS.itemText.maxLength }),
    deletedAt: deletedAtSchema,
    byAgent: Type.Boolean(),
    imageCount: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type DeletedEntry = Static<typeof deletedEntrySchema>;
export const deletedEntriesResponseSchema = withMetadata(
  'deleted-entries-response',
  Type.Object(
    {
      entries: Type.Array(deletedEntrySchema, {
        maxItems: DELETED_ENTRIES_LIMIT,
      }),
      truncated: Type.Boolean(),
    },
    { additionalProperties: false },
  ),
);
export type DeletedEntriesResponse = Static<
  typeof deletedEntriesResponseSchema
>;
export function isDeletedEntriesResponse(
  value: unknown,
): value is DeletedEntriesResponse {
  return Value.Check(deletedEntriesResponseSchema, value);
}
/** `POST …/deleted-entries/restore` body: which deletion to take back. */
export const restoreEntryRequestSchema = withMetadata(
  'restore-entry-request',
  Type.Object(
    { entryId: identifierSchema, deletedAt: deletedAtSchema },
    { additionalProperties: false },
  ),
);
export type RestoreEntryRequest = Static<typeof restoreEntryRequestSchema>;
export const restoreEntryResponseSchema = withMetadata(
  'restore-entry-response',
  Type.Object(
    { entryId: identifierSchema, restored: Type.Literal(true) },
    { additionalProperties: false },
  ),
);
export type RestoreEntryResponse = Static<typeof restoreEntryResponseSchema>;
export function isRestoreEntryResponse(
  value: unknown,
): value is RestoreEntryResponse {
  return Value.Check(restoreEntryResponseSchema, value);
}

/**
 * Image IDs are client-chosen lower-case UUIDs (ADR-31); hoisted above the
 * stream-icon schemas (ADR-38 §7) because `streamIconSchema` references
 * `imageIdSchema` below.
 */
const UUID_BODY =
  '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const IMAGE_UUID_PATTERN = `^${UUID_BODY}$`;
export const imageIdSchema = Type.String({ pattern: IMAGE_UUID_PATTERN });
export function isImageId(value: unknown): value is string {
  return Value.Check(imageIdSchema, value);
}
/**
 * ADR-38 (#282 PR 1): emoji + colour icon, one per stream, visible to every
 * member; only the owner writes it. `StreamSummary` stays byte-identical
 * (ADR-36 precedent) — icons live only on these own routes.
 */
export const streamIconColorSchema = Type.Union(
  STREAM_ICON_COLORS.map((color) => Type.Literal(color)),
);
/**
 * Wire-shape check only (type + length); the grapheme rule itself is
 * `normalizeStreamIconEmoji` (ADR-38 §2), enforced server-side only.
 */
export const streamIconEmojiSchema = Type.String({
  minLength: 1,
  maxLength: STREAM_ICON_EMOJI_MAX_LENGTH,
});
export const streamIconSchema = Type.Object(
  {
    streamId: identifierSchema,
    emoji: Type.Union([streamIconEmojiSchema, Type.Null()]),
    color: streamIconColorSchema,
    /**
     * ADR-38 §7 (#282 PR 2): own uploaded image instead of an emoji; `null`
     * when the icon has no image. `emoji` and `imageId` are never both
     * non-null (checked server-side, not expressible in the schema alone).
     */
    imageId: Type.Union([imageIdSchema, Type.Null()]),
  },
  { additionalProperties: false },
);
export type StreamIcon = Static<typeof streamIconSchema>;
export function isStreamIcon(value: unknown): value is StreamIcon {
  return Value.Check(streamIconSchema, value);
}
/** `GET /v1/stream-icons`: every live stream with an own membership. */
export const streamIconsResponseSchema = withMetadata(
  'stream-icons-response',
  Type.Object(
    { icons: Type.Array(streamIconSchema) },
    { additionalProperties: false },
  ),
);
export type StreamIconsResponse = Static<typeof streamIconsResponseSchema>;
export function isStreamIconsResponse(
  value: unknown,
): value is StreamIconsResponse {
  return Value.Check(streamIconsResponseSchema, value);
}
/** `PUT /v1/stream-icons/:streamId` body: sets or changes the icon. */
export const streamIconPutRequestSchema = withMetadata(
  'stream-icon-put-request',
  Type.Object(
    {
      emoji: Type.Union([streamIconEmojiSchema, Type.Null()]),
      color: streamIconColorSchema,
      /**
       * ADR-38 §7 (#282 PR 2): own uploaded image instead of an emoji;
       * optional, missing = `null`. Setting it requires `emoji: null`
       * (checked server-side); the image must be a `staged` row of this
       * stream uploaded by the caller, or already this stream's current
       * icon image.
       */
      imageId: Type.Optional(Type.Union([imageIdSchema, Type.Null()])),
    },
    { additionalProperties: false },
  ),
);
export type StreamIconPutRequest = Static<typeof streamIconPutRequestSchema>;
/**
 * Error envelope of the stream-icon routes: the common codes plus
 * `NOT_FOUND` (non-member/unknown/deleted stream, 404) and
 * `STREAM_ICON_INVALID` (emoji fails the grapheme rule or the colour is
 * unknown, 400; ADR-38 §2/§3).
 */
export const streamIconApiErrorSchema = withMetadata(
  'stream-icon-api-error',
  Type.Object(
    {
      error: Type.Object(
        {
          code: Type.Union([
            ...apiErrorSchema.properties.error.properties.code.anyOf,
            Type.Literal('NOT_FOUND'),
            Type.Literal('STREAM_ICON_INVALID'),
          ]),
          message: Type.String({ minLength: 1, maxLength: 256 }),
        },
        { additionalProperties: false },
      ),
    },
    { additionalProperties: false },
  ),
);
export type StreamIconApiError = Static<typeof streamIconApiErrorSchema>;
export function isStreamIconApiError(
  value: unknown,
): value is StreamIconApiError {
  return Value.Check(streamIconApiErrorSchema, value);
}

/**
 * #352 (ADR-39 §1/§3): the account's own language preference, own route
 * (never on `SessionResponse` or any agent/MCP schema). `GET` answers
 * `null` for a new account that has not chosen yet; `PUT` is idempotent,
 * last writer wins, the common `apiErrorSchema` covers 401/400/403.
 */
export const languageSchema = Type.Union(
  SUPPORTED_LANGUAGES.map((language) => Type.Literal(language)),
);
export const preferencesResponseSchema = withMetadata(
  'preferences-response',
  Type.Object(
    { language: Type.Union([languageSchema, Type.Null()]) },
    { additionalProperties: false },
  ),
);
export type PreferencesResponse = Static<typeof preferencesResponseSchema>;
export const preferencesPutRequestSchema = withMetadata(
  'preferences-put-request',
  Type.Object({ language: languageSchema }, { additionalProperties: false }),
);
export type PreferencesPutRequest = Static<typeof preferencesPutRequestSchema>;

/**
 * ADR-36 §3: pure, client-side top-level ordering of folders and
 * unassigned streams — activity desc, then `createdAt` desc, then ID
 * (reuses `compareStreamsByActivity`). The server contributes nothing new
 * for this; it is computed from `FolderState` plus the existing stream
 * list. A folder's activity is the maximum of its own `createdAt` and the
 * `lastActivityAt` of every stream currently inside it (an empty folder
 * counts with its own `createdAt`). Streams inside a folder are ordered by
 * `compareStreamsByActivity` too.
 */
export interface FolderGroup {
  readonly kind: 'folder';
  readonly folder: Folder;
  readonly streams: readonly StreamSummary[];
  readonly activity: string;
}
export interface UnassignedStreamEntry {
  readonly kind: 'stream';
  readonly stream: StreamSummary;
}
export type FolderOverviewEntry = FolderGroup | UnassignedStreamEntry;

export function folderActivity(
  folder: Pick<Folder, 'createdAt'>,
  streams: readonly Pick<StreamSummary, 'lastActivityAt'>[],
): string {
  let activity = folder.createdAt;
  for (const stream of streams)
    if (stream.lastActivityAt > activity) activity = stream.lastActivityAt;
  return activity;
}

/**
 * Builds the overview's top level: every folder (with its contained,
 * activity-sorted streams) and every stream that has no live assignment to
 * one of `folders`, mixed and sorted together by activity. An assignment
 * pointing at a folder that is not in `folders` (stale cache, race with a
 * delete) is treated like no assignment at all.
 */
export function buildFolderOverview(
  folders: readonly Folder[],
  assignments: readonly FolderAssignment[],
  streams: readonly StreamSummary[],
): FolderOverviewEntry[] {
  const folderIds = new Set(folders.map((folder) => folder.folderId));
  const assignedFolderOf = new Map(
    assignments
      .filter((assignment) => folderIds.has(assignment.folderId))
      .map((assignment) => [assignment.streamId, assignment.folderId]),
  );
  const streamsByFolder = new Map<string, StreamSummary[]>();
  const unassigned: StreamSummary[] = [];
  for (const stream of streams) {
    const folderId = assignedFolderOf.get(stream.streamId);
    if (folderId === undefined) {
      unassigned.push(stream);
      continue;
    }
    const bucket = streamsByFolder.get(folderId);
    if (bucket) bucket.push(stream);
    else streamsByFolder.set(folderId, [stream]);
  }
  const folderEntries: FolderGroup[] = folders.map((folder) => {
    const contained = [...(streamsByFolder.get(folder.folderId) ?? [])].sort(
      compareStreamsByActivity,
    );
    return {
      kind: 'folder',
      folder,
      streams: contained,
      activity: folderActivity(folder, contained),
    };
  });
  const streamEntries: UnassignedStreamEntry[] = unassigned.map((stream) => ({
    kind: 'stream',
    stream,
  }));
  const activityKeyOf = (
    entry: FolderOverviewEntry,
  ): Pick<StreamSummary, 'streamId' | 'createdAt' | 'lastActivityAt'> =>
    entry.kind === 'folder'
      ? {
          streamId: entry.folder.folderId,
          createdAt: entry.folder.createdAt,
          lastActivityAt: entry.activity,
        }
      : entry.stream;
  return [...folderEntries, ...streamEntries].sort((a, b) =>
    compareStreamsByActivity(activityKeyOf(a), activityKeyOf(b)),
  );
}

/**
 * ADR-31 (Phase 1): images at entries on their own routes. Entry, mutation
 * and agent schemas stay byte-identical; images are linked to entries only
 * through the index (`images.index`) and the `image-mutations` route.
 */
export const IMAGE_LIMITS = {
  /** E2-A: upload bound before re-encoding (bytes). */
  maxUploadBytes: 10 * 1024 * 1024,
  maxImagesPerEntry: 4,
  /** Header pre-check against pixel bombs before decoding. */
  maxInputPixels: 24_000_000,
  /** Longest edge of the stored full image and the thumbnail (no upscaling). */
  fullMaxEdge: 2048,
  thumbMaxEdge: 480,
  /** Sum of `full_bytes + thumb_bytes` of all non-purged rows per uploader. */
  quotaBytesPerAccount: 300_000_000,
  uploadsPerHour: 60,
} as const;
/** Accepted upload types; the magic bytes decide, never this header alone. */
export const IMAGE_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;
export type ImageContentType = (typeof IMAGE_CONTENT_TYPES)[number];
export const IMAGE_VARIANTS = ['thumb', 'full'] as const;
export type ImageVariant = (typeof IMAGE_VARIANTS)[number];
/**
 * Stream IDs in image paths have the server's form `stream-<uuid>` (every
 * stream since #62). Object keys and cache file names are built from
 * `imageIdSchema` (hoisted above, ADR-38 §7) and this one only, never from
 * client names.
 */
export const IMAGE_STREAM_ID_PATTERN = `^stream-${UUID_BODY}$`;
export const imageStreamIdSchema = Type.String({
  pattern: IMAGE_STREAM_ID_PATTERN,
});
export function isImageStreamId(value: unknown): value is string {
  return Value.Check(imageStreamIdSchema, value);
}
export const imagePathParamsSchema = withMetadata(
  'image-path-params',
  Type.Object(
    { streamId: imageStreamIdSchema, imageId: imageIdSchema },
    { additionalProperties: false },
  ),
);
export const imageVariantQuerySchema = withMetadata(
  'image-variant-query',
  Type.Object(
    {
      variant: Type.Optional(
        Type.Union(IMAGE_VARIANTS.map((variant) => Type.Literal(variant))),
      ),
    },
    { additionalProperties: false },
  ),
);
export const imageStreamParamsSchema = withMetadata(
  'image-stream-params',
  Type.Object(
    { streamId: imageStreamIdSchema },
    { additionalProperties: false },
  ),
);
const imageDimensionSchema = Type.Integer({
  minimum: 1,
  maximum: IMAGE_LIMITS.fullMaxEdge,
});
export const imageUploadResponseSchema = withMetadata(
  'image-upload-response',
  Type.Object(
    {
      imageId: imageIdSchema,
      width: imageDimensionSchema,
      height: imageDimensionSchema,
    },
    { additionalProperties: false },
  ),
);
export type ImageUploadResponse = Static<typeof imageUploadResponseSchema>;
export function isImageUploadResponse(
  value: unknown,
): value is ImageUploadResponse {
  return Value.Check(imageUploadResponseSchema, value);
}
/** The bytes of `GET …/images/:imageId` (always re-encoded WebP). */
export const imageBytesResponseSchema = withMetadata(
  'image-bytes-response',
  Type.Unsafe<string>({ type: 'string', contentMediaType: 'image/webp' }),
);
export const imageIndexEntrySchema = Type.Object(
  {
    entryId: identifierSchema,
    imageId: imageIdSchema,
    position: Type.Integer({
      minimum: 0,
      maximum: IMAGE_LIMITS.maxImagesPerEntry - 1,
    }),
    width: imageDimensionSchema,
    height: imageDimensionSchema,
  },
  { additionalProperties: false },
);
export type ImageIndexEntry = Static<typeof imageIndexEntrySchema>;
/** Only `attached` images of live entries; the stream revision of the read. */
export const imageIndexResponseSchema = withMetadata(
  'image-index-response',
  Type.Object(
    {
      revision: decimalCounterSchema,
      images: Type.Array(imageIndexEntrySchema),
    },
    { additionalProperties: false },
  ),
);
export type ImageIndexResponse = Static<typeof imageIndexResponseSchema>;
export function isImageIndexResponse(
  value: unknown,
): value is ImageIndexResponse {
  return Value.Check(imageIndexResponseSchema, value);
}
const createWithImagesCommandSchema = Type.Object(
  {
    kind: Type.Literal('createWithImages'),
    type: Type.Literal('item'),
    content: itemContentSchema,
    imageIds: Type.Array(imageIdSchema, {
      minItems: 1,
      maxItems: IMAGE_LIMITS.maxImagesPerEntry,
      uniqueItems: true,
    }),
  },
  { additionalProperties: false },
);
const attachImageCommandSchema = Type.Object(
  {
    kind: Type.Union([Type.Literal('attach'), Type.Literal('detach')]),
    entryId: identifierSchema,
    imageId: imageIdSchema,
  },
  { additionalProperties: false },
);
/**
 * ADR-31 §4: `createWithImages` carries the epoch like a scoped `create`
 * (ADR-30 §4); `attach`/`detach` carry the token of exactly their entry.
 * The answer is the ordinary `OnlineResult`; resolve uses the existing route.
 */
export const imageMutationRequestSchema = withMetadata(
  'image-mutation-request',
  Type.Union([
    Type.Object(
      {
        operationId: identifierSchema,
        precondition: scopedEpochPreconditionSchema,
        command: createWithImagesCommandSchema,
      },
      { additionalProperties: false },
    ),
    Type.Object(
      {
        operationId: identifierSchema,
        precondition: scopedEntriesPreconditionSchema,
        command: attachImageCommandSchema,
      },
      { additionalProperties: false },
    ),
  ]),
);
export type ImageMutationRequest = Static<typeof imageMutationRequestSchema>;
export type ImageCommand = ImageMutationRequest['command'];
/** The entry token keys are exactly the attach/detach target. */
export function imagePreconditionFitsCommand(
  request: ImageMutationRequest,
): boolean {
  const { precondition, command } = request;
  if (precondition.scope !== 'entries') return true;
  if (command.kind === 'createWithImages') return false;
  const keys = Object.keys(precondition.entries);
  return keys.length === 1 && keys[0] === command.entryId;
}
export function isImageMutationRequest(
  value: unknown,
): value is ImageMutationRequest {
  return (
    Value.Check(imageMutationRequestSchema, value) &&
    imagePreconditionFitsCommand(value)
  );
}
export const IMAGE_ERROR_CODES = [
  'NOT_FOUND',
  'IMAGE_ID_CONFLICT',
  'QUOTA_EXCEEDED',
  'IMAGE_UNSUPPORTED',
  'IMAGE_INVALID',
  'BUSY',
  'IMAGE_STORAGE_UNAVAILABLE',
  'REQUEST_TIMEOUT',
] as const;
export type ImageErrorCode = (typeof IMAGE_ERROR_CODES)[number];
/**
 * Error envelope of the image routes: the common codes plus the ADR-31 §2/§4
 * codes. Never a file name, object key, endpoint or credential in `message`.
 * `apiErrorSchema` itself stays unchanged for older clients.
 */
export const imageApiErrorSchema = withMetadata(
  'image-api-error',
  Type.Object(
    {
      error: Type.Object(
        {
          code: Type.Union([
            ...apiErrorSchema.properties.error.properties.code.anyOf,
            ...IMAGE_ERROR_CODES.map((code) => Type.Literal(code)),
          ]),
          message: Type.String({ minLength: 1, maxLength: 256 }),
        },
        { additionalProperties: false },
      ),
    },
    { additionalProperties: false },
  ),
);
export type ImageApiError = Static<typeof imageApiErrorSchema>;
export function isImageApiError(value: unknown): value is ImageApiError {
  return Value.Check(imageApiErrorSchema, value);
}

/**
 * #273 (ADR-34): atomic transfer of selected items into one or more
 * writable streams, on opt-in cookie routes of their own. Every older answer
 * (entries, mutations, resolve, images, agents) stays byte-identical; the
 * final receipt in `online_results` is an ordinary minimal `OnlineResult`.
 *
 * Flow: `targets` (fresh stream tokens of all writable streams) → `prepare`
 * (frozen envelope; server copies images, nothing visible changes) →
 * `commit` (one atomic write of source and all targets) or `abort`;
 * `resolve` answers an unclear outcome and seals an open operation.
 *
 * The source as a target is `includeSource: true`, never a second token:
 * its protection is the order token plus the tokens of exactly the moved
 * entries. Other targets carry their opaque stream token (`precondition` of
 * `targets`); any write there in between is a conservative `409`.
 *
 * Limits: no product limit for entries or targets. The effective bound is
 * the request size (`ITEM_TRANSFER_LIMITS.requestBytes`, else `413`); the
 * schema bounds are only sanity limits above what fits into it.
 */
export const ITEM_TRANSFER_LIMITS = {
  requestBytes: 16 * 1024,
  maxEntries: 1_000,
  maxTargets: 1_000,
  /** Lifetime of a prepared plan; expiry seals it (never frees its ID). */
  planMilliseconds: 15 * 60 * 1_000,
} as const;
export const itemTransferStreamParamsSchema = withMetadata(
  'item-transfer-stream-params',
  Type.Object(
    { sourceStreamId: identifierSchema },
    { additionalProperties: false },
  ),
);
export const itemTransferTargetSchema = Type.Object(
  {
    streamId: identifierSchema,
    name: streamNameSchema,
    role: Type.Union([Type.Literal('owner'), Type.Literal('editor')]),
    /** More than one member (owner plus editors/viewers). */
    shared: Type.Boolean(),
    /** Opaque stream token of this read; the source's is never used. */
    precondition: identifierSchema,
  },
  { additionalProperties: false },
);
export type ItemTransferTarget = Static<typeof itemTransferTargetSchema>;
/** Every live stream the account may write, the source included. */
export const itemTransferTargetsResponseSchema = withMetadata(
  'item-transfer-targets-response',
  Type.Object(
    {
      sourceStreamId: identifierSchema,
      targets: Type.Array(itemTransferTargetSchema),
    },
    { additionalProperties: false },
  ),
);
export type ItemTransferTargetsResponse = Static<
  typeof itemTransferTargetsResponseSchema
>;
export const itemTransferPrepareRequestSchema = withMetadata(
  'item-transfer-prepare-request',
  Type.Object(
    {
      operationId: identifierSchema,
      /** Source items in source order; headings are refused (409). */
      entryIds: Type.Array(identifierSchema, {
        minItems: 1,
        maxItems: ITEM_TRANSFER_LIMITS.maxEntries,
        uniqueItems: true,
      }),
      sourceOrderPrecondition: scopedTokenSchema,
      /** Keys exactly `entryIds` (see `itemTransferPrepareFits`). */
      entryPreconditions: Type.Record(
        Type.String({ pattern: '^[A-Za-z0-9_-]+$' }),
        scopedTokenSchema,
        {
          minProperties: 1,
          maxProperties: ITEM_TRANSFER_LIMITS.maxEntries,
          additionalProperties: false,
        },
      ),
      /** The source itself is a target: originals move to its end. */
      includeSource: Type.Boolean(),
      /** Other targets, each with its stream token; never the source. */
      targets: Type.Array(
        Type.Object(
          { streamId: identifierSchema, precondition: identifierSchema },
          { additionalProperties: false },
        ),
        { maxItems: ITEM_TRANSFER_LIMITS.maxTargets },
      ),
    },
    { additionalProperties: false },
  ),
);
export type ItemTransferPrepareRequest = Static<
  typeof itemTransferPrepareRequestSchema
>;
/**
 * What JSON Schema cannot say: token keys exactly the entry IDs, at least
 * one target, unique target streams and never the source among `targets`.
 */
export function itemTransferPrepareFits(
  request: {
    readonly entryIds: readonly string[];
    readonly entryPreconditions: Readonly<Record<string, string>>;
    readonly includeSource: boolean;
    readonly targets: readonly { readonly streamId: string }[];
  },
  sourceStreamId: string,
): boolean {
  const keys = Object.keys(request.entryPreconditions);
  const targetIds = request.targets.map((target) => target.streamId);
  return (
    keys.length === request.entryIds.length &&
    request.entryIds.every((id) =>
      Object.hasOwn(request.entryPreconditions, id),
    ) &&
    (request.includeSource || targetIds.length > 0) &&
    new Set(targetIds).size === targetIds.length &&
    !targetIds.includes(sourceStreamId)
  );
}
const itemTransferFinalOutcomeSchema = Type.Union([
  Type.Literal('applied'),
  Type.Literal('cancelled'),
]);
/**
 * `prepared` is no success: nothing visible changed yet. `applied` and
 * `cancelled` answer an exact repeat of an already finished operation.
 */
export const itemTransferPrepareResponseSchema = withMetadata(
  'item-transfer-prepare-response',
  Type.Union([
    Type.Object(
      {
        operationId: identifierSchema,
        outcome: Type.Literal('prepared'),
        prepareToken: identifierSchema,
        expiresAt: Type.String({ minLength: 1, maxLength: 64 }),
        /** Physical image copies made for the other targets. */
        imageCopies: Type.Integer({ minimum: 0 }),
      },
      { additionalProperties: false },
    ),
    Type.Object(
      {
        operationId: identifierSchema,
        outcome: itemTransferFinalOutcomeSchema,
      },
      { additionalProperties: false },
    ),
  ]),
);
export type ItemTransferPrepareResponse = Static<
  typeof itemTransferPrepareResponseSchema
>;
export const itemTransferCommitRequestSchema = withMetadata(
  'item-transfer-commit-request',
  Type.Object(
    { operationId: identifierSchema, prepareToken: identifierSchema },
    { additionalProperties: false },
  ),
);
export type ItemTransferCommitRequest = Static<
  typeof itemTransferCommitRequestSchema
>;
/** `resolve` and `abort`: only the operation, never a new plan. */
export const itemTransferOperationRequestSchema = withMetadata(
  'item-transfer-operation-request',
  Type.Object(
    { operationId: identifierSchema },
    { additionalProperties: false },
  ),
);
export type ItemTransferOperationRequest = Static<
  typeof itemTransferOperationRequestSchema
>;
/**
 * Final state of one operation: `applied` (the one atomic commit happened)
 * or `cancelled` (sealed for good; a late commit never applies).
 */
export const itemTransferResultSchema = withMetadata(
  'item-transfer-result',
  Type.Object(
    { operationId: identifierSchema, outcome: itemTransferFinalOutcomeSchema },
    { additionalProperties: false },
  ),
);
export type ItemTransferResult = Static<typeof itemTransferResultSchema>;
export const ITEM_TRANSFER_ERROR_CODES = [
  'QUOTA_EXCEEDED',
  'IMAGE_STORAGE_UNAVAILABLE',
] as const;
/**
 * Error envelope of the transfer routes: the common codes plus the image
 * copy failures of `prepare` (`409 QUOTA_EXCEEDED`, `503
 * IMAGE_STORAGE_UNAVAILABLE`); both seal the operation without any change.
 */
export const itemTransferApiErrorSchema = withMetadata(
  'item-transfer-api-error',
  Type.Object(
    {
      error: Type.Object(
        {
          code: Type.Union([
            ...apiErrorSchema.properties.error.properties.code.anyOf,
            ...ITEM_TRANSFER_ERROR_CODES.map((code) => Type.Literal(code)),
          ]),
          message: Type.String({ minLength: 1, maxLength: 256 }),
        },
        { additionalProperties: false },
      ),
    },
    { additionalProperties: false },
  ),
);
export type ItemTransferApiError = Static<typeof itemTransferApiErrorSchema>;
export function isItemTransferTargetsResponse(
  value: unknown,
): value is ItemTransferTargetsResponse {
  return Value.Check(itemTransferTargetsResponseSchema, value);
}
export function isItemTransferPrepareResponse(
  value: unknown,
): value is ItemTransferPrepareResponse {
  return Value.Check(itemTransferPrepareResponseSchema, value);
}
export function isItemTransferResult(
  value: unknown,
): value is ItemTransferResult {
  return Value.Check(itemTransferResultSchema, value);
}
export function isItemTransferApiError(
  value: unknown,
): value is ItemTransferApiError {
  return Value.Check(itemTransferApiErrorSchema, value);
}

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
  | 'streams.scopedEntries'
  | 'streams.attributedEntries'
  | 'streams.scopedMutate'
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
  | 'agent.state'
  | 'agent.mutate'
  | 'agent.resolve'
  | 'agent.images.index'
  | 'agent.images.get'
  | 'sharing.overview'
  | 'invitations.create'
  | 'invitations.revoke'
  | 'invitations.preview'
  | 'invitations.accept'
  | 'invitations.decline'
  | 'members.remove'
  | 'streams.leave'
  | 'personalReminders.list'
  | 'personalReminders.put'
  | 'personalReminders.delete'
  | 'agent.personalReminders'
  | 'agent.personalReminderPut'
  | 'agent.personalReminderDelete'
  | 'push.config'
  | 'push.list'
  | 'push.subscribe'
  | 'push.unsubscribe'
  | 'push.test'
  | 'images.put'
  | 'images.get'
  | 'images.index'
  | 'images.mutate'
  | 'itemTransfers.targets'
  | 'itemTransfers.prepare'
  | 'itemTransfers.commit'
  | 'itemTransfers.resolve'
  | 'itemTransfers.abort'
  | 'sync.push'
  | 'sync.pull'
  | 'folders.list'
  | 'folders.put'
  | 'folders.delete'
  | 'folderAssignments.put'
  | 'streamIcons.list'
  | 'streamIcons.put'
  | 'streamIcons.delete'
  | 'preferences.get'
  | 'preferences.put'
  | 'archivedStreams.list'
  | 'archivedStreams.put'
  | 'pinnedStreams.list'
  | 'pinnedStreams.put'
  | 'hiddenOpenCounts.list'
  | 'hiddenOpenCounts.put'
  | 'streamPreviews.list'
  | 'deletedEntries.list'
  | 'deletedEntries.restore';

export interface RouteContract<Id extends RouteId = RouteId> {
  readonly id: Id;
  readonly implementationStatus: 'implemented' | 'contract-only';
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly path: string;
  readonly requestSchema: TSchema;
  readonly responseSchema: TSchema;
  readonly errorResponseSchema:
    | typeof apiErrorSchema
    | typeof sharingApiErrorSchema
    | typeof reminderApiErrorSchema
    | typeof imageApiErrorSchema
    | typeof itemTransferApiErrorSchema
    | typeof folderApiErrorSchema
    | typeof pinnedStreamApiErrorSchema
    | typeof streamIconApiErrorSchema;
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
    id: 'streams.scopedEntries',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/streams/:streamId/scoped-entries',
    requestSchema: withMetadata(
      'scoped-stream-entries-request',
      Type.Object(
        { streamId: identifierSchema },
        { additionalProperties: false },
      ),
    ),
    responseSchema: scopedStreamEntriesResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    // #232: the same route with `?include=creators` (opt-in); the request
    // schema joins path parameter and query. Registered once by the API.
    id: 'streams.attributedEntries',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/streams/:streamId/scoped-entries',
    requestSchema: withMetadata(
      'attributed-stream-entries-request',
      Type.Object(
        {
          streamId: identifierSchema,
          include: Type.Literal(SCOPED_ENTRIES_INCLUDE_CREATORS),
        },
        { additionalProperties: false },
      ),
    ),
    responseSchema: attributedStreamEntriesResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'streams.scopedMutate',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/streams/:streamId/scoped-mutations',
    requestSchema: scopedOnlineMutationRequestSchema,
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
    requestSchema: entrySearchRequestSchema,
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
    // #382 (ADR-31 §5): scopes `read` and `images`; only attached images of
    // live entries.
    id: 'agent.images.index',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/agent/streams/:streamId/images',
    requestSchema: withMetadata(
      'agent-image-index-request',
      imageStreamParamsSchema,
    ),
    responseSchema: imageIndexResponseSchema,
    errorResponseSchema: imageApiErrorSchema,
  },
  {
    // Path plus optional `?variant=thumb|full` (default full).
    id: 'agent.images.get',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/agent/streams/:streamId/images/:imageId',
    requestSchema: withMetadata(
      'agent-image-get-request',
      Type.Object(
        {
          ...imagePathParamsSchema.properties,
          ...imageVariantQuerySchema.properties,
        },
        { additionalProperties: false },
      ),
    ),
    responseSchema: imageBytesResponseSchema,
    errorResponseSchema: imageApiErrorSchema,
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
    id: 'agent.state',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/agent/streams/:streamId/state',
    requestSchema: withMetadata(
      'agent-state-request',
      Type.Object(
        { streamId: identifierSchema },
        { additionalProperties: false },
      ),
    ),
    responseSchema: agentStreamStateResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'agent.mutate',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/agent/streams/:streamId/mutations',
    requestSchema: onlineMutationRequestSchema,
    responseSchema: onlineResultSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'agent.resolve',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/agent/streams/:streamId/mutations/resolve',
    requestSchema: onlineResolveRequestSchema,
    responseSchema: onlineResultSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'sharing.overview',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/sharing',
    requestSchema: withMetadata('sharing-overview-request', emptyObjectSchema),
    responseSchema: sharingOverviewResponseSchema,
    errorResponseSchema: sharingApiErrorSchema,
  },
  {
    id: 'invitations.create',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/streams/:streamId/invitations',
    requestSchema: invitationCreateRequestSchema,
    responseSchema: invitationCreateResponseSchema,
    errorResponseSchema: sharingApiErrorSchema,
  },
  {
    id: 'invitations.revoke',
    implementationStatus: 'implemented',
    method: 'DELETE',
    path: '/v1/streams/:streamId/invitations/:invitationId',
    requestSchema: invitationRevokeRequestSchema,
    responseSchema: noContentResponseSchema,
    errorResponseSchema: sharingApiErrorSchema,
  },
  {
    id: 'invitations.preview',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/invitations/preview',
    requestSchema: invitationTokenRequestSchema,
    responseSchema: invitationPreviewResponseSchema,
    errorResponseSchema: sharingApiErrorSchema,
  },
  {
    id: 'invitations.accept',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/invitations/accept',
    requestSchema: invitationTokenRequestSchema,
    responseSchema: invitationAcceptResponseSchema,
    errorResponseSchema: sharingApiErrorSchema,
  },
  {
    id: 'invitations.decline',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/invitations/decline',
    requestSchema: invitationTokenRequestSchema,
    responseSchema: noContentResponseSchema,
    errorResponseSchema: sharingApiErrorSchema,
  },
  {
    id: 'members.remove',
    implementationStatus: 'implemented',
    method: 'DELETE',
    path: '/v1/streams/:streamId/members/:username',
    requestSchema: memberRemoveRequestSchema,
    responseSchema: noContentResponseSchema,
    errorResponseSchema: sharingApiErrorSchema,
  },
  {
    id: 'streams.leave',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/streams/:streamId/leave',
    requestSchema: streamLeaveRequestSchema,
    responseSchema: noContentResponseSchema,
    errorResponseSchema: sharingApiErrorSchema,
  },
  {
    id: 'personalReminders.list',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/streams/:streamId/personal-reminders',
    requestSchema: withMetadata(
      'personal-reminders-request',
      Type.Object(
        { streamId: identifierSchema },
        { additionalProperties: false },
      ),
    ),
    responseSchema: personalRemindersResponseSchema,
    errorResponseSchema: reminderApiErrorSchema,
  },
  {
    id: 'personalReminders.put',
    implementationStatus: 'implemented',
    method: 'PUT',
    path: '/v1/streams/:streamId/entries/:entryId/personal-reminder',
    requestSchema: personalReminderPutRequestSchema,
    responseSchema: personalReminderResponseSchema,
    errorResponseSchema: reminderApiErrorSchema,
  },
  {
    id: 'personalReminders.delete',
    implementationStatus: 'implemented',
    method: 'DELETE',
    path: '/v1/streams/:streamId/entries/:entryId/personal-reminder',
    requestSchema: withMetadata(
      'personal-reminder-delete-request',
      personalReminderParamsSchema,
    ),
    responseSchema: noContentResponseSchema,
    errorResponseSchema: reminderApiErrorSchema,
  },
  {
    id: 'agent.personalReminders',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/agent/streams/:streamId/personal-reminders',
    requestSchema: withMetadata(
      'agent-personal-reminders-request',
      Type.Object(
        { streamId: identifierSchema },
        { additionalProperties: false },
      ),
    ),
    responseSchema: personalRemindersResponseSchema,
    errorResponseSchema: reminderApiErrorSchema,
  },
  {
    id: 'agent.personalReminderPut',
    implementationStatus: 'implemented',
    method: 'PUT',
    path: '/v1/agent/streams/:streamId/entries/:entryId/personal-reminder',
    requestSchema: personalReminderPutRequestSchema,
    responseSchema: personalReminderResponseSchema,
    errorResponseSchema: reminderApiErrorSchema,
  },
  {
    id: 'agent.personalReminderDelete',
    implementationStatus: 'implemented',
    method: 'DELETE',
    path: '/v1/agent/streams/:streamId/entries/:entryId/personal-reminder',
    requestSchema: withMetadata(
      'agent-personal-reminder-delete-request',
      personalReminderParamsSchema,
    ),
    responseSchema: noContentResponseSchema,
    errorResponseSchema: reminderApiErrorSchema,
  },
  {
    id: 'push.config',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/push/config',
    requestSchema: withMetadata('push-config-request', emptyObjectSchema),
    responseSchema: pushConfigResponseSchema,
    errorResponseSchema: reminderApiErrorSchema,
  },
  {
    id: 'push.list',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/account/push-subscriptions',
    requestSchema: withMetadata('push-list-request', emptyObjectSchema),
    responseSchema: pushListResponseSchema,
    errorResponseSchema: reminderApiErrorSchema,
  },
  {
    id: 'push.subscribe',
    implementationStatus: 'implemented',
    method: 'PUT',
    path: '/v1/account/push-subscriptions',
    requestSchema: pushSubscriptionRequestSchema,
    responseSchema: pushSubscriptionResponseSchema,
    errorResponseSchema: reminderApiErrorSchema,
  },
  {
    id: 'push.unsubscribe',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/account/push-subscriptions/remove',
    requestSchema: pushEndpointRequestSchema,
    responseSchema: noContentResponseSchema,
    errorResponseSchema: reminderApiErrorSchema,
  },
  {
    id: 'push.test',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/account/push-subscriptions/test',
    requestSchema: pushEndpointRequestSchema,
    responseSchema: pushTestResponseSchema,
    errorResponseSchema: reminderApiErrorSchema,
  },
  {
    // ADR-31 §4: body = raw JPEG/PNG/WebP bytes (`Content-Type` image/*,
    // at most IMAGE_LIMITS.maxUploadBytes); the request schema covers the
    // path. 201 on a new upload, 200 on an idempotent repeat.
    id: 'images.put',
    implementationStatus: 'implemented',
    method: 'PUT',
    path: '/v1/streams/:streamId/images/:imageId',
    requestSchema: imagePathParamsSchema,
    responseSchema: imageUploadResponseSchema,
    errorResponseSchema: imageApiErrorSchema,
  },
  {
    // Path plus optional `?variant=thumb|full` (default full).
    id: 'images.get',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/streams/:streamId/images/:imageId',
    requestSchema: withMetadata(
      'image-get-request',
      Type.Object(
        {
          ...imagePathParamsSchema.properties,
          ...imageVariantQuerySchema.properties,
        },
        { additionalProperties: false },
      ),
    ),
    responseSchema: imageBytesResponseSchema,
    errorResponseSchema: imageApiErrorSchema,
  },
  {
    id: 'images.index',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/streams/:streamId/images',
    requestSchema: imageStreamParamsSchema,
    responseSchema: imageIndexResponseSchema,
    errorResponseSchema: imageApiErrorSchema,
  },
  {
    id: 'images.mutate',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/streams/:streamId/image-mutations',
    requestSchema: imageMutationRequestSchema,
    responseSchema: onlineResultSchema,
    errorResponseSchema: imageApiErrorSchema,
  },
  {
    // #273 (ADR-34): fresh stream tokens of every writable stream.
    id: 'itemTransfers.targets',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/streams/:sourceStreamId/item-transfers/targets',
    requestSchema: itemTransferStreamParamsSchema,
    responseSchema: itemTransferTargetsResponseSchema,
    errorResponseSchema: itemTransferApiErrorSchema,
  },
  {
    id: 'itemTransfers.prepare',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/streams/:sourceStreamId/item-transfers/prepare',
    requestSchema: itemTransferPrepareRequestSchema,
    responseSchema: itemTransferPrepareResponseSchema,
    errorResponseSchema: itemTransferApiErrorSchema,
  },
  {
    id: 'itemTransfers.commit',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/streams/:sourceStreamId/item-transfers/commit',
    requestSchema: itemTransferCommitRequestSchema,
    responseSchema: itemTransferResultSchema,
    errorResponseSchema: itemTransferApiErrorSchema,
  },
  {
    id: 'itemTransfers.resolve',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/streams/:sourceStreamId/item-transfers/resolve',
    requestSchema: itemTransferOperationRequestSchema,
    responseSchema: itemTransferResultSchema,
    errorResponseSchema: itemTransferApiErrorSchema,
  },
  {
    id: 'itemTransfers.abort',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/streams/:sourceStreamId/item-transfers/abort',
    requestSchema: itemTransferOperationRequestSchema,
    responseSchema: itemTransferResultSchema,
    errorResponseSchema: itemTransferApiErrorSchema,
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
  {
    id: 'folders.list',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/folders',
    requestSchema: withMetadata('folders-list-request', emptyObjectSchema),
    responseSchema: folderStateSchema,
    errorResponseSchema: folderApiErrorSchema,
  },
  {
    id: 'folders.put',
    implementationStatus: 'implemented',
    method: 'PUT',
    path: '/v1/folders/:folderId',
    requestSchema: withMetadata(
      'folders-put-request',
      Type.Object(
        {
          folderId: folderIdSchema,
          name: folderNameSchema,
          revision: decimalCounterSchema,
        },
        { additionalProperties: false },
      ),
    ),
    responseSchema: folderStateSchema,
    errorResponseSchema: folderApiErrorSchema,
  },
  {
    id: 'folders.delete',
    implementationStatus: 'implemented',
    method: 'DELETE',
    path: '/v1/folders/:folderId',
    requestSchema: withMetadata(
      'folders-delete-request',
      Type.Object(
        { folderId: folderIdSchema, revision: decimalCounterSchema },
        { additionalProperties: false },
      ),
    ),
    responseSchema: folderStateSchema,
    errorResponseSchema: folderApiErrorSchema,
  },
  {
    id: 'folderAssignments.put',
    implementationStatus: 'implemented',
    method: 'PUT',
    path: '/v1/folder-assignments/:streamId',
    requestSchema: withMetadata(
      'folder-assignments-put-request',
      Type.Object(
        {
          streamId: identifierSchema,
          folderId: Type.Union([folderIdSchema, Type.Null()]),
          revision: decimalCounterSchema,
        },
        { additionalProperties: false },
      ),
    ),
    responseSchema: folderStateSchema,
    errorResponseSchema: folderApiErrorSchema,
  },
  {
    id: 'archivedStreams.list',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/archived-streams',
    requestSchema: withMetadata(
      'archived-streams-list-request',
      emptyObjectSchema,
    ),
    responseSchema: archivedStreamsResponseSchema,
    errorResponseSchema: folderApiErrorSchema,
  },
  {
    id: 'archivedStreams.put',
    implementationStatus: 'implemented',
    method: 'PUT',
    path: '/v1/archived-streams/:streamId',
    requestSchema: withMetadata(
      'archived-streams-put-request',
      Type.Object(
        { streamId: identifierSchema, archived: Type.Boolean() },
        { additionalProperties: false },
      ),
    ),
    responseSchema: archivedStreamsResponseSchema,
    errorResponseSchema: folderApiErrorSchema,
  },
  {
    id: 'pinnedStreams.list',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/pinned-streams',
    requestSchema: withMetadata(
      'pinned-streams-list-request',
      emptyObjectSchema,
    ),
    responseSchema: pinnedStreamsResponseSchema,
    errorResponseSchema: pinnedStreamApiErrorSchema,
  },
  {
    id: 'pinnedStreams.put',
    implementationStatus: 'implemented',
    method: 'PUT',
    path: '/v1/pinned-streams/:streamId',
    requestSchema: withMetadata(
      'pinned-streams-put-request',
      Type.Object(
        { streamId: identifierSchema, pinned: Type.Boolean() },
        { additionalProperties: false },
      ),
    ),
    responseSchema: pinnedStreamsResponseSchema,
    errorResponseSchema: pinnedStreamApiErrorSchema,
  },
  {
    id: 'hiddenOpenCounts.list',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/hidden-open-counts',
    requestSchema: withMetadata(
      'hidden-open-counts-list-request',
      emptyObjectSchema,
    ),
    responseSchema: hiddenOpenCountsResponseSchema,
    errorResponseSchema: folderApiErrorSchema,
  },
  {
    id: 'hiddenOpenCounts.put',
    implementationStatus: 'implemented',
    method: 'PUT',
    path: '/v1/hidden-open-counts/:streamId',
    requestSchema: withMetadata(
      'hidden-open-counts-put-request',
      Type.Object(
        { streamId: identifierSchema, hidden: Type.Boolean() },
        { additionalProperties: false },
      ),
    ),
    responseSchema: hiddenOpenCountsResponseSchema,
    errorResponseSchema: folderApiErrorSchema,
  },
  {
    id: 'streamPreviews.list',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/stream-previews',
    requestSchema: withMetadata(
      'stream-previews-list-request',
      emptyObjectSchema,
    ),
    responseSchema: streamPreviewsResponseSchema,
    errorResponseSchema: folderApiErrorSchema,
  },
  {
    id: 'deletedEntries.list',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/streams/:streamId/deleted-entries',
    requestSchema: withMetadata(
      'deleted-entries-list-request',
      Type.Object(
        { streamId: identifierSchema },
        { additionalProperties: false },
      ),
    ),
    responseSchema: deletedEntriesResponseSchema,
    errorResponseSchema: folderApiErrorSchema,
  },
  {
    id: 'deletedEntries.restore',
    implementationStatus: 'implemented',
    method: 'POST',
    path: '/v1/streams/:streamId/deleted-entries/restore',
    requestSchema: withMetadata(
      'deleted-entries-restore-request',
      Type.Object(
        {
          streamId: identifierSchema,
          entryId: identifierSchema,
          deletedAt: deletedAtSchema,
        },
        { additionalProperties: false },
      ),
    ),
    responseSchema: restoreEntryResponseSchema,
    errorResponseSchema: folderApiErrorSchema,
  },
  {
    id: 'streamIcons.list',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/stream-icons',
    requestSchema: withMetadata('stream-icons-list-request', emptyObjectSchema),
    responseSchema: streamIconsResponseSchema,
    errorResponseSchema: streamIconApiErrorSchema,
  },
  {
    id: 'streamIcons.put',
    implementationStatus: 'implemented',
    method: 'PUT',
    path: '/v1/stream-icons/:streamId',
    requestSchema: withMetadata(
      'stream-icons-put-request',
      Type.Object(
        {
          streamId: identifierSchema,
          emoji: Type.Union([streamIconEmojiSchema, Type.Null()]),
          color: streamIconColorSchema,
          imageId: Type.Optional(Type.Union([imageIdSchema, Type.Null()])),
        },
        { additionalProperties: false },
      ),
    ),
    responseSchema: streamIconSchema,
    errorResponseSchema: streamIconApiErrorSchema,
  },
  {
    id: 'streamIcons.delete',
    implementationStatus: 'implemented',
    method: 'DELETE',
    path: '/v1/stream-icons/:streamId',
    requestSchema: withMetadata(
      'stream-icons-delete-request',
      Type.Object(
        { streamId: identifierSchema },
        { additionalProperties: false },
      ),
    ),
    responseSchema: emptyObjectSchema,
    errorResponseSchema: streamIconApiErrorSchema,
  },
  {
    id: 'preferences.get',
    implementationStatus: 'implemented',
    method: 'GET',
    path: '/v1/preferences',
    requestSchema: withMetadata('preferences-get-request', emptyObjectSchema),
    responseSchema: preferencesResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
  {
    id: 'preferences.put',
    implementationStatus: 'implemented',
    method: 'PUT',
    path: '/v1/preferences',
    requestSchema: preferencesPutRequestSchema,
    responseSchema: preferencesResponseSchema,
    errorResponseSchema: apiErrorSchema,
  },
] as const satisfies readonly RouteContract[];

export type ContractExample = {
  readonly validRequest: unknown;
  readonly invalidRequest: unknown;
  readonly validResponse: unknown;
  /** 403 body of a route behind an extra token scope. */
  readonly forbiddenResponse?: unknown;
};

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
