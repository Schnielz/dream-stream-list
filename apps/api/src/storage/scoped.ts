import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import type {
  OnlineResult,
  ScopedOnlineMutationRequest,
} from '@dream-stream/contracts';
import type { DatabaseConnection } from './index.js';
import {
  OnlineConflict,
  applyGuardedMutation,
  authorizeSession,
  type MutationGuard,
} from './online.js';

/**
 * ADR-30 §4 Phase 2: a narrower conflict scope on opt-in routes. The
 * process epoch and the MAC key are random per writer start and live only
 * in memory, so a restart or restore invalidates every scoped token (like
 * the stream-token rotation of ADR-18); no column stores them.
 *
 * Token format (opaque for clients): `<revision>-<mac>`, the entry's
 * `changed_revision` or the stream's `order_revision` in decimal plus a
 * truncated HMAC-SHA-256 over kind, epoch, stream, entry and revision.
 * Why a MAC instead of a plain hash or plain `epoch.revision`: the server
 * must not hash under the write lock (AGENTS.md), so it verifies the MAC
 * *before* the lock and only compares integers inside it. A plain number
 * would let a buggy client replay a token of another entry, stream or a
 * pre-restart process with a coincidentally equal revision; the MAC binds
 * the revision to exactly what the server handed out, so a client can only
 * present revisions it actually read. Forging would grant no extra rights
 * anyway (the server compares against the current revision under the lock;
 * a member could simply read again), the MAC only keeps tokens unambiguous.
 */
export interface ScopedTokens {
  readonly epoch: string;
  entry(streamId: string, entryId: string, changedRevision: number): string;
  order(streamId: string, orderRevision: number): string;
  /** The revision the token stands for, or `null` if it is not ours. */
  entryRevision(
    streamId: string,
    entryId: string,
    token: string,
  ): number | null;
  orderRevision(streamId: string, token: string): number | null;
}

const tokenPattern = /^(0|[1-9][0-9]{0,14})-([A-Za-z0-9_-]{22})$/;

export function createScopedTokens(): ScopedTokens {
  const epoch = randomBytes(16).toString('base64url');
  const key = randomBytes(32);
  const mac = (...parts: (string | number)[]) =>
    createHmac('sha256', key)
      .update(parts.join('\0'))
      .digest('base64url')
      .slice(0, 22);
  const issue = (revision: number, ...parts: string[]) =>
    `${revision}-${mac(...parts, epoch, revision)}`;
  const verify = (token: string, ...parts: string[]): number | null => {
    const match = tokenPattern.exec(token);
    if (!match) return null;
    const revision = Number(match[1]);
    const expected = Buffer.from(mac(...parts, epoch, revision));
    const given = Buffer.from(match[2]!);
    return timingSafeEqual(expected, given) ? revision : null;
  };
  return {
    epoch,
    entry: (streamId, entryId, changedRevision) =>
      issue(changedRevision, 'entry', streamId, entryId),
    order: (streamId, orderRevision) => issue(orderRevision, 'order', streamId),
    entryRevision: (streamId, entryId, token) =>
      verify(token, 'entry', streamId, entryId),
    orderRevision: (streamId, token) => verify(token, 'order', streamId),
  };
}

/**
 * The route marker keeps receipts of both routes apart: the same operation
 * ID with a matching body can never be replayed over the other route.
 */
export function scopedRequestDigest(input: ScopedOnlineMutationRequest) {
  return createHash('sha256')
    .update(`scoped:1\n${JSON.stringify(input)}`)
    .digest('hex');
}

function readOrderRevision(db: DatabaseConnection, streamId: string): number {
  const row = db
    .prepare('SELECT order_revision FROM streams WHERE id = ?')
    .get(streamId) as { order_revision: number } | undefined;
  if (!row) throw new OnlineConflict('Stream unavailable');
  return row.order_revision;
}

/**
 * What the client claims to have read, decoded and MAC-checked before the
 * write lock; `null` marks a token that is not ours (stale epoch, other
 * entry/stream, tampered). The rejection itself waits for
 * `checkPrecondition`, so an exact receipt replay still wins.
 */
type ExpectedState =
  | { readonly scope: 'epoch'; readonly valid: boolean }
  | { readonly scope: 'order'; readonly orderRevision: number | null }
  | {
      readonly scope: 'entries';
      readonly entries: readonly (readonly [string, number | null])[];
    };

function expectedState(
  tokens: ScopedTokens,
  streamId: string,
  input: ScopedOnlineMutationRequest,
): ExpectedState {
  const { precondition } = input;
  if (precondition.scope === 'epoch')
    return { scope: 'epoch', valid: precondition.epoch === tokens.epoch };
  if (precondition.scope === 'order')
    return {
      scope: 'order',
      orderRevision: tokens.orderRevision(streamId, precondition.order),
    };
  return {
    scope: 'entries',
    entries: Object.entries(precondition.entries).map(
      ([entryId, token]) =>
        [entryId, tokens.entryRevision(streamId, entryId, token)] as const,
    ),
  };
}

function scopedGuard(
  db: DatabaseConnection,
  epoch: string,
  streamId: string,
  expected: ExpectedState,
  digest: string,
): MutationGuard {
  // Read under the write lock by `checkPrecondition`, before any change.
  let orderRevision: number | null = null;
  const currentOrderRevision = () =>
    (orderRevision ??= readOrderRevision(db, streamId));
  return {
    digest,
    // Under the lock: integer comparisons only, no hashing.
    checkPrecondition: () => {
      if (expected.scope === 'epoch') {
        if (!expected.valid) throw new OnlineConflict('Stale epoch');
      } else if (expected.scope === 'order') {
        if (expected.orderRevision !== currentOrderRevision())
          throw new OnlineConflict('Stale order');
      } else {
        const read = db.prepare(
          'SELECT changed_revision FROM entries WHERE id = ? AND stream_id = ? AND is_deleted = 0',
        );
        for (const [entryId, revision] of expected.entries) {
          const row = read.get(entryId, streamId) as
            { changed_revision: number } | undefined;
          if (revision === null || row?.changed_revision !== revision)
            throw new OnlineConflict('Stale entry');
        }
      }
      currentOrderRevision();
    },
    // Content changes to other entries do not block; any order change
    // (create, delete, reorder, undo) or a writer restart does. A classic
    // delete has no epoch/orderRevisionAfter and stays undoable only over
    // the classic route (ADR-30 §4).
    undoAllowed: (_deletion, snapshot) =>
      snapshot.epoch === epoch &&
      snapshot.orderRevisionAfter === currentOrderRevision(),
    // Every delete increments `order_revision` by exactly one.
    undoSnapshotExtra: () => ({
      epoch,
      orderRevisionAfter: currentOrderRevision() + 1,
    }),
  };
}

/** Session access, receipts and domain rules as on the classic route. */
export function mutateScoped(
  db: DatabaseConnection,
  tokens: ScopedTokens,
  sessionHash: string,
  now: string,
  streamId: string,
  input: ScopedOnlineMutationRequest,
): OnlineResult {
  // MAC checks and the request digest happen here, before the write lock.
  const expected = expectedState(tokens, streamId, input);
  const digest = scopedRequestDigest(input);
  return applyGuardedMutation(
    db,
    now,
    streamId,
    input,
    scopedGuard(db, tokens.epoch, streamId, expected, digest),
    () => authorizeSession(db, sessionHash, now, streamId),
  );
}
