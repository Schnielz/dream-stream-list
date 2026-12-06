import {
  AGENT_TOKEN_LIMITS,
  AGENT_TOKEN_SCOPES,
  type AgentTokenScope,
  type AgentTokenSummary,
} from '@dream-stream/contracts';
import type { DatabaseConnection } from './index.js';
import { OnlineAccessError } from './online.js';

/**
 * ADR-28: storage of agent tokens. Only SHA-256 hashes are stored; scopes and
 * stream selection are immutable after creation; rows are never deleted,
 * revocation sets `revoked_at`.
 */

export class AgentTokenLimitReachedError extends Error {
  constructor() {
    super(`At most ${AGENT_TOKEN_LIMITS.maxActive} active agent tokens.`);
    this.name = 'AgentTokenLimitReachedError';
  }
}

/** The verified calling token. Scopes and selection never change. */
export interface AgentPrincipal {
  readonly tokenId: string;
  readonly userId: string;
  readonly name: string;
  readonly scopes: readonly AgentTokenScope[];
  /**
   * `null` = all streams the account is a member of (own and accepted
   * shared ones), including future ones. Otherwise the selected streams that
   * are still visible: not deleted, still a member, and the membership began
   * no later than the token (ADR-30 §7).
   */
  readonly streamIds: readonly string[] | null;
  readonly expiresAt: string | null;
  /** As read with the token; lets a read skip the touch within the minute. */
  readonly lastUsedAt: string | null;
}

/** Which member streams a reader may see; the app session sees all. */
export interface StreamScope {
  readonly allStreams: boolean;
  readonly tokenId: string | null;
}
export const ALL_MEMBER_STREAMS: StreamScope = {
  allStreams: true,
  tokenId: null,
};
export function streamScopeOf(principal: AgentPrincipal): StreamScope {
  return {
    allStreams: principal.streamIds === null,
    tokenId: principal.tokenId,
  };
}
/**
 * SQL condition on `streams.id` for a `StreamScope`; parameters are
 * `[allStreams ? 1 : 0, tokenId]`. List, entries and search share it, so
 * every read path filters identically (ADR-28 §3 „Streams“). Every user
 * joins `stream_members` of the token's account in the outer query.
 *
 * ADR-30 §7: a selected stream only counts for a membership that began no
 * later than the token was created (`stream_members.created_at` is the
 * membership start; leaving deletes the row, re-joining creates a new one),
 * so an old selection stays ineffective after leaving and re-joining. A
 * token without selection short-circuits and sees every member stream,
 * including shared ones accepted later.
 */
export const STREAM_SCOPE_SQL = `(? = 1 OR EXISTS (SELECT 1 FROM agent_token_streams
  JOIN agent_tokens ON agent_tokens.id = agent_token_streams.token_id
  WHERE agent_token_streams.token_id = ? AND agent_token_streams.stream_id = streams.id
    AND stream_members.created_at <= agent_tokens.created_at))`;
export function streamScopeParameters(scope: StreamScope): [number, string] {
  return [scope.allStreams ? 1 : 0, scope.tokenId ?? ''];
}
/**
 * #283 part 1: overview activity = max(stream's own `created_at`, the
 * newest non-deleted entry's `created_at` of any member — item or
 * heading, editing/checking never touch it). An empty stream falls back
 * to `streams.created_at`. Correlated on `streams.id`; the caller's query
 * must select from `streams` under that alias.
 */
export const LAST_ACTIVITY_AT_SQL = `MAX(streams.created_at, COALESCE(
  (SELECT MAX(entries.created_at) FROM entries
   WHERE entries.stream_id = streams.id AND entries.is_deleted = 0),
  streams.created_at
))`;

const SESSION_USER_SQL = `SELECT users.id, users.username, users.password_hash, users.auth_generation
  FROM sessions JOIN users ON users.id = sessions.user_id
  WHERE sessions.session_token_hash = ? AND sessions.revoked_at IS NULL
    AND sessions.expires_at > ? AND sessions.auth_generation = users.auth_generation`;

export interface SessionAccount {
  readonly userId: string;
  readonly username: string;
  readonly passwordHash: string;
  readonly authGeneration: number;
}

export function readSessionAccount(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): SessionAccount | undefined {
  const row = db.prepare(SESSION_USER_SQL).get(sessionHash, now) as
    | {
        id: string;
        username: string;
        password_hash: string;
        auth_generation: number;
      }
    | undefined;
  return (
    row && {
      userId: row.id,
      username: row.username,
      passwordHash: row.password_hash,
      authGeneration: row.auth_generation,
    }
  );
}

function requireSessionUser(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): SessionAccount {
  const account = readSessionAccount(db, sessionHash, now);
  if (!account) throw new OnlineAccessError(401);
  return account;
}

interface TokenRow {
  id: string;
  user_id: string;
  name: string;
  scopes: string;
  all_streams: number;
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
}

