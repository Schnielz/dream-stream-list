import { createHash, randomUUID } from 'node:crypto';
import {
  duesEqual,
  isTimedDue,
  isValidDue,
  isValidRemind,
  remindsEqual,
  type Due,
  type Remind,
  type ReminderUnit,
  type OnlineCommand,
  type Price,
  type OnlineMutationRequest,
  type OnlineResult,
} from '@dream-stream/contracts';
import { InvalidRequestError } from '../auth/agent-token.js';
import type { DatabaseConnection } from './index.js';

export class OnlineConflict extends Error {}
export class OnlineAccessError extends Error {
  constructor(readonly status: 401 | 403) {
    super('Access denied');
  }
}
interface StoredResult {
  request_digest: string | null;
  result_json: string;
  undo_json: string | null;
}
/**
 * Who executes an operation (ADR-28 §4). Receipts, replay, resolve and undo
 * are bound to the actor: `''` is the app session, otherwise the token ID.
 */
export interface OnlineActor {
  readonly key: string;
  readonly tokenId: string | null;
}
export const APP_ACTOR: OnlineActor = { key: '', tokenId: null };
/**
 * The caller's verified access to one stream, established inside the write
 * transaction. The optional checks let the agent path add its rights
 * (ADR-28 §3) at the two places the order of checks requires.
 */
export interface OnlineAccess {
  readonly userId: string;
  readonly precondition: string;
  readonly order: string[];
  readonly actor: OnlineActor;
  /** Rights by command kind: before receipt lookup and precondition. */
  readonly checkCommand?: (command: OnlineCommand) => void;
  /** Rights that depend on stored data: after the precondition matched. */
  readonly checkCurrent?: (command: OnlineCommand) => void;
}
export interface UndoSnapshot {
  // Existing B2 receipts remain readable without a schema migration.
  entryId?: string;
  entryIds?: string[];
  order: string[];
  /** ADR-30 Phase 2: set only by a delete over the scoped route. */
  epoch?: string;
  orderRevisionAfter?: number;
}
/**
 * How one route checks a request against the stored state (ADR-18 classic
 * stream token, ADR-30 Phase 2 scoped tokens). Everything else of a write –
 * access, receipts, domain rules and undo window – is shared.
 */
export interface MutationGuard {
  /** Request digest, computed before the write lock. */
  readonly digest: string;
  /** After the receipt lookup; throws `OnlineConflict` when stale. */
  readonly checkPrecondition: (access: OnlineAccess) => void;
  /** Whether the stored delete may still be undone (window checked apart). */
  readonly undoAllowed: (
    deletion: OnlineResult,
    snapshot: UndoSnapshot,
    access: OnlineAccess,
  ) => boolean;
  /** Fields stored with a delete's undo snapshot. */
  readonly undoSnapshotExtra: () => Pick<
    UndoSnapshot,
    'epoch' | 'orderRevisionAfter'
  >;
}
/** ADR-18: the opaque stream token, rotated by every write. */
function classicGuard(input: OnlineMutationRequest): MutationGuard {
  return {
    digest: requestDigest(input),
    checkPrecondition: (access) => {
      if (access.precondition !== input.precondition)
        throw new OnlineConflict('Stale precondition');
    },
    undoAllowed: (deletion, _snapshot, access) =>
      deletion.precondition === access.precondition,
    undoSnapshotExtra: () => ({}),
  };
}

/**
 * Price columns for an item's content; headings and items without a price
 * store NULL for both (schema 5 CHECKs keep the pair consistent).
 */
export function priceColumns(
  command: Extract<OnlineCommand, { kind: 'create' | 'edit' }>,
): [number | null, string | null] {
  const price: Price | undefined =
    command.type === 'item' ? command.content.price : undefined;
  return price ? [price.amountMinor, price.currency] : [null, null];
}

/**
 * #125 due columns for an item's content: `[due_date, due_at, due_tz]`.
 * Headings and items without a due store NULL for all three (schema 7).
 */
export function dueColumns(
  command: Extract<OnlineCommand, { kind: 'create' | 'edit' }>,
): [string | null, string | null, string | null] {
  const due: Due | undefined =
    command.type === 'item' ? command.content.due : undefined;
  if (!due) return [null, null, null];
  return isTimedDue(due) ? [null, due.at, due.zone] : [due.date, null, null];
}

/** Read side of `dueColumns`: `{ due }` only when one is stored. */
export function dueOfRow(row: {
  readonly due_date: string | null;
  readonly due_at: string | null;
  readonly due_tz: string | null;
}): { due?: Due } {
  if (row.due_date !== null) return { due: { date: row.due_date } };
  if (row.due_at !== null && row.due_tz !== null)
    return { due: { at: row.due_at, zone: row.due_tz } };
  return {};
}

