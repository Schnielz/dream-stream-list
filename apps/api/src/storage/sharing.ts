import {
  SHARING_LIMITS,
  type InvitationAcceptResponse,
  type InvitationPreviewResponse,
  type InvitationSummary,
  type JoinedStream,
  type SharedStream,
} from '@dream-stream/contracts';
import { readSessionAccount, type SessionAccount } from './agent-tokens.js';
import { deleteArchiveOfMember } from './archived-streams.js';
import { deletePinOfMember } from './pinned-streams.js';
import { deleteHiddenOpenCountOfMember } from './hidden-open-counts.js';
import { deleteFolderAssignmentsOfMember } from './folders.js';
import type { DatabaseConnection } from './index.js';
import { OnlineAccessError } from './online.js';
import {
  deletePersonalRemindersOfMember,
  deletePersonalRemindersOfStream,
} from './reminders.js';

/**
 * ADR-30 Phase 1: invitation links with explicit consent, membership end
 * and the sharing overview. Every transition re-checks session (including
 * `auth_generation`) and role inside its own `BEGIN IMMEDIATE` transaction;
 * token hashes are computed by the caller before the transaction starts.
 * Membership is the existing `stream_members` row: ending it deletes the
 * row (every access check is an existence join) and records the end on the
 * accepted link; a membership is never inserted again from the same link.
 */

/** Uniform `404 INVITATION_INVALID`: no oracle about why (ADR-30 §2). */
export class InvitationInvalidError extends Error {
  constructor() {
    super('Invitation invalid or expired.');
    this.name = 'InvitationInvalidError';
  }
}
export class InvitationLimitError extends Error {
  constructor() {
    super(
      `At most ${SHARING_LIMITS.maxOpenInvitations} open invitation links per stream.`,
    );
    this.name = 'InvitationLimitError';
  }
}
export class MemberLimitError extends Error {
  constructor() {
    super(`At most ${SHARING_LIMITS.maxMembers} members per stream.`);
    this.name = 'MemberLimitError';
  }
}
/** The owner can neither leave nor remove themself (409). */
export class OwnerCannotLeaveError extends Error {
  constructor() {
    super('The owner cannot leave the stream.');
    this.name = 'OwnerCannotLeaveError';
  }
}

const DAY_MS = 24 * 60 * 60 * 1_000;

function requireSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): SessionAccount {
  const account = readSessionAccount(db, sessionHash, now);
  if (!account) throw new OnlineAccessError(401);
  return account;
}

type Role = 'owner' | 'editor' | 'viewer';

/** The caller's role in a live stream, or `undefined` without membership. */
function roleIn(
  db: DatabaseConnection,
  streamId: string,
  userId: string,
): Role | undefined {
  const row = db
    .prepare(
      `SELECT stream_members.role FROM stream_members
       JOIN streams ON streams.id = stream_members.stream_id
       WHERE stream_members.stream_id = ? AND stream_members.user_id = ?
         AND streams.deleted_at IS NULL`,
    )
    .get(streamId, userId) as { role: Role } | undefined;
  return row?.role;
}

/** Owner-only management: anyone else gets 403 like for a foreign stream. */
function requireOwner(
  db: DatabaseConnection,
  streamId: string,
  userId: string,
): void {
  if (roleIn(db, streamId, userId) !== 'owner')
    throw new OnlineAccessError(403);
}

function countMembers(db: DatabaseConnection, streamId: string): number {
  return (
    db
      .prepare(
        'SELECT COUNT(*) AS count FROM stream_members WHERE stream_id = ?',
      )
      .get(streamId) as { count: number }
  ).count;
}

function countOpenInvitations(
  db: DatabaseConnection,
  streamId: string,
  now: string,
): number {
  return (
    db
      .prepare(
        `SELECT COUNT(*) AS count FROM stream_invitations
         WHERE stream_id = ? AND status = 'pending' AND expires_at > ?`,
      )
      .get(streamId, now) as { count: number }
  ).count;
}

/** Revokes every open link of a stream (remove with flag, stream deletion). */
export function revokeOpenInvitations(
  db: DatabaseConnection,
  streamId: string,
  now: string,
): void {
  db.prepare(
    `UPDATE stream_invitations SET status = 'revoked', decided_at = ?
     WHERE stream_id = ? AND status = 'pending'`,
  ).run(now, streamId);
}

