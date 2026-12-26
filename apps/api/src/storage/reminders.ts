import { createHash, randomUUID } from 'node:crypto';
import {
  PERSONAL_REMINDER_LIMIT,
  reminderFireAt,
  type Due,
  type PersonalReminder,
  type RemindBefore,
  type ReminderUnit,
} from '@dream-stream/contracts';
import { isArchivedFor } from './archived-streams.js';
import {
  STREAM_SCOPE_SQL,
  authenticateAgentToken,
  streamScopeOf,
  streamScopeParameters,
  type AgentPrincipal,
} from './agent-tokens.js';
import type { DatabaseConnection } from './index.js';
import { OnlineAccessError, dueOfRow, remindOfRow } from './online.js';
import { InvalidRequestError } from '../auth/agent-token.js';

/**
 * #262 (ADR-33 §3–§5): personal reminders, push subscriptions, the VAPID
 * key row and the planner's reads and short writes. Every write is one
 * short `BEGIN IMMEDIATE` transaction; no crypto or network inside.
 */

export class NotFoundError extends Error {}
export class ReminderLimitError extends Error {
  constructor() {
    super('Too many personal reminders.');
  }
}
export class PushSubscriptionConflictError extends Error {
  constructor() {
    super('Push subscription conflict.');
  }
}

/** At most this many subscriptions per account (oldest unsuccessful first out). */
export const PUSH_SUBSCRIPTION_LIMIT = 10;

export interface ReminderAccount {
  readonly userId: string;
  readonly sessionId: string | null;
}

const SESSION_SQL = `SELECT sessions.id AS session_id, sessions.user_id FROM sessions
  JOIN users ON users.id = sessions.user_id
  WHERE sessions.session_token_hash = ? AND sessions.revoked_at IS NULL
    AND sessions.expires_at > ? AND sessions.auth_generation = users.auth_generation`;

export function sessionAccount(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): ReminderAccount {
  const row = db.prepare(SESSION_SQL).get(sessionHash, now) as
    { session_id: string; user_id: string } | undefined;
  if (!row) throw new OnlineAccessError(401);
  return { userId: row.user_id, sessionId: row.session_id };
}

/** Member of the live stream (any role) – personal data needs no write role. */
function requireMember(
  db: DatabaseConnection,
  userId: string,
  streamId: string,
  principal?: AgentPrincipal,
): void {
  const scope = principal ? streamScopeOf(principal) : null;
  const row = db
    .prepare(
      `SELECT 1 FROM streams JOIN stream_members ON stream_members.stream_id = streams.id
       WHERE streams.id = ? AND stream_members.user_id = ? AND streams.deleted_at IS NULL
         ${scope ? `AND ${STREAM_SCOPE_SQL}` : ''}`,
    )
    .get(streamId, userId, ...(scope ? streamScopeParameters(scope) : []));
  if (!row) throw new OnlineAccessError(403);
}

export function agentAccount(
  db: DatabaseConnection,
  tokenHash: string,
  now: string,
): { readonly account: ReminderAccount; readonly principal: AgentPrincipal } {
  const principal = authenticateAgentToken(db, tokenHash, now);
  if (!principal) throw new OnlineAccessError(401);
  return { account: { userId: principal.userId, sessionId: null }, principal };
}

const reminderOf = (row: {
  entry_id: string;
  before_value: number;
  before_unit: string;
  zone: string;
}): PersonalReminder => ({
  entryId: row.entry_id,
  before: {
    value: row.before_value,
    unit: row.before_unit as ReminderUnit,
  },
  zone: row.zone,
});

/** Only the caller's own rows, only for live entries of the stream. */
export function listPersonalReminders(
  db: DatabaseConnection,
  resolve: () => { account: ReminderAccount; principal?: AgentPrincipal },
  streamId: string,
): PersonalReminder[] {
  return db.transaction(() => {
    const { account, principal } = resolve();
    requireMember(db, account.userId, streamId, principal);
    const rows = db
      .prepare(
        `SELECT personal_reminders.entry_id, before_value, before_unit, zone
         FROM personal_reminders JOIN entries ON entries.id = personal_reminders.entry_id
         WHERE personal_reminders.user_id = ? AND personal_reminders.stream_id = ?
           AND entries.stream_id = personal_reminders.stream_id AND entries.is_deleted = 0
         ORDER BY personal_reminders.entry_id`,
      )
      .all(account.userId, streamId) as {
      entry_id: string;
      before_value: number;
      before_unit: string;
      zone: string;
    }[];
    return rows.map(reminderOf);
  })();
}

