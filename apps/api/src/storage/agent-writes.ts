import {
  AGENT_TOKEN_WRITE_SCOPES,
  type AgentStreamStateResponse,
  type AgentTokenScope,
  type OnlineCommand,
  type OnlineMutationRequest,
  type OnlineResult,
  type Price,
  duesEqual,
  pricesEqual,
  remindsEqual,
} from '@dream-stream/contracts';
import {
  STREAM_SCOPE_SQL,
  authenticateAgentToken,
  streamScopeOf,
  streamScopeParameters,
  usageMinute,
  type AgentPrincipal,
} from './agent-tokens.js';
import type { DatabaseConnection } from './index.js';
import {
  OnlineAccessError,
  applyOnlineMutation,
  applyOnlineResolve,
  dueOfRow,
  remindOfRow,
  type OnlineAccess,
} from './online.js';

/**
 * ADR-28 Phase 2: agent writes. The token acts as its owner's account
 * (membership and role as in the app) with its own actor key, so receipts,
 * replay, resolve and undo never cross between app and agents (§4).
 */

/** 403 that names the missing right, never entry text (ADR-28 §7). */
export class MissingScopeError extends Error {
  constructor(readonly requirement: string) {
    super(`Scope required: ${requirement}`);
    this.name = 'MissingScopeError';
  }
}

/** One of `anyOf` suffices; `label` is what the 403 names. */
export interface ScopeRequirement {
  readonly anyOf: readonly AgentTokenScope[];
  readonly label: string;
}

const need = (
  label: string,
  ...anyOf: readonly AgentTokenScope[]
): ScopeRequirement => ({ anyOf, label });

/** `resolve` needs at least one write scope (ADR-28 §3). */
export const RESOLVE_REQUIREMENT = need(
  'a write scope',
  ...AGENT_TOKEN_WRITE_SCOPES,
);
/**
 * `…/state` is text-free (ADR-28 §3): any write scope may read it, and so may
 * `read`, whose entries route already contains everything it shows.
 */
export const STATE_REQUIREMENT = need(
  'read or a write scope',
  'read',
  ...AGENT_TOKEN_WRITE_SCOPES,
);

/**
 * Right by command kind (ADR-28 §3 table), decided from the request alone so
 * it can run before receipt and precondition. An item `edit` passes with
 * `check` here; whether it only changes the checkmark is decided later
 * against the stored entry (`assertCheckOnlyEdit`).
 */
export function commandRequirement(command: OnlineCommand): ScopeRequirement {
  switch (command.kind) {
    case 'create':
      return need('create', 'create');
    case 'edit':
      return command.type === 'item'
        ? need('check or edit', 'check', 'edit')
        : need('edit', 'edit');
    case 'reorder':
      return need('edit', 'edit');
    case 'delete':
    case 'deleteMany':
    case 'undo':
      return need('delete', 'delete');
  }
}

export function assertScope(
  scopes: readonly AgentTokenScope[],
  requirement: ScopeRequirement,
): void {
  if (!requirement.anyOf.some((scope) => scopes.includes(scope)))
    throw new MissingScopeError(requirement.label);
}

/**
 * `check` without `edit` (ADR-28 §3): the target must be a live item whose
 * stored text equals `command.content.text` exactly (same UTF-16 code units,
 * hence the same UTF-8 bytes). Runs after the precondition, so the stored
 * text is the state the agent read. A missing entry is left to the write,
 * which reports it as 409 like for the app.
 */
function assertCheckOnlyEdit(
  db: DatabaseConnection,
  streamId: string,
  scopes: readonly AgentTokenScope[],
  command: OnlineCommand,
): void {
  if (command.kind !== 'edit' || scopes.includes('edit')) return;
  const stored = db
    .prepare(
      'SELECT entry_type, text_content, price_amount_minor, price_currency, due_date, due_at, due_tz, remind_value, remind_unit, remind_tz FROM entries WHERE id = ? AND stream_id = ? AND is_deleted = 0',
    )
    .get(command.entryId, streamId) as
    | {
        entry_type: string;
        text_content: string;
        price_amount_minor: number | null;
        price_currency: string | null;
        due_date: string | null;
        due_at: string | null;
        due_tz: string | null;
        remind_value: number | null;
        remind_unit: string | null;
        remind_tz: string | null;
      }
    | undefined;
  if (!stored) return;
  // The price travels with text and checkmark (#202): a `check` token may
  // neither change nor drop it, so the sent price must equal the stored one.
  const storedPrice =
    stored.price_amount_minor === null
      ? null
      : {
          amountMinor: stored.price_amount_minor,
          currency: stored.price_currency,
        };
  if (
    command.type !== 'item' ||
    stored.entry_type !== 'item' ||
    stored.text_content !== command.content.text ||
    !pricesEqual(storedPrice as Price | null, command.content.price) ||
    // #125: the due date is content as well (ADR-32 §3, like the price).
    !duesEqual(dueOfRow(stored).due, command.content.due) ||
    // #262: so is the shared reminder (ADR-33 §1, incl. its zone).
    !remindsEqual(remindOfRow(stored).remind, command.content.remind)
  )
    throw new MissingScopeError('edit');
}