/**
 * #262 shared reminder columns `[remind_value, remind_unit, remind_tz]`;
 * headings and items without a reminder store NULL (schema 9).
 */
export function remindColumns(
  command: Extract<OnlineCommand, { kind: 'create' | 'edit' }>,
): [number | null, ReminderUnit | null, string | null] {
  const remind: Remind | undefined =
    command.type === 'item' ? command.content.remind : undefined;
  if (!remind) return [null, null, null];
  return [remind.before.value, remind.before.unit, remind.zone];
}

/** Read side of `remindColumns`: `{ remind }` only when one is stored. */
export function remindOfRow(row: {
  readonly remind_value: number | null;
  readonly remind_unit: string | null;
  readonly remind_tz: string | null;
}): { remind?: Remind } {
  if (
    row.remind_value === null ||
    row.remind_unit === null ||
    row.remind_tz === null
  )
    return {};
  return {
    remind: {
      before: {
        value: row.remind_value,
        unit: row.remind_unit as ReminderUnit,
      },
      zone: row.remind_tz,
    },
  };
}

/**
 * ADR-33 §4 „scharf ab“: the server time of the last change of `due` or
 * `remind` by value; NULL without a due. Text, checkmark, price, delete and
 * undo keep it. Read inside the write transaction, right before the edit.
 */
export function dueRemindChangedAt(
  db: DatabaseConnection,
  streamId: string,
  command: Extract<OnlineCommand, { kind: 'create' | 'edit' }>,
  now: string,
): string | null {
  if (command.type !== 'item' || !command.content.due) return null;
  if (command.kind === 'create') return now;
  const stored = db
    .prepare(
      `SELECT due_date, due_at, due_tz, remind_value, remind_unit, remind_tz, due_remind_changed_at
       FROM entries WHERE id = ? AND stream_id = ? AND is_deleted = 0`,
    )
    .get(command.entryId, streamId) as
    | {
        due_date: string | null;
        due_at: string | null;
        due_tz: string | null;
        remind_value: number | null;
        remind_unit: string | null;
        remind_tz: string | null;
        due_remind_changed_at: string | null;
      }
    | undefined;
  if (!stored) return now;
  const unchanged =
    duesEqual(dueOfRow(stored).due, command.content.due) &&
    remindsEqual(remindOfRow(stored).remind, command.content.remind);
  return unchanged ? stored.due_remind_changed_at : now;
}

/**
 * ADR-32 §2 / ADR-33 §1: the schema bounds the form of `due` and `remind`;
 * real calendar days, known zones and „remind needs a due“ are checked
 * here, once for every route (classic, scoped, agent), before the receipt
 * lookup and the write transaction. The schema 7/8 CHECKs are only the last
 * line and never reachable as a 500.
 */
export function assertValidContent(command: OnlineCommand): void {
  if (
    (command.kind !== 'create' && command.kind !== 'edit') ||
    command.type !== 'item'
  )
    return;
  const { due, remind } = command.content;
  if (due !== undefined && !isValidDue(due))
    throw new InvalidRequestError('Invalid due date.');
  if (remind === undefined) return;
  if (due === undefined)
    throw new InvalidRequestError('A reminder requires a due date.');
  if (!isValidRemind(remind))
    throw new InvalidRequestError('Invalid reminder.');
}

/** Session generation, write permission, CAS, domain and receipt share one lock. */
export function mutateOnline(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
  input: OnlineMutationRequest,
): OnlineResult {
  return applyOnlineMutation(db, now, streamId, input, () =>
    authorizeSession(db, sessionHash, now, streamId),
  );
}
/**
 * One `BEGIN IMMEDIATE` transaction: access (`authorize`) → rights by
 * command kind → receipt (exact replay) → precondition → rights on stored
 * data → domain write → receipt. Receipts are bound to the actor.
 */