function parseScopes(json: string): AgentTokenScope[] {
  const value: unknown = JSON.parse(json);
  if (!Array.isArray(value)) throw new Error('Invalid stored scopes');
  return AGENT_TOKEN_SCOPES.filter((scope) => value.includes(scope));
}

function selectedStreams(db: DatabaseConnection, tokenId: string): string[] {
  return (
    db
      .prepare(
        'SELECT stream_id FROM agent_token_streams WHERE token_id = ? ORDER BY rowid',
      )
      .all(tokenId) as { stream_id: string }[]
  ).map((row) => row.stream_id);
}

/**
 * Selected streams the account still sees, same filter as the stream list
 * including the membership-start rule of `STREAM_SCOPE_SQL` (ADR-30 §7).
 */
function visibleSelectedStreams(
  db: DatabaseConnection,
  tokenId: string,
  userId: string,
): string[] {
  return (
    db
      .prepare(
        `SELECT agent_token_streams.stream_id FROM agent_token_streams
         JOIN agent_tokens ON agent_tokens.id = agent_token_streams.token_id
         JOIN streams ON streams.id = agent_token_streams.stream_id
         JOIN stream_members ON stream_members.stream_id = streams.id
         WHERE agent_token_streams.token_id = ? AND stream_members.user_id = ?
           AND streams.deleted_at IS NULL
           AND stream_members.created_at <= agent_tokens.created_at
         ORDER BY agent_token_streams.rowid`,
      )
      .all(tokenId, userId) as { stream_id: string }[]
  ).map((row) => row.stream_id);
}

function summarize(db: DatabaseConnection, row: TokenRow): AgentTokenSummary {
  return {
    tokenId: row.id,
    name: row.name,
    scopes: parseScopes(row.scopes),
    streamIds: row.all_streams === 1 ? null : selectedStreams(db, row.id),
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
  };
}

export interface CreateAgentTokenInput {
  readonly tokenId: string;
  readonly tokenHash: string;
  readonly name: string;
  readonly scopes: readonly AgentTokenScope[];
  readonly streamIds: readonly string[] | null;
  readonly expiresAt: string | null;
  /** The generation the password was verified against. */
  readonly authGeneration: number;
}

/**
 * ADR-30 §7: `max(now, newest membership start of the account)`, so a clock
 * set back cannot make a new selection silently ineffective; only
 * `created_at` moves, the expiry still counts from `now`.
 */
function tokenCreationTime(
  db: DatabaseConnection,
  userId: string,
  now: string,
): string {
  const { newest } = db
    .prepare(
      'SELECT MAX(created_at) AS newest FROM stream_members WHERE user_id = ?',
    )
    .get(userId) as { newest: string | null };
  return newest !== null && newest > now ? newest : now;
}

/**
 * Session, generation, stream membership, active-token cap and insert share
 * one `BEGIN IMMEDIATE` transaction; the password was verified before.
 */