interface AgentAccess extends OnlineAccess {
  readonly principal: AgentPrincipal;
}

/**
 * Inside the write transaction (ADR-28 §1, §3): token valid (not revoked,
 * not expired, current `auth_generation`) → stream allowed (member, not
 * deleted, selected) and role ≠ `viewer`. Also records `last_used_at` at
 * most once per minute in the same transaction.
 */
function authorizeAgent(
  db: DatabaseConnection,
  tokenHash: string,
  now: string,
  streamId: string,
): AgentAccess {
  const principal = authenticateAgentToken(db, tokenHash, now);
  if (!principal) throw new OnlineAccessError(401);
  const stream = db
    .prepare(
      `SELECT streams.precondition, streams.active_order_json, stream_members.role
       FROM streams JOIN stream_members ON streams.id = stream_members.stream_id
       WHERE streams.id = ? AND stream_members.user_id = ? AND streams.deleted_at IS NULL
         AND ${STREAM_SCOPE_SQL}`,
    )
    .get(
      streamId,
      principal.userId,
      ...streamScopeParameters(streamScopeOf(principal)),
    ) as
    | { precondition: string; active_order_json: string; role: string }
    | undefined;
  if (!stream || stream.role === 'viewer') throw new OnlineAccessError(403);
  const minute = usageMinute(now);
  db.prepare(
    `UPDATE agent_tokens SET last_used_at = ?
     WHERE id = ? AND (last_used_at IS NULL OR last_used_at < ?)`,
  ).run(minute, principal.tokenId, minute);
  return {
    principal,
    userId: principal.userId,
    precondition: stream.precondition,
    order: JSON.parse(stream.active_order_json) as string[],
    actor: { key: principal.tokenId, tokenId: principal.tokenId },
  };
}

/** `POST /v1/agent/streams/:streamId/mutations` (ADR-28 §3 order of checks). */
export function mutateOnlineForAgent(
  db: DatabaseConnection,
  tokenHash: string,
  now: string,
  streamId: string,
  input: OnlineMutationRequest,
): OnlineResult {
  return applyOnlineMutation(db, now, streamId, input, () => {
    const access = authorizeAgent(db, tokenHash, now, streamId);
    const { scopes } = access.principal;
    return {
      ...access,
      checkCommand: (command) =>
        assertScope(scopes, commandRequirement(command)),
      checkCurrent: (command) =>
        assertCheckOnlyEdit(db, streamId, scopes, command),
    };
  });
}

/** Resolve within the token's own actor scope; unknown IDs are sealed. */
export function resolveOnlineForAgent(
  db: DatabaseConnection,
  tokenHash: string,
  now: string,
  streamId: string,
  operationId: string,
): OnlineResult {
  return applyOnlineResolve(db, now, streamId, operationId, () => {
    const access = authorizeAgent(db, tokenHash, now, streamId);
    assertScope(access.principal.scopes, RESOLVE_REQUIREMENT);
    return access;
  });
}

export type AgentStateRead =
  | { readonly kind: 'unauthenticated' }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'ok'; readonly value: AgentStreamStateResponse };

/**
 * `GET …/state`: precondition and live entries (ID, type) in stream order,
 * read in one transaction with the token check; never text or checkmarks.
 */
export function readStreamStateForAgent(
  db: DatabaseConnection,
  tokenHash: string,
  now: string,
  streamId: string,
): AgentStateRead {
  return db.transaction((): AgentStateRead => {
    const principal = authenticateAgentToken(db, tokenHash, now);
    if (!principal) return { kind: 'unauthenticated' };
    assertScope(principal.scopes, STATE_REQUIREMENT);
    const stream = db
      .prepare(
        `SELECT streams.precondition, streams.active_order_json
         FROM streams JOIN stream_members ON stream_members.stream_id = streams.id
         WHERE streams.id = ? AND stream_members.user_id = ? AND streams.deleted_at IS NULL
           AND ${STREAM_SCOPE_SQL}`,
      )
      .get(
        streamId,
        principal.userId,
        ...streamScopeParameters(streamScopeOf(principal)),
      ) as { precondition: string; active_order_json: string } | undefined;
    if (!stream) return { kind: 'forbidden' };
    const types = new Map(
      (
        db
          .prepare(
            'SELECT id, entry_type FROM entries WHERE stream_id = ? AND is_deleted = 0',
          )
          .all(streamId) as { id: string; entry_type: 'item' | 'heading' }[]
      ).map((row) => [row.id, row.entry_type]),
    );
    const order: unknown = JSON.parse(stream.active_order_json);
    if (
      !Array.isArray(order) ||
      order.length !== types.size ||
      new Set(order).size !== order.length ||
      order.some((id) => typeof id !== 'string' || !types.has(id))
    )
      throw new Error('Invalid stream order');
    return {
      kind: 'ok',
      value: {
        precondition: stream.precondition,
        entries: (order as string[]).map((entryId) => ({
          entryId,
          type: types.get(entryId)!,
        })),
      },
    };
  })();
}