export function applyOnlineMutation(
  db: DatabaseConnection,
  now: string,
  streamId: string,
  input: OnlineMutationRequest,
  authorize: () => OnlineAccess,
): OnlineResult {
  return applyGuardedMutation(
    db,
    now,
    streamId,
    input,
    classicGuard(input),
    authorize,
  );
}
/** The shared write path behind every route; `guard` decides staleness. */
export function applyGuardedMutation(
  db: DatabaseConnection,
  now: string,
  streamId: string,
  input: { readonly operationId: string; readonly command: OnlineCommand },
  guard: MutationGuard,
  authorize: () => OnlineAccess,
): OnlineResult {
  assertValidContent(input.command);
  return db
    .transaction(() => {
      const access = authorize();
      const { userId, order, actor } = access;
      access.checkCommand?.(input.command);
      const existing = readResult(
        db,
        userId,
        streamId,
        actor,
        input.operationId,
      );
      if (existing) {
        if (
          existing.request_digest !== null &&
          existing.request_digest !== guard.digest
        )
          throw new OnlineConflict('Operation ID reused');
        return JSON.parse(existing.result_json) as OnlineResult;
      }
      guard.checkPrecondition(access);
      access.checkCurrent?.(input.command);
      const command = input.command;
      const next = randomUUID();
      let undo: OnlineResult['undo'] = null;
      let snapshot: UndoSnapshot | null = null;
      if (command.kind === 'create') {
        const entryId = randomUUID();
        db.prepare(
          `INSERT INTO entries (id, stream_id, entry_type, created_at, creator_user_id, text_content, is_completed, price_amount_minor, price_currency, due_date, due_at, due_tz, remind_value, remind_unit, remind_tz, due_remind_changed_at, changed_revision, created_by_token_id, changed_by_token_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT revision + 1 FROM streams WHERE id = ?), ?, ?)`,
        ).run(
          entryId,
          streamId,
          command.type,
          now,
          userId,
          command.content.text,
          command.type === 'item' ? Number(command.content.checked) : null,
          ...priceColumns(command),
          ...dueColumns(command),
          ...remindColumns(command),
          dueRemindChangedAt(db, streamId, command, now),
          streamId,
          actor.tokenId,
          actor.tokenId,
        );
        order.push(entryId);
      } else if (command.kind === 'edit') {
        const changedAt = dueRemindChangedAt(db, streamId, command, now);
        // Due and shared reminder go in the same UPDATE: removing the due
        // removes the reminder (ADR-33 §1, schema 9 CHECK).
        const updated = db
          .prepare(
            `UPDATE entries SET text_content = ?, is_completed = ?, price_amount_minor = ?, price_currency = ?, due_date = ?, due_at = ?, due_tz = ?, remind_value = ?, remind_unit = ?, remind_tz = ?, due_remind_changed_at = ?, changed_revision = (SELECT revision + 1 FROM streams WHERE id = ?), changed_by_token_id = ? WHERE id = ? AND stream_id = ? AND entry_type = ? AND is_deleted = 0`,
          )
          .run(
            command.content.text,
            command.type === 'item' ? Number(command.content.checked) : null,
            ...priceColumns(command),
            ...dueColumns(command),
            ...remindColumns(command),
            changedAt,
            streamId,
            actor.tokenId,
            command.entryId,
            streamId,
            command.type,
          );
        if (updated.changes !== 1)
          throw new OnlineConflict('Entry unavailable');
      } else if (command.kind === 'reorder') {
        if (
          command.order.length !== order.length ||
          new Set(command.order).size !== order.length ||
          command.order.some((id) => !order.includes(id))
        )
          throw new OnlineConflict(
            'Order must contain every live entry exactly once',
          );
        order.splice(0, order.length, ...command.order);
      } else if (command.kind === 'delete' || command.kind === 'deleteMany') {
        const ids =
          command.kind === 'delete' ? [command.entryId] : command.entryIds;
        if (
          !ids.length ||
          new Set(ids).size !== ids.length ||
          ids.some((id) => !order.includes(id))
        )
          throw new OnlineConflict('Entry unavailable');
        snapshot = {
          entryIds: ids,
          order: [...order],
          ...guard.undoSnapshotExtra(),
        };
        const remove = db.prepare(
          `UPDATE entries SET is_deleted = 1, deleted_at = ?, changed_revision = (SELECT revision + 1 FROM streams WHERE id = ?), changed_by_token_id = ? WHERE id = ? AND stream_id = ? AND is_deleted = 0`,
        );
        for (const id of ids) {
          if (
            remove.run(now, streamId, actor.tokenId, id, streamId).changes !== 1
          )
            throw new OnlineConflict('Entry unavailable');
        }
        const deleting = new Set(ids);
        const remaining = order.filter((id) => !deleting.has(id));
        order.splice(0, order.length, ...remaining);
        undo = {
          deleteOperationId: input.operationId,
          expiresAt: new Date(Date.parse(now) + 5000).toISOString(),
        };
      } else {
        const stored = readResult(
          db,
          userId,
          streamId,
          actor,
          command.deleteOperationId,
        );
        const deletion = stored
          ? (JSON.parse(stored.result_json) as OnlineResult)
          : null;
        if (
          !stored?.undo_json ||
          !deletion?.undo ||
          Date.parse(deletion.undo.expiresAt) <= Date.parse(now)
        )
          throw new OnlineConflict('Undo unavailable');
        const deleted = JSON.parse(stored.undo_json) as UndoSnapshot;
        if (!guard.undoAllowed(deletion, deleted, access))
          throw new OnlineConflict('Undo unavailable');
        const ids =
          deleted.entryIds ?? (deleted.entryId ? [deleted.entryId] : []);
        if (!ids.length) throw new OnlineConflict('Undo unavailable');
        const restore = db.prepare(
          `UPDATE entries SET is_deleted = 0, deleted_at = NULL, changed_revision = (SELECT revision + 1 FROM streams WHERE id = ?), changed_by_token_id = ? WHERE id = ? AND stream_id = ? AND is_deleted = 1`,
        );
        for (const id of ids) {
          if (restore.run(streamId, actor.tokenId, id, streamId).changes !== 1)
            throw new OnlineConflict('Undo unavailable');
        }
        order.splice(0, order.length, ...deleted.order);
      }
      db.prepare(
        'UPDATE streams SET precondition = ?, revision = revision + 1, order_revision = order_revision + ?, active_order_json = ? WHERE id = ?',
      ).run(
        next,
        command.kind === 'edit' ? 0 : 1,
        JSON.stringify(order),
        streamId,
      );
      const result: OnlineResult = {
        operationId: input.operationId,
        outcome: 'applied',
        precondition: next,
        undo,
      };
      db.prepare(
        'INSERT INTO online_results (user_id, stream_id, actor_key, token_id, operation_id, request_digest, result_json, undo_json, command_kind, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(
        userId,
        streamId,
        actor.key,
        actor.tokenId,
        input.operationId,
        guard.digest,
        JSON.stringify(result),
        snapshot ? JSON.stringify(snapshot) : null,
        command.kind,
        now,
      );
      return result;
    })
    .immediate();
}
/**
 * Resolve is a cancellation barrier, never a replay: absent IDs are sealed.
 * `sealAlso` runs in the same transaction when this call writes the seal
 * (#273: an open item transfer of the same key is cancelled with it).
 */