export function createAgentTokenForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  input: CreateAgentTokenInput,
): AgentTokenSummary {
  return db
    .transaction(() => {
      const account = requireSessionUser(db, sessionHash, now);
      if (account.authGeneration !== input.authGeneration)
        throw new OnlineAccessError(401);
      if (input.streamIds) {
        const owned = db.prepare(
          `SELECT 1 FROM streams JOIN stream_members ON stream_members.stream_id = streams.id
           WHERE streams.id = ? AND stream_members.user_id = ? AND streams.deleted_at IS NULL`,
        );
        for (const streamId of input.streamIds)
          if (owned.get(streamId, account.userId) === undefined)
            throw new OnlineAccessError(403);
      }
      const { active } = db
        .prepare(
          `SELECT COUNT(*) AS active FROM agent_tokens
           JOIN users ON users.id = agent_tokens.user_id
           WHERE agent_tokens.user_id = ? AND agent_tokens.revoked_at IS NULL
             AND (agent_tokens.expires_at IS NULL OR agent_tokens.expires_at > ?)
             AND agent_tokens.auth_generation = users.auth_generation`,
        )
        .get(account.userId, now) as { active: number };
      if (active >= AGENT_TOKEN_LIMITS.maxActive)
        throw new AgentTokenLimitReachedError();
      const createdAt = tokenCreationTime(db, account.userId, now);
      db.prepare(
        `INSERT INTO agent_tokens (id, user_id, name, token_hash, scopes, all_streams,
           auth_generation, created_at, expires_at, revoked_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
      ).run(
        input.tokenId,
        account.userId,
        input.name,
        input.tokenHash,
        JSON.stringify(input.scopes),
        input.streamIds ? 0 : 1,
        account.authGeneration,
        createdAt,
        input.expiresAt,
      );
      const link = db.prepare(
        'INSERT INTO agent_token_streams (token_id, stream_id) VALUES (?, ?)',
      );
      for (const streamId of input.streamIds ?? [])
        link.run(input.tokenId, streamId);
      return {
        tokenId: input.tokenId,
        name: input.name,
        scopes: [...input.scopes],
        streamIds: input.streamIds ? [...input.streamIds] : null,
        createdAt,
        expiresAt: input.expiresAt,
        lastUsedAt: null,
      };
    })
    .immediate();
}

/** Tokens that are not revoked and still bound to the current generation. */
export function listAgentTokensForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): AgentTokenSummary[] | undefined {
  return db.transaction(() => {
    const account = readSessionAccount(db, sessionHash, now);
    if (!account) return undefined;
    const rows = db
      .prepare(
        `SELECT id, user_id, name, scopes, all_streams, created_at, expires_at, last_used_at
         FROM agent_tokens WHERE user_id = ? AND revoked_at IS NULL AND auth_generation = ?
         ORDER BY created_at, id`,
      )
      .all(account.userId, account.authGeneration) as TokenRow[];
    return rows.map((row) => summarize(db, row));
  })();
}

/** Idempotent; foreign or unknown token IDs answer 403 like foreign streams. */
export function revokeAgentTokenForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  tokenId: string,
): { revoked: true; tokenId: string } {
  return db
    .transaction(() => {
      const account = requireSessionUser(db, sessionHash, now);
      const owned = db
        .prepare('SELECT 1 FROM agent_tokens WHERE id = ? AND user_id = ?')
        .get(tokenId, account.userId);
      if (owned === undefined) throw new OnlineAccessError(403);
      db.prepare(
        'UPDATE agent_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL',
      ).run(now, tokenId);
      return { revoked: true as const, tokenId };
    })
    .immediate();
}

/** „Alle Tokens widerrufen“: emergency path, no password, idempotent. */
export function revokeAllAgentTokensForSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): { revokedCount: number } {
  return db
    .transaction(() => {
      const account = requireSessionUser(db, sessionHash, now);
      const result = db
        .prepare(
          'UPDATE agent_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL',
        )
        .run(now, account.userId);
      return { revokedCount: result.changes };
    })
    .immediate();
}

/**
 * Valid = not revoked, not expired (`expires_at IS NULL OR expires_at > now`)
 * and bound to the account's current `auth_generation`. No cache.
 */
export function authenticateAgentToken(
  db: DatabaseConnection,
  tokenHash: string,
  now: string,
): AgentPrincipal | undefined {
  const row = db
    .prepare(
      `SELECT agent_tokens.id, agent_tokens.user_id, agent_tokens.name, agent_tokens.scopes,
         agent_tokens.all_streams, agent_tokens.created_at, agent_tokens.expires_at,
         agent_tokens.last_used_at
       FROM agent_tokens JOIN users ON users.id = agent_tokens.user_id
       WHERE agent_tokens.token_hash = ? AND agent_tokens.revoked_at IS NULL
         AND (agent_tokens.expires_at IS NULL OR agent_tokens.expires_at > ?)
         AND agent_tokens.auth_generation = users.auth_generation`,
    )
    .get(tokenHash, now) as TokenRow | undefined;
  if (!row) return undefined;
  return {
    tokenId: row.id,
    userId: row.user_id,
    name: row.name,
    scopes: parseScopes(row.scopes),
    streamIds:
      row.all_streams === 1
        ? null
        : visibleSelectedStreams(db, row.id, row.user_id),
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
  };
}

/** `now` truncated to the minute, as stored in `last_used_at`. */
export function usageMinute(now: string): string {
  const time = new Date(now);
  time.setUTCSeconds(0, 0);
  return time.toISOString();
}

/**
 * Best effort after a finished read (ADR-28 §1): one short write without
 * busy wait, at most once per minute. When the authenticated `lastUsedAt`
 * already lies in the current minute, no write transaction is opened at all.
 * Any failure (e.g. `SQLITE_BUSY`) is dropped; the read answer never depends
 * on it.
 */
export function touchAgentToken(
  db: DatabaseConnection,
  token: Pick<AgentPrincipal, 'tokenId' | 'lastUsedAt'>,
  now: string,
): boolean {
  const minute = usageMinute(now);
  if (token.lastUsedAt !== null && token.lastUsedAt >= minute) return false;
  const { tokenId } = token;
  let previousTimeout: unknown;
  try {
    previousTimeout = db.pragma('busy_timeout', { simple: true });
    db.pragma('busy_timeout = 0');
    return db
      .transaction(
        () =>
          db
            .prepare(
              `UPDATE agent_tokens SET last_used_at = ?
                 WHERE id = ? AND (last_used_at IS NULL OR last_used_at < ?)`,
            )
            .run(minute, tokenId, minute).changes === 1,
      )
      .immediate();
  } catch {
    return false;
  } finally {
    try {
      if (typeof previousTimeout === 'number')
        db.pragma(`busy_timeout = ${previousTimeout}`);
    } catch {
      // Restoring the timeout must not fail the read either.
    }
  }
}