/** Deletes one editor membership and records why on its accepted link. */
function endMembership(
  db: DatabaseConnection,
  streamId: string,
  userId: string,
  now: string,
  reason: 'left' | 'removed' | 'stream_deleted',
): void {
  const deleted = db
    .prepare(
      `DELETE FROM stream_members
       WHERE stream_id = ? AND user_id = ? AND role <> 'owner'`,
    )
    .run(streamId, userId);
  if (deleted.changes === 0) return;
  // #262 (ADR-33 §3): the member's personal reminders end with the
  // membership, in the same transaction; rejoining does not restore them.
  deletePersonalRemindersOfMember(db, streamId, userId);
  // ADR-36 §1: same for a personal folder assignment; rejoining never
  // restores it.
  deleteFolderAssignmentsOfMember(db, streamId, userId);
  // ADR-40 §1: and the archive row, so rejoining shows the stream again.
  deleteArchiveOfMember(db, streamId, userId);
  // ADR-44 §1: and the pin; rejoining starts unpinned.
  deletePinOfMember(db, streamId, userId);
  // ADR-46 §1: and the hidden open count; rejoining shows it again.
  deleteHiddenOpenCountOfMember(db, streamId, userId);
  db.prepare(
    `UPDATE stream_invitations SET ended_at = ?, end_reason = ?
     WHERE stream_id = ? AND redeemed_by_user_id = ? AND status = 'accepted'
       AND ended_at IS NULL`,
  ).run(now, reason, streamId, userId);
}

/**
 * Owner deletes a shared stream (ADR-30 §3): every other membership ends
 * with `stream_deleted` and open links are revoked, in the caller's
 * transaction.
 */
export function endSharingForDeletedStream(
  db: DatabaseConnection,
  streamId: string,
  now: string,
): void {
  const editors = db
    .prepare(
      `SELECT user_id FROM stream_members WHERE stream_id = ? AND role <> 'owner'`,
    )
    .all(streamId) as { user_id: string }[];
  for (const { user_id } of editors)
    endMembership(db, streamId, user_id, now, 'stream_deleted');
  revokeOpenInvitations(db, streamId, now);
  // #262 (ADR-33 §3): every personal reminder of the stream, the owner's too.
  deletePersonalRemindersOfStream(db, streamId);
}

export interface CreateInvitationInput {
  readonly invitationId: string;
  readonly tokenHash: string;
}