function requireEntry(
  db: DatabaseConnection,
  streamId: string,
  entryId: string,
): {
  entry_type: string;
  is_deleted: number;
  due_date: string | null;
  due_at: string | null;
} {
  const entry = db
    .prepare(
      'SELECT entry_type, is_deleted, due_date, due_at FROM entries WHERE id = ? AND stream_id = ?',
    )
    .get(entryId, streamId) as
    | {
        entry_type: string;
        is_deleted: number;
        due_date: string | null;
        due_at: string | null;
      }
    | undefined;
  if (!entry) throw new NotFoundError('Entry not found.');
  return entry;
}

/**
 * Idempotent `PUT`: a live item of this stream with a due date; the same
 * span and zone as stored changes nothing (`armed_at` stays).
 */
export function putPersonalReminder(
  db: DatabaseConnection,
  resolve: () => { account: ReminderAccount; principal?: AgentPrincipal },
  now: string,
  streamId: string,
  entryId: string,
  value: { readonly before: RemindBefore; readonly zone: string },
): PersonalReminder {
  return db
    .transaction(() => {
      const { account, principal } = resolve();
      requireMember(db, account.userId, streamId, principal);
      const entry = requireEntry(db, streamId, entryId);
      if (entry.is_deleted === 1) throw new NotFoundError('Entry not found.');
      if (entry.entry_type !== 'item')
        throw new InvalidRequestError('Headings have no reminders.');
      if (entry.due_date === null && entry.due_at === null)
        throw new InvalidRequestError('A reminder requires a due date.');
      const stored = db
        .prepare(
          'SELECT before_value, before_unit, zone FROM personal_reminders WHERE user_id = ? AND entry_id = ?',
        )
        .get(account.userId, entryId) as
        { before_value: number; before_unit: string; zone: string } | undefined;
      if (
        stored &&
        stored.before_value === value.before.value &&
        stored.before_unit === value.before.unit &&
        stored.zone === value.zone
      )
        return {
          entryId,
          before: value.before,
          zone: value.zone,
        };
      if (!stored) {
        const { count } = db
          .prepare(
            'SELECT COUNT(*) AS count FROM personal_reminders WHERE user_id = ?',
          )
          .get(account.userId) as { count: number };
        if (count >= PERSONAL_REMINDER_LIMIT) throw new ReminderLimitError();
      }
      db.prepare(
        `INSERT INTO personal_reminders (user_id, entry_id, stream_id, before_value, before_unit, zone, armed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, entry_id) DO UPDATE SET
           stream_id = excluded.stream_id, before_value = excluded.before_value,
           before_unit = excluded.before_unit, zone = excluded.zone, armed_at = excluded.armed_at`,
      ).run(
        account.userId,
        entryId,
        streamId,
        value.before.value,
        value.before.unit,
        value.zone,
        now,
      );
      return {
        entryId,
        before: value.before,
        zone: value.zone,
      };
    })
    .immediate();
}

/** Idempotent `DELETE`; an unknown entry of this stream is 404. */
export function deletePersonalReminder(
  db: DatabaseConnection,
  resolve: () => { account: ReminderAccount; principal?: AgentPrincipal },
  streamId: string,
  entryId: string,
): void {
  db.transaction(() => {
    const { account, principal } = resolve();
    requireMember(db, account.userId, streamId, principal);
    requireEntry(db, streamId, entryId);
    db.prepare(
      'DELETE FROM personal_reminders WHERE user_id = ? AND entry_id = ? AND stream_id = ?',
    ).run(account.userId, entryId, streamId);
  }).immediate();
}

/** ADR-33 §3: in the transaction that deletes the membership row. */
export function deletePersonalRemindersOfMember(
  db: DatabaseConnection,
  streamId: string,
  userId: string,
): void {
  db.prepare(
    'DELETE FROM personal_reminders WHERE stream_id = ? AND user_id = ?',
  ).run(streamId, userId);
}