export function resolveOnline(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
  operationId: string,
  sealAlso?: (userId: string) => void,
): OnlineResult {
  return applyOnlineResolve(
    db,
    now,
    streamId,
    operationId,
    () => authorizeSession(db, sessionHash, now, streamId),
    sealAlso,
  );
}
/** Seals or reports `operationId` within the caller's own actor scope. */
export function applyOnlineResolve(
  db: DatabaseConnection,
  now: string,
  streamId: string,
  operationId: string,
  authorize: () => OnlineAccess,
  sealAlso?: (userId: string) => void,
): OnlineResult {
  return db
    .transaction(() => {
      const { userId, precondition, actor } = authorize();
      const existing = readResult(db, userId, streamId, actor, operationId);
      if (existing) return JSON.parse(existing.result_json) as OnlineResult;
      const result: OnlineResult = {
        operationId,
        outcome: 'cancelled',
        precondition,
        undo: null,
      };
      db.prepare(
        "INSERT INTO online_results (user_id, stream_id, actor_key, token_id, operation_id, request_digest, result_json, command_kind, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?, 'resolve', ?)",
      ).run(
        userId,
        streamId,
        actor.key,
        actor.tokenId,
        operationId,
        JSON.stringify(result),
        now,
      );
      sealAlso?.(userId);
      return result;
    })
    .immediate();
}
function requestDigest(input: OnlineMutationRequest): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}
function readResult(
  db: DatabaseConnection,
  userId: string,
  streamId: string,
  actor: OnlineActor,
  operationId: string,
) {
  return db
    .prepare(
      'SELECT request_digest, result_json, undo_json FROM online_results WHERE user_id = ? AND stream_id = ? AND actor_key = ? AND operation_id = ?',
    )
    .get(userId, streamId, actor.key, operationId) as StoredResult | undefined;
}
export function authorizeSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
): OnlineAccess {
  const session = db
    .prepare(
      `SELECT sessions.user_id FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.session_token_hash = ? AND sessions.revoked_at IS NULL AND sessions.expires_at > ? AND sessions.auth_generation = users.auth_generation`,
    )
    .get(sessionHash, now) as { user_id: string } | undefined;
  if (!session) throw new OnlineAccessError(401);
  const stream = db
    .prepare(
      `SELECT streams.precondition, streams.active_order_json, stream_members.role FROM streams JOIN stream_members ON streams.id = stream_members.stream_id WHERE streams.id = ? AND stream_members.user_id = ? AND streams.deleted_at IS NULL`,
    )
    .get(streamId, session.user_id) as
    | { precondition: string; active_order_json: string; role: string }
    | undefined;
  if (!stream || stream.role === 'viewer') throw new OnlineAccessError(403);
  return {
    userId: session.user_id,
    precondition: stream.precondition,
    order: JSON.parse(stream.active_order_json) as string[],
    actor: APP_ACTOR,
  };
}