/** Owner only; at most 20 open links and 20 members per stream. */
export function createInvitation(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
  input: CreateInvitationInput,
): InvitationSummary {
  return db
    .transaction(() => {
      const account = requireSession(db, sessionHash, now);
      requireOwner(db, streamId, account.userId);
      if (
        countOpenInvitations(db, streamId, now) >=
        SHARING_LIMITS.maxOpenInvitations
      )
        throw new InvitationLimitError();
      if (countMembers(db, streamId) >= SHARING_LIMITS.maxMembers)
        throw new MemberLimitError();
      // Stored, never recomputed: a later TTL change does not touch old links.
      const expiresAt = new Date(
        Date.parse(now) + SHARING_LIMITS.invitationTtlDays * DAY_MS,
      ).toISOString();
      db.prepare(
        `INSERT INTO stream_invitations (id, stream_id, inviter_user_id, token_hash,
           status, created_at, expires_at)
         VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
      ).run(
        input.invitationId,
        streamId,
        account.userId,
        input.tokenHash,
        now,
        expiresAt,
      );
      return { invitationId: input.invitationId, createdAt: now, expiresAt };
    })
    .immediate();
}

interface InvitationRow {
  id: string;
  stream_id: string;
  status: 'pending' | 'accepted' | 'declined' | 'revoked';
  expires_at: string;
  redeemed_by_user_id: string | null;
  stream_name: string;
  inviter_name: string;
}

/** The link by hash, only while its stream is live. */
function findInvitation(
  db: DatabaseConnection,
  tokenHash: string,
): InvitationRow | undefined {
  return db
    .prepare(
      `SELECT stream_invitations.id, stream_invitations.stream_id, stream_invitations.status,
         stream_invitations.expires_at, stream_invitations.redeemed_by_user_id,
         streams.name AS stream_name, users.username AS inviter_name
       FROM stream_invitations
       JOIN streams ON streams.id = stream_invitations.stream_id
       JOIN users ON users.id = stream_invitations.inviter_user_id
       WHERE stream_invitations.token_hash = ? AND streams.deleted_at IS NULL`,
    )
    .get(tokenHash) as InvitationRow | undefined;
}

const isOpen = (invitation: InvitationRow, now: string) =>
  invitation.status === 'pending' && invitation.expires_at > now;

/** Case (a): the caller consumed this very link and is still a member. */
const consumedByMember = (
  invitation: InvitationRow,
  userId: string,
  role: Role | undefined,
) =>
  (invitation.status === 'accepted' || invitation.status === 'declined') &&
  invitation.redeemed_by_user_id === userId &&
  role !== undefined;

/**
 * Stream name, inviter and the caller's relation; nothing else before
 * consent. Read-only, so a repeated preview never changes anything.
 */
export function previewInvitation(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  tokenHash: string,
): InvitationPreviewResponse {
  return db.transaction(() => {
    const account = requireSession(db, sessionHash, now);
    const invitation = findInvitation(db, tokenHash);
    if (!invitation) throw new InvitationInvalidError();
    const role = roleIn(db, invitation.stream_id, account.userId);
    let relation: InvitationPreviewResponse['relation'];
    if (consumedByMember(invitation, account.userId, role)) relation = 'member';
    else if (!isOpen(invitation, now)) throw new InvitationInvalidError();
    else if (role === 'owner') relation = 'owner';
    else relation = role === undefined ? 'invitee' : 'member';
    return {
      streamName: invitation.stream_name,
      inviterName: invitation.inviter_name,
      expiresAt: invitation.expires_at,
      relation,
    };
  })();
}

/**
 * Membership start for a new member: `max(now, newest token of the account
 * + 1 ms)`, so a clock set back never re-activates an old agent selection
 * (ADR-30 §7). ISO strings from `toISOString()` compare lexicographically.
 */
function membershipStart(
  db: DatabaseConnection,
  userId: string,
  now: string,
): string {
  const { newest } = db
    .prepare(
      'SELECT MAX(created_at) AS newest FROM agent_tokens WHERE user_id = ?',
    )
    .get(userId) as { newest: string | null };
  if (newest === null) return now;
  const afterToken = new Date(Date.parse(newest) + 1).toISOString();
  return afterToken > now ? afterToken : now;
}

/** ADR-30 §2 order of checks (a)–(e) in one `BEGIN IMMEDIATE` transaction. */
export function acceptInvitation(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  tokenHash: string,
): InvitationAcceptResponse {
  return db
    .transaction((): InvitationAcceptResponse => {
      const account = requireSession(db, sessionHash, now);
      const invitation = findInvitation(db, tokenHash);
      if (!invitation) throw new InvitationInvalidError();
      const streamId = invitation.stream_id;
      const role = roleIn(db, streamId, account.userId);
      // (a) Repeated accept of the own, still active consumption.
      if (consumedByMember(invitation, account.userId, role))
        return { outcome: 'alreadyMember', streamId };
      // (b) Otherwise only an open link, never by the owner. An ended
      // membership from this link lands here: never inserted again.
      if (!isOpen(invitation, now) || role === 'owner')
        throw new InvitationInvalidError();
      // (c) Member through another link: consume this one as declined.
      if (role !== undefined) {
        consume(db, invitation.id, 'declined', account.userId, now);
        return { outcome: 'alreadyMember', streamId };
      }
      // (d) The link stays open when the stream is full.
      if (countMembers(db, streamId) >= SHARING_LIMITS.maxMembers)
        throw new MemberLimitError();
      // (e) Join and consume in the same transaction.
      db.prepare(
        `INSERT INTO stream_members (stream_id, user_id, role, created_at)
         VALUES (?, ?, 'editor', ?)`,
      ).run(streamId, account.userId, membershipStart(db, account.userId, now));
      consume(db, invitation.id, 'accepted', account.userId, now);
      return { outcome: 'joined', streamId };
    })
    .immediate();
}

function consume(
  db: DatabaseConnection,
  invitationId: string,
  status: 'accepted' | 'declined',
  userId: string,
  now: string,
): void {
  const updated = db
    .prepare(
      `UPDATE stream_invitations SET status = ?, redeemed_by_user_id = ?, decided_at = ?
       WHERE id = ? AND status = 'pending'`,
    )
    .run(status, userId, now, invitationId);
  if (updated.changes !== 1) throw new InvitationInvalidError();
}

/**
 * Consumes an open link as declined, also for a member through another
 * link (whose membership stays). Never ends a membership: after accept the
 * answer is the uniform error, leaving is a separate command.
 */
export function declineInvitation(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  tokenHash: string,
): void {
  db.transaction(() => {
    const account = requireSession(db, sessionHash, now);
    const invitation = findInvitation(db, tokenHash);
    if (
      !invitation ||
      !isOpen(invitation, now) ||
      roleIn(db, invitation.stream_id, account.userId) === 'owner'
    )
      throw new InvitationInvalidError();
    consume(db, invitation.id, 'declined', account.userId, now);
  }).immediate();
}

/**
 * Owner revokes an open link. Any other link (accepted, declined, expired,
 * revoked, unknown ID) answers the same without change; a membership is
 * never touched.
 */
export function revokeInvitation(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
  invitationId: string,
): void {
  db.transaction(() => {
    const account = requireSession(db, sessionHash, now);
    requireOwner(db, streamId, account.userId);
    db.prepare(
      `UPDATE stream_invitations SET status = 'revoked', decided_at = ?
       WHERE id = ? AND stream_id = ? AND status = 'pending' AND expires_at > ?`,
    ).run(now, invitationId, streamId, now);
  }).immediate();
}

/**
 * Owner removes a member; uniform for members, unknown names, never-joined
 * and already removed accounts. `revokeOpen` revokes every open link too.
 */
export function removeMember(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
  usernameNormalized: string,
  revokeOpen: boolean,
): void {
  db.transaction(() => {
    const account = requireSession(db, sessionHash, now);
    requireOwner(db, streamId, account.userId);
    const user = db
      .prepare('SELECT id FROM users WHERE username_normalized = ?')
      .get(usernameNormalized) as { id: string } | undefined;
    if (user?.id === account.userId) throw new OwnerCannotLeaveError();
    if (user) endMembership(db, streamId, user.id, now, 'removed');
    if (revokeOpen) revokeOpenInvitations(db, streamId, now);
  }).immediate();
}

/** A member leaves; without membership 403, the owner 409. */
export function leaveStream(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  streamId: string,
): void {
  db.transaction(() => {
    const account = requireSession(db, sessionHash, now);
    const role = roleIn(db, streamId, account.userId);
    if (role === undefined) throw new OnlineAccessError(403);
    if (role === 'owner') throw new OwnerCannotLeaveError();
    endMembership(db, streamId, account.userId, now, 'left');
  }).immediate();
}

/**
 * `GET /v1/sharing`: every live stream of the account with other members,
 * or (owner only) open links; one read transaction.
 */
export function sharingOverview(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): { streams: SharedStream[]; joined: JoinedStream[] } | undefined {
  return db.transaction(() => {
    const account = readSessionAccount(db, sessionHash, now);
    if (!account) return undefined;
    const streams = db
      .prepare(
        `SELECT streams.id, stream_members.role,
                stream_members.created_at AS joined_at FROM streams
         JOIN stream_members ON stream_members.stream_id = streams.id
         WHERE stream_members.user_id = ? AND streams.deleted_at IS NULL
         ORDER BY streams.created_at, streams.id`,
      )
      .all(account.userId) as { id: string; role: Role; joined_at: string }[];
    const membersOf = db.prepare(
      `SELECT users.username, stream_members.role FROM stream_members
       JOIN users ON users.id = stream_members.user_id
       WHERE stream_members.stream_id = ?
       ORDER BY stream_members.created_at, users.username_normalized`,
    );
    const openOf = db.prepare(
      `SELECT id, created_at, expires_at FROM stream_invitations
       WHERE stream_id = ? AND status = 'pending' AND expires_at > ?
       ORDER BY created_at, id`,
    );
    const result: SharedStream[] = [];
    // Membership start of joined streams (agent token selections, §7).
    const joined: JoinedStream[] = streams
      .filter((stream) => stream.role !== 'owner')
      .map((stream) => ({ streamId: stream.id, joinedAt: stream.joined_at }));
    for (const stream of streams) {
      const rows = membersOf.all(stream.id) as {
        username: string;
        role: Role;
      }[];
      const owner = rows.find((row) => row.role === 'owner');
      if (!owner) continue;
      const members = rows
        .filter((row) => row.role !== 'owner')
        .map((row) => row.username);
      const open =
        stream.role === 'owner'
          ? (
              openOf.all(stream.id, now) as {
                id: string;
                created_at: string;
                expires_at: string;
              }[]
            ).map((row) => ({
              invitationId: row.id,
              createdAt: row.created_at,
              expiresAt: row.expires_at,
            }))
          : [];
      if (members.length === 0 && open.length === 0) continue;
      result.push({
        streamId: stream.id,
        ownerName: owner.username,
        members,
        ...(stream.role === 'owner' ? { openInvitations: open } : {}),
      });
    }
    return { streams: result, joined };
  })();
}