/** ADR-33 §3: in the transaction that deletes the stream. */
export function deletePersonalRemindersOfStream(
  db: DatabaseConnection,
  streamId: string,
): void {
  db.prepare('DELETE FROM personal_reminders WHERE stream_id = ?').run(
    streamId,
  );
}

// --- Push subscriptions (ADR-33 §5) ----------------------------------------

export const endpointHash = (endpoint: string): string =>
  createHash('sha256').update(endpoint, 'utf8').digest('hex');

export interface SubscriptionInput {
  /** Already normalised and allowlisted. */
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
  readonly zone: string;
}

/**
 * Upsert over the endpoint. Same keys: moved to the caller's account and
 * session (a change of either gets a new `id`, so pending retries of the
 * old binding fail their recheck). Other keys: conflict, row unchanged.
 */
export function upsertPushSubscription(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  input: SubscriptionInput,
): void {
  const hash = endpointHash(input.endpoint);
  db.transaction(() => {
    const account = sessionAccount(db, sessionHash, now);
    let current: string;
    const stored = db
      .prepare(
        'SELECT id, user_id, session_id, p256dh, auth FROM push_subscriptions WHERE endpoint = ?',
      )
      .get(input.endpoint) as
      | {
          id: string;
          user_id: string;
          session_id: string;
          p256dh: string;
          auth: string;
        }
      | undefined;
    if (stored) {
      if (stored.p256dh !== input.p256dh || stored.auth !== input.auth)
        throw new PushSubscriptionConflictError();
      if (
        stored.user_id === account.userId &&
        stored.session_id === account.sessionId
      ) {
        db.prepare('UPDATE push_subscriptions SET zone = ? WHERE id = ?').run(
          input.zone,
          stored.id,
        );
        return;
      }
      current = `push-${randomUUID()}`;
      db.prepare(
        `UPDATE push_subscriptions SET id = ?, user_id = ?, session_id = ?, zone = ?,
           failure_count = 0, last_success_at = NULL WHERE id = ?`,
      ).run(current, account.userId, account.sessionId, input.zone, stored.id);
    } else {
      current = `push-${randomUUID()}`;
      db.prepare(
        `INSERT INTO push_subscriptions (id, user_id, session_id, endpoint, endpoint_hash, p256dh, auth, zone, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        current,
        account.userId,
        account.sessionId,
        input.endpoint,
        hash,
        input.p256dh,
        input.auth,
        input.zone,
        now,
      );
    }
    evictSurplusSubscriptions(db, account.userId, current);
  }).immediate();
}

/**
 * Keeps at most {@link PUSH_SUBSCRIPTION_LIMIT} devices per account. The
 * device just registered (`keep`) is never evicted – it was answered with
 * `registered: true`. Out first: devices without any success (oldest
 * first), then the one whose last success lies furthest back.
 */
function evictSurplusSubscriptions(
  db: DatabaseConnection,
  userId: string,
  keep: string,
): void {
  const others = db
    .prepare(
      `SELECT id FROM push_subscriptions WHERE user_id = ? AND id <> ?
       ORDER BY last_success_at IS NOT NULL, last_success_at, created_at, id`,
    )
    .all(userId, keep) as { id: string }[];
  const surplus = Math.max(0, others.length + 1 - PUSH_SUBSCRIPTION_LIMIT);
  const remove = db.prepare('DELETE FROM push_subscriptions WHERE id = ?');
  for (const { id } of others.slice(0, surplus)) remove.run(id);
}

/** Own subscriptions only; idempotent. */
export function removePushSubscription(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  endpoint: string,
): void {
  db.transaction(() => {
    const account = sessionAccount(db, sessionHash, now);
    db.prepare(
      'DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?',
    ).run(endpoint, account.userId);
  }).immediate();
}

/**
 * #358 (ADR-33 §5): endpoints of THIS session's own registered devices
 * (never another session's, even of the same account) so a device can
 * detect that its endpoint was evicted (410/404) and re-subscribe. Session
 * scope follows `sessionAccount`'s own session row, like every other
 * device read; an empty result is normal, not an error.
 */
export function sessionPushSubscriptionEndpoints(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): string[] {
  return db.transaction(() => {
    const account = sessionAccount(db, sessionHash, now);
    const rows = db
      .prepare(
        'SELECT endpoint FROM push_subscriptions WHERE session_id = ? AND user_id = ?',
      )
      .all(account.sessionId, account.userId) as { endpoint: string }[];
    return rows.map((row) => row.endpoint);
  })();
}

export interface StoredSubscription {
  readonly id: string;
  readonly userId: string;
  readonly sessionId: string;
  readonly endpoint: string;
  readonly endpointHash: string;
  readonly p256dh: string;
  readonly auth: string;
  readonly zone: string;
}

/** The caller's own subscription for `endpoint` (test push). */
export function ownPushSubscription(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  endpoint: string,
): StoredSubscription | undefined {
  return db.transaction(() => {
    const account = sessionAccount(db, sessionHash, now);
    const row = db
      .prepare(
        `SELECT id, user_id, session_id, endpoint, endpoint_hash, p256dh, auth, zone
         FROM push_subscriptions WHERE endpoint = ? AND user_id = ?`,
      )
      .get(endpoint, account.userId) as SubscriptionRow | undefined;
    return row && subscriptionOf(row);
  })();
}

interface SubscriptionRow {
  id: string;
  user_id: string;
  session_id: string;
  endpoint: string;
  endpoint_hash: string;
  p256dh: string;
  auth: string;
  zone: string;
}
const subscriptionOf = (row: SubscriptionRow): StoredSubscription => ({
  id: row.id,
  userId: row.user_id,
  sessionId: row.session_id,
  endpoint: row.endpoint,
  endpointHash: row.endpoint_hash,
  p256dh: row.p256dh,
  auth: row.auth,
  zone: row.zone,
});

// --- VAPID key (ADR-33 §6) ---------------------------------------------------

export interface StoredVapidKeys {
  readonly publicKey: string;
  readonly privateKey: string;
}

export function readVapidKeys(
  db: DatabaseConnection,
): StoredVapidKeys | undefined {
  const row = db
    .prepare('SELECT public_key, private_key FROM push_vapid_keys WHERE id = 1')
    .get() as { public_key: string; private_key: string } | undefined;
  return row && { publicKey: row.public_key, privateKey: row.private_key };
}

/** Generated outside, stored with `INSERT OR IGNORE`; the stored row wins. */
export function storeVapidKeys(
  db: DatabaseConnection,
  keys: StoredVapidKeys,
  now: string,
): StoredVapidKeys {
  db.prepare(
    'INSERT OR IGNORE INTO push_vapid_keys (id, public_key, private_key, created_at) VALUES (1, ?, ?, ?)',
  ).run(keys.publicKey, keys.privateKey, now);
  return readVapidKeys(db)!;
}

// --- Planner (ADR-33 §4) ------------------------------------------------------

export type ReminderKind = 'shared' | 'personal';

/** Catch up at most this late; older occasions and retries are dropped. */
export const REMINDER_WINDOW_MS = 60 * 60 * 1000;

export interface ReminderOccasion {
  readonly entryId: string;
  readonly streamId: string;
  readonly kind: ReminderKind;
  /** '' for shared reminders. */
  readonly reminderUserId: string;
  readonly fireAt: string;
}

export interface DeliveryKey {
  readonly endpointHash: string;
  readonly entryId: string;
  readonly kind: ReminderKind;
  readonly reminderUserId: string;
  readonly fireAt: string;
}

export interface ClaimedDelivery extends DeliveryKey {
  readonly recipientUserId: string;
  readonly subscriptionId: string;
  readonly sessionId: string;
  readonly attempts: number;
}

interface EntryState {
  stream_id: string;
  entry_type: string;
  is_deleted: number;
  is_completed: number | null;
  stream_deleted: number;
  due_date: string | null;
  due_at: string | null;
  due_tz: string | null;
  remind_value: number | null;
  remind_unit: string | null;
  remind_tz: string | null;
  due_remind_changed_at: string | null;
}

const ENTRY_STATE_SQL = `SELECT entries.stream_id, entries.entry_type, entries.is_deleted, entries.is_completed,
    streams.deleted_at IS NOT NULL AS stream_deleted,
    entries.due_date, entries.due_at, entries.due_tz,
    entries.remind_value, entries.remind_unit, entries.remind_tz, entries.due_remind_changed_at
  FROM entries JOIN streams ON streams.id = entries.stream_id`;

const ms = (instant: string | null): number =>
  instant === null ? Number.NEGATIVE_INFINITY : Date.parse(instant);

/**
 * Fire time of one reminder in the current state, or null when the entry
 * is no open item, has no due, or the occasion is not armed (`fire_at`
 * before the last effective change: never retroactive).
 */
function currentFireAt(
  entry: EntryState,
  kind: ReminderKind,
  personal:
    | {
        before_value: number;
        before_unit: string;
        zone: string;
        armed_at: string;
      }
    | undefined,
): string | null {
  if (
    entry.entry_type !== 'item' ||
    entry.is_deleted !== 0 ||
    entry.is_completed !== 0 ||
    entry.stream_deleted !== 0
  )
    return null;
  const due: Due | undefined = dueOfRow(entry).due;
  if (!due) return null;
  let before: RemindBefore;
  let zone: string;
  let armed: number;
  if (kind === 'shared') {
    const remind = remindOfRow(entry).remind;
    if (!remind) return null;
    before = remind.before;
    zone = remind.zone;
    armed = ms(entry.due_remind_changed_at);
  } else {
    if (!personal) return null;
    before = {
      value: personal.before_value,
      unit: personal.before_unit as ReminderUnit,
    };
    zone = personal.zone;
    armed = Math.max(ms(personal.armed_at), ms(entry.due_remind_changed_at));
  }
  const fireAt = reminderFireAt(due, before, zone);
  if (fireAt === null || Date.parse(fireAt) < armed) return null;
  return fireAt;
}

/** Reminders whose current fire time lies in `(now − window, now]`. */
export function readDueOccasions(
  db: DatabaseConnection,
  nowMs: number,
  windowMs: number,
): ReminderOccasion[] {
  return db.transaction(() => {
    const occasions: ReminderOccasion[] = [];
    const inWindow = (fireAt: string | null): fireAt is string => {
      if (fireAt === null) return false;
      const at = Date.parse(fireAt);
      return at <= nowMs && at > nowMs - windowMs;
    };
    const shared = db
      .prepare(
        `${ENTRY_STATE_SQL.replace('SELECT ', 'SELECT entries.id AS entry_id, ')}
         WHERE entries.remind_value IS NOT NULL AND entries.is_deleted = 0
           AND entries.is_completed = 0 AND streams.deleted_at IS NULL`,
      )
      .all() as (EntryState & { entry_id: string })[];
    for (const row of shared) {
      const fireAt = currentFireAt(row, 'shared', undefined);
      if (inWindow(fireAt))
        occasions.push({
          entryId: row.entry_id,
          streamId: row.stream_id,
          kind: 'shared',
          reminderUserId: '',
          fireAt,
        });
    }
    const personal = db
      .prepare(
        `${ENTRY_STATE_SQL.replace('SELECT ', 'SELECT personal_reminders.user_id, personal_reminders.before_value, personal_reminders.before_unit, personal_reminders.zone, personal_reminders.armed_at, entries.id AS entry_id, ')}
         JOIN personal_reminders ON personal_reminders.entry_id = entries.id
           AND personal_reminders.stream_id = entries.stream_id
         WHERE entries.is_deleted = 0 AND entries.is_completed = 0 AND streams.deleted_at IS NULL
           AND (entries.due_date IS NOT NULL OR entries.due_at IS NOT NULL)`,
      )
      .all() as (EntryState & {
      entry_id: string;
      user_id: string;
      before_value: number;
      before_unit: string;
      zone: string;
      armed_at: string;
    })[];
    for (const row of personal) {
      const fireAt = currentFireAt(row, 'personal', row);
      if (inWindow(fireAt))
        occasions.push({
          entryId: row.entry_id,
          streamId: row.stream_id,
          kind: 'personal',
          reminderUserId: row.user_id,
          fireAt,
        });
    }
    return occasions;
  })();
}

export interface Recipient {
  readonly recipientUserId: string;
  readonly subscription: StoredSubscription;
}

const VALID_SUBSCRIPTION_SQL = `SELECT push_subscriptions.id, push_subscriptions.user_id, push_subscriptions.session_id,
    push_subscriptions.endpoint, push_subscriptions.endpoint_hash, push_subscriptions.p256dh,
    push_subscriptions.auth, push_subscriptions.zone
  FROM push_subscriptions
  JOIN sessions ON sessions.id = push_subscriptions.session_id AND sessions.user_id = push_subscriptions.user_id
  JOIN users ON users.id = push_subscriptions.user_id
  WHERE sessions.revoked_at IS NULL AND sessions.expires_at > ?
    AND sessions.auth_generation = users.auth_generation`;

/**
 * Current members (shared) or the owner while a member (personal), without
 * accounts that archived the stream (ADR-40 §3).
 */
export function readRecipients(
  db: DatabaseConnection,
  occasion: ReminderOccasion,
  now: string,
): Recipient[] {
  const users =
    occasion.kind === 'shared'
      ? (
          db
            .prepare('SELECT user_id FROM stream_members WHERE stream_id = ?')
            .all(occasion.streamId) as { user_id: string }[]
        ).map((row) => row.user_id)
      : db
            .prepare(
              'SELECT 1 FROM stream_members WHERE stream_id = ? AND user_id = ?',
            )
            .get(occasion.streamId, occasion.reminderUserId)
        ? [occasion.reminderUserId]
        : [];
  const subscriptions = db.prepare(
    `${VALID_SUBSCRIPTION_SQL} AND push_subscriptions.user_id = ? ORDER BY push_subscriptions.id`,
  );
  return users
    .filter((userId) => !isArchivedFor(db, userId, occasion.streamId))
    .flatMap((userId) =>
      (subscriptions.all(now, userId) as SubscriptionRow[]).map((row) => ({
        recipientUserId: userId,
        subscription: subscriptionOf(row),
      })),
    );
}

interface DeliveryCheck extends DeliveryKey {
  readonly recipientUserId: string;
  readonly subscriptionId: string;
  readonly sessionId: string;
}

/**
 * ADR-33 §4 „Prüfung vor jedem Versuch“: open item in a live stream that
 * still yields exactly this armed `fire_at`; the personal row exists; the
 * recipient is a member who has not archived the stream; the subscription row with the same id and session
 * belongs to the recipient; the session is valid; and `fire_at` lies
 * less than {@link REMINDER_WINDOW_MS} back (a retry surviving downtime
 * expires instead of arriving hours late). Read-only.
 */
function stillDeliverable(
  db: DatabaseConnection,
  check: DeliveryCheck,
  now: string,
): boolean {
  if (Date.parse(check.fireAt) <= Date.parse(now) - REMINDER_WINDOW_MS)
    return false;
  const entry = db
    .prepare(`${ENTRY_STATE_SQL} WHERE entries.id = ?`)
    .get(check.entryId) as EntryState | undefined;
  if (!entry) return false;
  const personal =
    check.kind === 'personal'
      ? (db
          .prepare(
            'SELECT before_value, before_unit, zone, armed_at FROM personal_reminders WHERE user_id = ? AND entry_id = ? AND stream_id = ?',
          )
          .get(check.reminderUserId, check.entryId, entry.stream_id) as
          | {
              before_value: number;
              before_unit: string;
              zone: string;
              armed_at: string;
            }
          | undefined)
      : undefined;
  if (check.kind === 'personal' && !personal) return false;
  if (currentFireAt(entry, check.kind, personal) !== check.fireAt) return false;
  if (
    check.kind === 'personal' &&
    check.reminderUserId !== check.recipientUserId
  )
    return false;
  const member = db
    .prepare('SELECT 1 FROM stream_members WHERE stream_id = ? AND user_id = ?')
    .get(entry.stream_id, check.recipientUserId);
  if (!member) return false;
  // ADR-40 §3: the entry's current stream decides.
  if (isArchivedFor(db, check.recipientUserId, entry.stream_id)) return false;
  const subscription = db
    .prepare(
      `${VALID_SUBSCRIPTION_SQL} AND push_subscriptions.id = ? AND push_subscriptions.session_id = ?
         AND push_subscriptions.user_id = ? AND push_subscriptions.endpoint_hash = ?`,
    )
    .get(
      now,
      check.subscriptionId,
      check.sessionId,
      check.recipientUserId,
      check.endpointHash,
    );
  return subscription !== undefined;
}

export type NewDelivery = DeliveryCheck;

/**
 * One short `BEGIN IMMEDIATE`: recheck and `INSERT OR IGNORE` every new
 * occasion per device, recheck and claim every due retry (or cancel it).
 * Only rows actually inserted or switched are returned for sending.
 */
export function claimDeliveries(
  db: DatabaseConnection,
  fresh: readonly NewDelivery[],
  now: string,
): ClaimedDelivery[] {
  return db
    .transaction(() => {
      const claimed: ClaimedDelivery[] = [];
      const insert = db.prepare(
        `INSERT OR IGNORE INTO reminder_deliveries (endpoint_hash, entry_id, kind, reminder_user_id, fire_at,
           recipient_user_id, subscription_id, session_id, status, attempts, next_attempt_at, claimed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'claimed', 1, NULL, ?)`,
      );
      for (const delivery of fresh) {
        if (!stillDeliverable(db, delivery, now)) continue;
        const result = insert.run(
          delivery.endpointHash,
          delivery.entryId,
          delivery.kind,
          delivery.reminderUserId,
          delivery.fireAt,
          delivery.recipientUserId,
          delivery.subscriptionId,
          delivery.sessionId,
          now,
        );
        if (result.changes === 1) claimed.push({ ...delivery, attempts: 1 });
      }
      const retries = db
        .prepare(
          `SELECT endpoint_hash, entry_id, kind, reminder_user_id, fire_at, recipient_user_id,
             subscription_id, session_id, attempts
           FROM reminder_deliveries WHERE status = 'retry' AND next_attempt_at <= ?
           ORDER BY next_attempt_at`,
        )
        .all(now) as {
        endpoint_hash: string;
        entry_id: string;
        kind: ReminderKind;
        reminder_user_id: string;
        fire_at: string;
        recipient_user_id: string;
        subscription_id: string;
        session_id: string;
        attempts: number;
      }[];
      for (const row of retries) {
        const delivery: DeliveryCheck = {
          endpointHash: row.endpoint_hash,
          entryId: row.entry_id,
          kind: row.kind,
          reminderUserId: row.reminder_user_id,
          fireAt: row.fire_at,
          recipientUserId: row.recipient_user_id,
          subscriptionId: row.subscription_id,
          sessionId: row.session_id,
        };
        const key = [
          row.endpoint_hash,
          row.entry_id,
          row.kind,
          row.reminder_user_id,
          row.fire_at,
        ];
        if (!stillDeliverable(db, delivery, now)) {
          db.prepare(
            `UPDATE reminder_deliveries SET status = 'cancelled', next_attempt_at = NULL, finished_at = ?
             WHERE endpoint_hash = ? AND entry_id = ? AND kind = ? AND reminder_user_id = ? AND fire_at = ?
               AND status = 'retry'`,
          ).run(now, ...key);
          continue;
        }
        const switched = db
          .prepare(
            `UPDATE reminder_deliveries SET status = 'claimed', attempts = attempts + 1, next_attempt_at = NULL
             WHERE endpoint_hash = ? AND entry_id = ? AND kind = ? AND reminder_user_id = ? AND fire_at = ?
               AND status = 'retry'`,
          )
          .run(...key);
        if (switched.changes === 1)
          claimed.push({ ...delivery, attempts: row.attempts + 1 });
      }
      return claimed;
    })
    .immediate();
}

/** What a notification shows. */
export interface DeliveryContent {
  readonly streamId: string;
  readonly streamName: string;
  readonly text: string;
  readonly due: Due;
  readonly subscription: StoredSubscription;
}

/**
 * What a notification shows; read right before each attempt, outside the
 * claim lock. Runs the same {@link stillDeliverable} check in the same read
 * transaction, so a delivery that waited in the send queue while the member
 * was removed, the item checked or deleted, the due/span changed or the
 * device/session ended yields `undefined` (recorded as `cancelled`).
 */
export function readDeliveryContent(
  db: DatabaseConnection,
  delivery: ClaimedDelivery,
  now: string,
): DeliveryContent | undefined {
  return db.transaction(() => {
    if (!stillDeliverable(db, delivery, now)) return undefined;
    const entry = db
      .prepare(
        `SELECT entries.stream_id, streams.name, entries.text_content, entries.due_date, entries.due_at, entries.due_tz
         FROM entries JOIN streams ON streams.id = entries.stream_id WHERE entries.id = ?`,
      )
      .get(delivery.entryId) as
      | {
          stream_id: string;
          name: string;
          text_content: string;
          due_date: string | null;
          due_at: string | null;
          due_tz: string | null;
        }
      | undefined;
    const subscription = db
      .prepare(
        `SELECT id, user_id, session_id, endpoint, endpoint_hash, p256dh, auth, zone
         FROM push_subscriptions WHERE id = ? AND session_id = ?`,
      )
      .get(delivery.subscriptionId, delivery.sessionId) as
      SubscriptionRow | undefined;
    const due = entry && dueOfRow(entry).due;
    if (!entry || !subscription || !due) return undefined;
    return {
      streamId: entry.stream_id,
      streamName: entry.name,
      text: entry.text_content,
      due,
      subscription: subscriptionOf(subscription),
    };
  })();
}

export type DeliveryFinish =
  | { readonly status: 'sent'; readonly httpStatus: number | null }
  | { readonly status: 'gone'; readonly httpStatus: number }
  | {
      readonly status: 'retry';
      readonly httpStatus: number | null;
      readonly nextAttemptAt: string;
    }
  | {
      readonly status: 'failed';
      readonly httpStatus: number | null;
      /** A push-service error: counts towards deleting the subscription. */
      readonly countsAgainstSubscription: boolean;
    }
  | { readonly status: 'unknown' | 'cancelled' };

/** Failures of the push service in a row before a subscription is dropped. */
export const SUBSCRIPTION_FAILURE_LIMIT = 3;

/** One short write per result (ADR-33 §4 step 4). */
export function finishDelivery(
  db: DatabaseConnection,
  delivery: ClaimedDelivery,
  finish: DeliveryFinish,
  now: string,
): void {
  db.transaction(() => {
    const key = [
      delivery.endpointHash,
      delivery.entryId,
      delivery.kind,
      delivery.reminderUserId,
      delivery.fireAt,
    ];
    const httpStatus = 'httpStatus' in finish ? finish.httpStatus : null;
    db.prepare(
      `UPDATE reminder_deliveries SET status = ?, next_attempt_at = ?, finished_at = ?, http_status = ?
       WHERE endpoint_hash = ? AND entry_id = ? AND kind = ? AND reminder_user_id = ? AND fire_at = ?
         AND status = 'claimed'`,
    ).run(
      finish.status,
      finish.status === 'retry' ? finish.nextAttemptAt : null,
      finish.status === 'retry' ? null : now,
      httpStatus,
      ...key,
    );
    applySubscriptionOutcome(db, delivery.subscriptionId, finish, now);
  }).immediate();
}

/** Success resets, 404/410 deletes, three push-service errors delete. */
export function applySubscriptionOutcome(
  db: DatabaseConnection,
  subscriptionId: string,
  finish: DeliveryFinish,
  now: string,
): void {
  if (finish.status === 'sent')
    db.prepare(
      'UPDATE push_subscriptions SET last_success_at = ?, failure_count = 0 WHERE id = ?',
    ).run(now, subscriptionId);
  else if (finish.status === 'gone')
    db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(
      subscriptionId,
    );
  else if (finish.status === 'failed' && finish.countsAgainstSubscription) {
    db.prepare(
      'UPDATE push_subscriptions SET failure_count = failure_count + 1 WHERE id = ?',
    ).run(subscriptionId);
    db.prepare(
      'DELETE FROM push_subscriptions WHERE id = ? AND failure_count >= ?',
    ).run(subscriptionId, SUBSCRIPTION_FAILURE_LIMIT);
  }
}

/** Daily: delivery rows older than 30 days, subscriptions of dead sessions. */
export function cleanUpReminderData(
  db: DatabaseConnection,
  now: string,
  deliveriesBefore: string,
): void {
  db.transaction(() => {
    db.prepare('DELETE FROM reminder_deliveries WHERE claimed_at < ?').run(
      deliveriesBefore,
    );
    db.prepare(
      `DELETE FROM push_subscriptions WHERE id NOT IN (
         SELECT push_subscriptions.id FROM push_subscriptions
         JOIN sessions ON sessions.id = push_subscriptions.session_id
         JOIN users ON users.id = push_subscriptions.user_id
         WHERE sessions.revoked_at IS NULL AND sessions.expires_at > ?
           AND sessions.auth_generation = users.auth_generation)`,
    ).run(now);
  }).immediate();
}
