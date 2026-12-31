import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { createPreMigrationCopy } from './pre-migration-copy.js';
import {
  OnlineAccessError,
  OnlineConflict,
  dueOfRow,
  mutateOnline,
  remindOfRow,
  resolveOnline,
} from './online.js';
import { createScopedTokens, mutateScoped } from './scoped.js';
import {
  deleteFolderAssignmentsOfStream,
  deleteFolderForSession,
  putFolderAssignmentForSession,
  putFolderForSession,
  readFolderStateForSession,
} from './folders.js';
import {
  deleteArchiveOfStream,
  putArchivedStreamForSession,
  readArchivedStreamsForSession,
} from './archived-streams.js';
import {
  deletePinsOfStream,
  putPinnedStreamForSession,
  readPinnedStreamsForSession,
} from './pinned-streams.js';
import {
  deleteHiddenOpenCountsOfStream,
  putHiddenOpenCountForSession,
  readHiddenOpenCountsForSession,
} from './hidden-open-counts.js';
import { readStreamPreviewsForSession } from './stream-previews.js';
import {
  readDeletedEntriesForSession,
  restoreDeletedEntryForSession,
} from './deleted-entries.js';
import {
  deleteStreamIconForSession,
  putStreamIconForSession,
  readStreamIconsForSession,
} from './stream-icons.js';
import {
  getAccountLanguage,
  languageForUser,
  setAccountLanguage,
} from './preferences.js';
import {
  beginTransfer,
  cancelTransfer,
  commitTransfer,
  finishTransferPreparation,
  isTransferImageId,
  listTransferTargets,
  readTransferTargetCount,
  recordTransferCopy,
  resolveTransfer,
  sealExpiredTransfers,
  sealOpenTransfers,
  sealTransfer,
  type BeginTransferInput,
  type CommitTransferInput,
  type TransferKey,
} from './transfers.js';
import {
  agentAccount,
  applySubscriptionOutcome,
  claimDeliveries,
  cleanUpReminderData,
  deletePersonalReminder,
  finishDelivery,
  listPersonalReminders,
  ownPushSubscription,
  putPersonalReminder,
  readDeliveryContent,
  readDueOccasions,
  readRecipients,
  readVapidKeys,
  removePushSubscription,
  sessionAccount,
  sessionPushSubscriptionEndpoints,
  storeVapidKeys,
  upsertPushSubscription,
  type ClaimedDelivery,
  type DeliveryFinish,
  type NewDelivery,
  type ReminderOccasion,
  type StoredVapidKeys,
  type SubscriptionInput,
} from './reminders.js';
import { collectSearchHits } from '../search.js';
import type {
  AgentTokenSummary,
  EntryCreator,
  RemindBefore,
  OnlineMutationRequest,
  PriceCurrency,
  ScopedOnlineMutationRequest,
  StreamEntriesResponse,
  StreamIcon,
  StreamSummary,
  Language,
  SearchArchiveMode,
  RestoreEntryRequest,
} from '@dream-stream/contracts';
import {
  ALL_MEMBER_STREAMS,
  LAST_ACTIVITY_AT_SQL,
  STREAM_SCOPE_SQL,
  authenticateAgentToken,
  createAgentTokenForSession,
  listAgentTokensForSession,
  readSessionAccount,
  revokeAgentTokenForSession,
  revokeAllAgentTokensForSession,
  streamScopeOf,
  streamScopeParameters,
  touchAgentToken,
  type AgentPrincipal,
  type CreateAgentTokenInput,
  type SessionAccount,
  type StreamScope,
} from './agent-tokens.js';
import {
  mutateOnlineForAgent,
  readStreamStateForAgent,
  resolveOnlineForAgent,
} from './agent-writes.js';
import {
  acceptInvitation,
  createInvitation,
  declineInvitation,
  endSharingForDeletedStream,
  leaveStream,
  previewInvitation,
  removeMember,
  revokeInvitation,
  sharingOverview,
  type CreateInvitationInput,
} from './sharing.js';
import {
  authorizeImageUpload,
  commitStagedImage,
  deleteExpiredStagedImage,
  findImage,
  imageQuotaUsed,
  imageRowExists,
  listExpiredStagedImages,
  listImagesExpectingObjects,
  listPurgeCandidates,
  markImagePurged,
  mutateImages,
  readImageForAgent,
  readImageForSession,
  readImageIndexForAgent,
  readImageIndexForSession,
  type StagedImageInput,
} from './images.js';
import type { ImageMutationRequest } from '@dream-stream/contracts';

export type DatabaseConnection = Database.Database;

export interface Migration {
  readonly version: number;
  readonly name: string;
  apply(database: DatabaseConnection): void;
}

export interface OpenStorageOptions {
  readonly databasePath: string;
  readonly migrations?: readonly Migration[];
}

export interface CreateUserWithStandardStreamInput {
  readonly userId: string;
  readonly username: string;
  readonly usernameNormalized: string;
  readonly passwordHash: string;
  readonly streamId: string;
  readonly createdAt: string;
}

export interface CreateOwnedStreamInput {
  readonly streamId: string;
  readonly ownerUserId: string;
  readonly createdAt: string;
}

export interface CreatedUserWithStandardStream {
  readonly userId: string;
  readonly streamId: string;
}

export interface LoginUser {
  readonly userId: string;
  readonly passwordHash: string;
  readonly username: string;
  readonly authenticationGeneration: number;
  readonly defaultStreamId: string;
}

export interface CreateSessionInput {
  readonly sessionId: string;
  readonly userId: string;
  readonly sessionTokenHash: string;
  readonly authenticationGeneration: number;
  readonly expiresAt: string;
  readonly lastSeenAt: string;
  readonly createdAt: string;
}

export interface AuthenticateAndExtendSessionInput {
  readonly sessionTokenHash: string;
  readonly now: string;
  readonly expiresAt: string;
}

export interface AuthenticatedSession {
  readonly userId: string;
  readonly authenticationGeneration: number;
  /** Whether this call moved the expiry. */
  readonly extended: boolean;
  readonly expiresAt: string;
}

const SESSION_EXTENSION_INTERVAL_MILLISECONDS = 24 * 60 * 60 * 1_000;

export type StorageTable =
  | 'entries'
  | 'entry_images'
  | 'archived_streams'
  | 'pinned_streams'
  | 'folder_assignments'
  | 'folder_state'
  | 'hidden_open_counts'
  | 'folders'
  | 'item_transfer_images'
  | 'item_transfers'
  | 'personal_reminders'
  | 'push_subscriptions'
  | 'push_vapid_keys'
  | 'reminder_deliveries'
  | 'sessions'
  | 'stream_icons'
  | 'stream_invitations'
  | 'stream_members'
  | 'streams'
  | 'sync_writers'
  | 'users';

export class StorageSchemaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageSchemaError';
  }
}

export class UsernameAlreadyRegisteredError extends Error {
  constructor() {
    super('Username is already registered.');
    this.name = 'UsernameAlreadyRegisteredError';
  }
}

const migrationOne: Migration = {
  version: 1,
  name: 'initial-storage-schema',
  apply(database) {
    database.exec(`
      CREATE TABLE schema_meta (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        schema_version INTEGER NOT NULL CHECK (schema_version >= 0),
        protocol_version TEXT NOT NULL,
        sync_epoch TEXT NOT NULL
      );

      INSERT INTO schema_meta (id, schema_version, protocol_version, sync_epoch)
      VALUES (1, 0, '0.2', 'initial-epoch');

      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL CHECK (length(username) > 0),
        username_normalized TEXT NOT NULL UNIQUE CHECK (length(username_normalized) > 0),
        password_hash TEXT NOT NULL CHECK (length(password_hash) > 0),
        auth_generation INTEGER NOT NULL DEFAULT 1 CHECK (auth_generation >= 1),
        standard_stream_id TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (standard_stream_id) REFERENCES streams(id)
          DEFERRABLE INITIALLY DEFERRED
      );

      CREATE TABLE streams (
        id TEXT PRIMARY KEY,
        creator_user_id TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
        order_revision INTEGER NOT NULL DEFAULT 0 CHECK (order_revision >= 0),
        active_order_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        FOREIGN KEY (creator_user_id) REFERENCES users(id)
          DEFERRABLE INITIALLY DEFERRED
      );

      CREATE TABLE stream_members (
        stream_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
        created_at TEXT NOT NULL,
        PRIMARY KEY (stream_id, user_id),
        FOREIGN KEY (stream_id) REFERENCES streams(id) ON DELETE RESTRICT,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
      );

      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        session_token_hash TEXT NOT NULL UNIQUE CHECK (length(session_token_hash) > 0),
        auth_generation INTEGER NOT NULL CHECK (auth_generation >= 1),
        expires_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        revoked_at TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
      );

      CREATE TABLE entries (
        id TEXT PRIMARY KEY,
        stream_id TEXT NOT NULL,
        entry_type TEXT NOT NULL CHECK (entry_type IN ('item', 'heading')),
        created_at TEXT NOT NULL,
        creator_user_id TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        text_content TEXT,
        is_completed INTEGER CHECK (is_completed IN (0, 1)),
        changed_revision INTEGER NOT NULL DEFAULT 0 CHECK (changed_revision >= 0),
        deleted_at TEXT,
        CHECK (is_deleted = 1 OR text_content IS NOT NULL),
        CHECK (
          (entry_type = 'item' AND is_completed IN (0, 1))
          OR (entry_type = 'heading' AND is_completed IS NULL)
        ),
        CHECK (
          (is_deleted = 0 AND deleted_at IS NULL)
          OR (is_deleted = 1 AND deleted_at IS NOT NULL)
        ),
        FOREIGN KEY (stream_id) REFERENCES streams(id) ON DELETE RESTRICT,
        FOREIGN KEY (creator_user_id) REFERENCES users(id) ON DELETE RESTRICT
      );

      CREATE TABLE sync_writers (
        user_id TEXT NOT NULL,
        stream_id TEXT NOT NULL,
        writer_origin TEXT NOT NULL,
        last_envelope_number TEXT NOT NULL,
        last_payload_digest TEXT NOT NULL,
        last_receipt_json TEXT NOT NULL,
        last_revision INTEGER NOT NULL CHECK (last_revision >= 0),
        PRIMARY KEY (user_id, stream_id, writer_origin),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
        FOREIGN KEY (stream_id) REFERENCES streams(id) ON DELETE RESTRICT
      );

      CREATE INDEX entries_by_stream_changed_revision
        ON entries (stream_id, changed_revision);
      CREATE INDEX sessions_by_user_expiry
        ON sessions (user_id, expires_at);
      CREATE INDEX stream_members_by_user_stream
        ON stream_members (user_id, stream_id);
      CREATE INDEX sync_writers_by_stream_user
        ON sync_writers (stream_id, user_id);

      CREATE TRIGGER entries_immutable_identity
      BEFORE UPDATE OF stream_id, entry_type, created_at ON entries
      FOR EACH ROW
      WHEN NEW.stream_id <> OLD.stream_id
        OR NEW.entry_type <> OLD.entry_type
        OR NEW.created_at <> OLD.created_at
      BEGIN
        SELECT RAISE(ABORT, 'entries immutable identity fields');
      END;
    `);
  },
};

const migrationTwo: Migration = {
  version: 2,
  name: 'online-preconditions-and-results',
  apply(database) {
    database.exec(`ALTER TABLE streams ADD COLUMN precondition TEXT NOT NULL DEFAULT '';
      CREATE TABLE online_results (
        user_id TEXT NOT NULL REFERENCES users(id), stream_id TEXT NOT NULL REFERENCES streams(id),
        operation_id TEXT NOT NULL, request_digest TEXT, result_json TEXT NOT NULL,
        undo_json TEXT, PRIMARY KEY (user_id, stream_id, operation_id)
      );`);
  },
};
const migrationThree: Migration = {
  version: 3,
  name: 'private-stream-names',
  apply(database) {
    // SQLite fills existing rows with the default without rewriting identities,
    // entries, membership, revisions, or operation receipts.
    database.exec(`ALTER TABLE streams ADD COLUMN name TEXT NOT NULL DEFAULT 'Standardstream'
      CHECK (length(name) BETWEEN 1 AND 80 AND name = trim(name));
      ALTER TABLE streams ADD COLUMN deleted_at TEXT;`);
  },
};
/**
 * ADR-28 schema 4, complete for all phases: agent tokens with immutable
 * scopes and stream selection, audit columns on entries, and receipts keyed
 * by actor. `online_results` is rebuilt (copy of every row) so the actor is
 * part of the primary key; existing rows belong to the app actor `''`.
 */
const migrationFour: Migration = {
  version: 4,
  name: 'agent-tokens-and-actor-receipts',
  apply(database) {
    database.exec(`CREATE TABLE agent_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80 AND name = trim(name)),
        token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) > 0),
        scopes TEXT NOT NULL,
        all_streams INTEGER NOT NULL CHECK (all_streams IN (0, 1)),
        auth_generation INTEGER NOT NULL CHECK (auth_generation >= 1),
        created_at TEXT NOT NULL,
        expires_at TEXT,
        revoked_at TEXT,
        last_used_at TEXT
      );
      CREATE INDEX agent_tokens_by_user ON agent_tokens (user_id, revoked_at);
      CREATE TABLE agent_token_streams (
        token_id TEXT NOT NULL REFERENCES agent_tokens(id),
        stream_id TEXT NOT NULL REFERENCES streams(id),
        PRIMARY KEY (token_id, stream_id)
      );
      ALTER TABLE entries ADD COLUMN created_by_token_id TEXT REFERENCES agent_tokens(id);
      ALTER TABLE entries ADD COLUMN changed_by_token_id TEXT REFERENCES agent_tokens(id);
      CREATE TABLE online_results_v4 (
        user_id TEXT NOT NULL REFERENCES users(id),
        stream_id TEXT NOT NULL REFERENCES streams(id),
        actor_key TEXT NOT NULL,
        token_id TEXT REFERENCES agent_tokens(id),
        operation_id TEXT NOT NULL,
        request_digest TEXT,
        result_json TEXT NOT NULL,
        undo_json TEXT,
        command_kind TEXT,
        created_at TEXT,
        PRIMARY KEY (user_id, stream_id, actor_key, operation_id),
        CHECK ((token_id IS NULL AND actor_key = '')
          OR (token_id IS NOT NULL AND token_id = actor_key))
      );
      INSERT INTO online_results_v4 (user_id, stream_id, actor_key, token_id,
        operation_id, request_digest, result_json, undo_json)
      SELECT user_id, stream_id, '', NULL, operation_id, request_digest,
        result_json, undo_json FROM online_results;
      DROP TABLE online_results;
      ALTER TABLE online_results_v4 RENAME TO online_results;`);
  },
};
/**
 * #202 schema 5, purely additive: the optional entry price as whole minor
 * units plus currency. Both columns start NULL for every existing entry
 * (nothing is rewritten). SQLite treats a CHECK that evaluates to NULL as
 * satisfied, so each rule states NOT NULL explicitly: amount and currency are
 * both NULL or both set, the amount is an integer in range, the currency is
 * three upper-case letters (the currency list itself lives in the contracts),
 * and only items carry a price.
 */
const migrationFive: Migration = {
  version: 5,
  name: 'entry-price',
  apply(database) {
    database.exec(`ALTER TABLE entries ADD COLUMN price_amount_minor INTEGER
        CHECK (price_amount_minor IS NULL
          OR (typeof(price_amount_minor) = 'integer' AND price_amount_minor BETWEEN 0 AND 99999999));
      ALTER TABLE entries ADD COLUMN price_currency TEXT
        CHECK ((price_amount_minor IS NULL AND price_currency IS NULL)
          OR (price_amount_minor IS NOT NULL AND price_currency IS NOT NULL
            AND typeof(price_currency) = 'text' AND price_currency GLOB '[A-Z][A-Z][A-Z]'
            AND entry_type = 'item'));`);
  },
};
/**
 * ADR-30 schema 6, additive and forward-only: invitation links (one row per
 * link, only the SHA-256 of the token) and at most one owner per stream.
 * Membership itself stays the existing `stream_members` row; ending it
 * deletes that row and records `ended_at`/`end_reason` on the accepted link.
 * SQLite treats a CHECK that evaluates to NULL as satisfied, so every rule
 * over a nullable column states `IS NULL`/`IS NOT NULL` explicitly.
 */
const migrationSix: Migration = {
  version: 6,
  name: 'stream-sharing-invitations',
  apply(database) {
    database.exec(`CREATE TABLE stream_invitations (
        id TEXT PRIMARY KEY,
        stream_id TEXT NOT NULL REFERENCES streams(id),
        inviter_user_id TEXT NOT NULL REFERENCES users(id),
        token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) > 0),
        status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'declined', 'revoked')),
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        redeemed_by_user_id TEXT REFERENCES users(id),
        decided_at TEXT,
        ended_at TEXT,
        end_reason TEXT CHECK (end_reason IS NULL OR end_reason IN ('left', 'removed', 'stream_deleted')),
        CHECK (expires_at > created_at),
        CHECK ((status = 'pending' AND decided_at IS NULL)
          OR (status <> 'pending' AND decided_at IS NOT NULL)),
        CHECK ((status IN ('accepted', 'declined') AND redeemed_by_user_id IS NOT NULL)
          OR (status IN ('pending', 'revoked') AND redeemed_by_user_id IS NULL)),
        CHECK ((ended_at IS NULL AND end_reason IS NULL)
          OR (ended_at IS NOT NULL AND end_reason IS NOT NULL)),
        CHECK (end_reason IS NULL OR status = 'accepted')
      );
      CREATE INDEX stream_invitations_by_stream ON stream_invitations (stream_id, status, expires_at);
      CREATE UNIQUE INDEX stream_invitations_one_active_membership
        ON stream_invitations (stream_id, redeemed_by_user_id) WHERE status = 'accepted' AND ended_at IS NULL;
      CREATE UNIQUE INDEX stream_members_one_owner ON stream_members (stream_id) WHERE role = 'owner';`);
  },
};
/**
 * #125 schema 7 (ADR-32, E1 = B), additive and forward-only: an item's due
 * date is either a calendar day (`due_date`) or a UTC instant with seconds
 * 00 plus the IANA zone it was entered in (`due_at` + `due_tz`), never both.
 * Every existing entry starts NULL (nothing is rewritten). SQLite treats a
 * CHECK that evaluates to NULL as satisfied, so each rule states `IS NULL` /
 * `IS NOT NULL` explicitly; `date(x) IS x` and `strftime(…) IS x` reject
 * days SQLite would normalise (2026-02-30); SQLite keeps `24:00` as a valid
 * time, so the hour is bounded separately. The zone list
 * itself is checked in the shared write path (contracts), not here.
 */
const migrationSeven: Migration = {
  version: 7,
  name: 'entry-due-date',
  apply(database) {
    database.exec(`ALTER TABLE entries ADD COLUMN due_date TEXT
        CHECK (due_date IS NULL
          OR (typeof(due_date) = 'text' AND entry_type = 'item'
            AND due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
            AND date(due_date) IS due_date
            AND due_date BETWEEN '2000-01-01' AND '2099-12-31'));
      ALTER TABLE entries ADD COLUMN due_at TEXT
        CHECK (due_at IS NULL
          OR (typeof(due_at) = 'text' AND entry_type = 'item' AND due_date IS NULL
            AND due_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:00Z'
            AND strftime('%Y-%m-%dT%H:%M:00Z', due_at) IS due_at
            AND substr(due_at, 12, 2) < '24'
            AND due_at BETWEEN '2000-01-01T00:00:00Z' AND '2099-12-31T23:59:00Z'));
      ALTER TABLE entries ADD COLUMN due_tz TEXT
        CHECK ((due_at IS NULL AND due_tz IS NULL)
          OR (due_at IS NOT NULL AND due_tz IS NOT NULL AND typeof(due_tz) = 'text'
            AND length(due_tz) BETWEEN 1 AND 64
            AND due_tz NOT GLOB '*[^A-Za-z0-9_+/-]*'));`);
  },
};
/**
 * ADR-31 schema 8, additive and forward-only: metadata of images at entries
 * (the bytes live in MinIO, reached only through the `media` service). The
 * ID is client-chosen and global; the object key derives from `stream_id`
 * and `id` only, so no path or key column exists. `state` is authoritative;
 * one CHECK per state pins exactly its allowed NULLs, and because SQLite
 * treats a CHECK that evaluates to NULL as satisfied, each rule states
 * `IS NULL` / `IS NOT NULL` explicitly. A `purged` row stays as tombstone so
 * its ID is never handed out again; only an expired `staged` row is deleted.
 */
const migrationEight: Migration = {
  version: 8,
  name: 'entry-images',
  apply(database) {
    database.exec(`CREATE TABLE entry_images (
        id TEXT PRIMARY KEY,
        stream_id TEXT NOT NULL REFERENCES streams(id),
        state TEXT NOT NULL CHECK (state IN ('staged', 'attached', 'detached', 'purged')),
        entry_id TEXT REFERENCES entries(id),
        uploader_user_id TEXT NOT NULL REFERENCES users(id),
        position INTEGER,
        width INTEGER NOT NULL,
        height INTEGER NOT NULL,
        full_bytes INTEGER NOT NULL,
        thumb_bytes INTEGER NOT NULL,
        source_sha256 TEXT NOT NULL CHECK (typeof(source_sha256) = 'text' AND length(source_sha256) = 64),
        created_at TEXT NOT NULL,
        attached_at TEXT,
        detached_at TEXT,
        purged_at TEXT,
        CHECK (state <> 'staged' OR (entry_id IS NULL AND position IS NULL
          AND attached_at IS NULL AND detached_at IS NULL AND purged_at IS NULL)),
        CHECK (state <> 'attached' OR (entry_id IS NOT NULL AND position IS NOT NULL
          AND attached_at IS NOT NULL AND detached_at IS NULL AND purged_at IS NULL)),
        CHECK (state <> 'detached' OR (entry_id IS NOT NULL AND position IS NULL
          AND attached_at IS NOT NULL AND detached_at IS NOT NULL AND purged_at IS NULL)),
        CHECK (state <> 'purged' OR (entry_id IS NOT NULL AND position IS NULL
          AND attached_at IS NOT NULL AND purged_at IS NOT NULL)),
        CHECK (position IS NULL OR (typeof(position) = 'integer' AND position BETWEEN 0 AND 3)),
        CHECK (typeof(width) = 'integer' AND typeof(height) = 'integer'
          AND typeof(full_bytes) = 'integer' AND typeof(thumb_bytes) = 'integer'
          AND width > 0 AND height > 0 AND full_bytes > 0 AND thumb_bytes > 0)
      );
      CREATE UNIQUE INDEX entry_images_position ON entry_images (entry_id, position) WHERE state = 'attached';
      CREATE INDEX entry_images_by_stream ON entry_images (stream_id, state);
      CREATE INDEX entry_images_by_uploader ON entry_images (uploader_user_id, state);`);
  },
};
/**
 * #262 schema 9 (ADR-33 §8; follows ADR-31's schema 8), additive and forward-only, exactly one `exec`:
 * the shared reminder columns on `entries` (plus the internal
 * `due_remind_changed_at`, never on the wire), personal reminders, push
 * subscriptions bound to their session, the delivery log (at most once per
 * occasion and device) and the single VAPID key row. Existing rows stay
 * NULL. Every CHECK over a nullable column states `IS NULL`/`IS NOT NULL`
 * explicitly (SQLite treats a NULL CHECK as satisfied).
 */
const migrationNine: Migration = {
  version: 9,
  name: 'entry-reminders',
  apply(database) {
    database.exec(`ALTER TABLE entries ADD COLUMN remind_value INTEGER
        CHECK (remind_value IS NULL OR (typeof(remind_value) = 'integer'
          AND entry_type = 'item'
          AND (due_date IS NOT NULL OR due_at IS NOT NULL)));
      ALTER TABLE entries ADD COLUMN remind_unit TEXT
        CHECK ((remind_unit IS NULL AND remind_value IS NULL)
          OR (remind_unit IS NOT NULL AND remind_value IS NOT NULL
            AND ((remind_unit = 'minutes' AND remind_value BETWEEN 0 AND 999)
              OR (remind_unit = 'hours' AND remind_value BETWEEN 1 AND 999)
              OR (remind_unit = 'days' AND remind_value BETWEEN 1 AND 365))));
      ALTER TABLE entries ADD COLUMN remind_tz TEXT
        CHECK ((remind_tz IS NULL AND remind_value IS NULL)
          OR (remind_tz IS NOT NULL AND remind_value IS NOT NULL
            AND typeof(remind_tz) = 'text'
            AND length(remind_tz) BETWEEN 1 AND 64
            AND remind_tz NOT GLOB '*[^A-Za-z0-9_+/-]*'));
      ALTER TABLE entries ADD COLUMN due_remind_changed_at TEXT
        CHECK ((due_remind_changed_at IS NULL
            OR (typeof(due_remind_changed_at) = 'text'
              AND (due_date IS NOT NULL OR due_at IS NOT NULL)))
          AND (remind_value IS NULL OR due_remind_changed_at IS NOT NULL));

      CREATE TABLE personal_reminders (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE RESTRICT,
        stream_id TEXT NOT NULL REFERENCES streams(id) ON DELETE RESTRICT,
        before_value INTEGER NOT NULL CHECK (typeof(before_value) = 'integer'),
        before_unit TEXT NOT NULL,
        zone TEXT NOT NULL CHECK (typeof(zone) = 'text' AND length(zone) BETWEEN 1 AND 64
          AND zone NOT GLOB '*[^A-Za-z0-9_+/-]*'),
        armed_at TEXT NOT NULL,
        PRIMARY KEY (user_id, entry_id),
        CHECK ((before_unit = 'minutes' AND before_value BETWEEN 0 AND 999)
          OR (before_unit = 'hours' AND before_value BETWEEN 1 AND 999)
          OR (before_unit = 'days' AND before_value BETWEEN 1 AND 365))
      );
      CREATE INDEX personal_reminders_by_stream ON personal_reminders (stream_id, user_id);
      CREATE INDEX personal_reminders_by_entry ON personal_reminders (entry_id);

      CREATE TABLE push_subscriptions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
        endpoint TEXT NOT NULL UNIQUE CHECK (length(endpoint) BETWEEN 9 AND 1024
          AND substr(endpoint, 1, 8) = 'https://'),
        endpoint_hash TEXT NOT NULL UNIQUE CHECK (length(endpoint_hash) = 64),
        p256dh TEXT NOT NULL CHECK (length(p256dh) = 87),
        auth TEXT NOT NULL CHECK (length(auth) = 22),
        zone TEXT NOT NULL CHECK (length(zone) BETWEEN 1 AND 64
          AND zone NOT GLOB '*[^A-Za-z0-9_+/-]*'),
        created_at TEXT NOT NULL,
        last_success_at TEXT,
        failure_count INTEGER NOT NULL DEFAULT 0 CHECK (failure_count >= 0)
      );
      CREATE INDEX push_subscriptions_by_user ON push_subscriptions (user_id);
      CREATE INDEX push_subscriptions_by_session ON push_subscriptions (session_id);

      CREATE TABLE reminder_deliveries (
        endpoint_hash TEXT NOT NULL,
        entry_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('shared', 'personal')),
        reminder_user_id TEXT NOT NULL,
        fire_at TEXT NOT NULL,
        recipient_user_id TEXT NOT NULL,
        subscription_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN
          ('claimed', 'sent', 'retry', 'failed', 'unknown', 'gone', 'cancelled')),
        attempts INTEGER NOT NULL CHECK (attempts BETWEEN 1 AND 3),
        next_attempt_at TEXT CHECK (next_attempt_at IS NULL
          OR typeof(next_attempt_at) = 'text'),
        claimed_at TEXT NOT NULL,
        finished_at TEXT,
        http_status INTEGER,
        PRIMARY KEY (endpoint_hash, entry_id, kind, reminder_user_id, fire_at),
        CHECK ((kind = 'shared') = (reminder_user_id = '')),
        CHECK ((status = 'retry') = (next_attempt_at IS NOT NULL))
      );
      CREATE INDEX reminder_deliveries_retry_due ON reminder_deliveries (next_attempt_at)
        WHERE status = 'retry';
      CREATE INDEX reminder_deliveries_by_claimed ON reminder_deliveries (claimed_at);

      CREATE TABLE push_vapid_keys (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        public_key TEXT NOT NULL CHECK (length(public_key) = 87),
        private_key TEXT NOT NULL CHECK (length(private_key) = 43),
        created_at TEXT NOT NULL
      );`);
  },
};
/**
 * #273 schema 10 (ADR-34 §3/§4), additive and forward-only, exactly one
 * `exec`: the item transfer journal. One row per transfer operation, keyed
 * like its receipt in `online_results` (account, source stream, app actor,
 * operation ID), so a generic resolve and the transfer routes seal the same
 * identity. Rows are never deleted: expiry and abort set `cancelled`, they
 * never free the replay barrier. `plan_json` holds only IDs, revisions and
 * the mover's own reminder values, never entry texts.
 *
 * `item_transfer_images` reserves every planned image copy (new global ID,
 * target stream, planned entry, position) before any `media` call.
 * `reserved` counts against the mover's quota until the copy is recorded
 * as a `staged` row of `entry_images` (`copied`); `published` after the
 * commit attached it, `discarded` after a cancel (objects are orphans for
 * the cleaner). Every CHECK over a nullable column states `IS NULL`/`IS NOT
 * NULL` explicitly (SQLite treats a NULL CHECK as satisfied).
 */
const migrationTen: Migration = {
  version: 10,
  name: 'item-transfers',
  apply(database) {
    database.exec(`CREATE TABLE item_transfers (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        source_stream_id TEXT NOT NULL REFERENCES streams(id) ON DELETE RESTRICT,
        actor_key TEXT NOT NULL CHECK (actor_key = ''),
        operation_id TEXT NOT NULL CHECK (length(operation_id) BETWEEN 1 AND 128),
        request_digest TEXT NOT NULL CHECK (typeof(request_digest) = 'text' AND length(request_digest) = 64),
        state TEXT NOT NULL CHECK (state IN ('preparing', 'prepared', 'applied', 'cancelled')),
        writer_epoch TEXT NOT NULL CHECK (length(writer_epoch) > 0),
        prepare_token TEXT NOT NULL CHECK (length(prepare_token) BETWEEN 16 AND 128),
        plan_json TEXT NOT NULL CHECK (json_valid(plan_json)),
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        finished_at TEXT,
        PRIMARY KEY (user_id, source_stream_id, actor_key, operation_id),
        CHECK (expires_at > created_at),
        CHECK ((state IN ('preparing', 'prepared') AND finished_at IS NULL)
          OR (state IN ('applied', 'cancelled') AND finished_at IS NOT NULL))
      );
      CREATE INDEX item_transfers_open ON item_transfers (state, expires_at);
      CREATE TABLE item_transfer_images (
        image_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        source_stream_id TEXT NOT NULL,
        actor_key TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        target_stream_id TEXT NOT NULL REFERENCES streams(id) ON DELETE RESTRICT,
        target_entry_id TEXT NOT NULL,
        source_image_id TEXT NOT NULL REFERENCES entry_images(id) ON DELETE RESTRICT,
        position INTEGER NOT NULL CHECK (typeof(position) = 'integer' AND position BETWEEN 0 AND 3),
        reserved_bytes INTEGER NOT NULL CHECK (typeof(reserved_bytes) = 'integer' AND reserved_bytes > 0),
        state TEXT NOT NULL CHECK (state IN ('reserved', 'copied', 'published', 'discarded')),
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id, source_stream_id, actor_key, operation_id)
          REFERENCES item_transfers (user_id, source_stream_id, actor_key, operation_id) ON DELETE RESTRICT
      );
      CREATE INDEX item_transfer_images_by_transfer
        ON item_transfer_images (user_id, source_stream_id, actor_key, operation_id);
      CREATE INDEX item_transfer_images_by_state ON item_transfer_images (user_id, state);`);
  },
};
/**
 * ADR-36 schema 11 (#283 part 2), additive: personal, account-scoped
 * stream folders. `folder_state.revision` is the account's optimistic
 * counter for the whole folder feature (one row per account, created on
 * first write). `folders` are client-identified; `folder_assignments` caps
 * each stream at one folder per account (`PRIMARY KEY (user_id,
 * stream_id)`). Deleting the referenced user/stream/folder is restricted;
 * the application removes assignments explicitly in the same transaction a
 * membership ends or a stream is soft-deleted (ADR-36 §1), so `ON DELETE
 * RESTRICT` here only guards against a bypass of that application code.
 */
const migrationEleven: Migration = {
  version: 11,
  name: 'stream-folders',
  apply(database) {
    database.exec(`
      CREATE TABLE folder_state (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
        revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
      );
      CREATE TABLE folders (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX folders_by_user ON folders (user_id);
      CREATE TABLE folder_assignments (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        stream_id TEXT NOT NULL REFERENCES streams(id) ON DELETE RESTRICT,
        folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE RESTRICT,
        PRIMARY KEY (user_id, stream_id)
      );
      CREATE INDEX folder_assignments_by_folder ON folder_assignments (folder_id);`);
  },
};
/**
 * ADR-38 schema 12 (#282 PR 1), additive: shared stream icons (emoji +
 * colour). One row per stream, written by the owner only, read by every
 * live member (`apps/api/src/storage/stream-icons.ts`). A live stream
 * (`ON DELETE RESTRICT`) is never hard-deleted, so no application cleanup
 * is needed on stream deletion, unlike the folder assignments above; reads
 * filter on `streams.deleted_at IS NULL` instead (ADR-38 §1).
 */
const migrationTwelve: Migration = {
  version: 12,
  name: 'stream-icons',
  apply(database) {
    database.exec(`
      CREATE TABLE stream_icons (
        stream_id TEXT PRIMARY KEY REFERENCES streams(id) ON DELETE RESTRICT,
        emoji TEXT,
        color TEXT NOT NULL CHECK (color IN ('gray','red','orange','yellow','green','teal','blue','purple')),
        updated_at TEXT NOT NULL,
        updated_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT
      );`);
  },
};
/**
 * ADR-38 §7 schema 13 (#282 PR 2), additive: own uploaded image instead of
 * an emoji. `emoji` and `image_id` are never both set (checked in code,
 * `apps/api/src/storage/stream-icons.ts`); the unique index enforces one
 * stream per referenced image. The image row stays `staged` for as long as
 * it is referenced (`apps/api/src/storage/images.ts` cleaner guards).
 */
const migrationThirteen: Migration = {
  version: 13,
  name: 'stream-icon-images',
  apply(database) {
    database.exec(`
      ALTER TABLE stream_icons ADD COLUMN image_id TEXT REFERENCES entry_images(id) ON DELETE RESTRICT;
      CREATE UNIQUE INDEX stream_icons_image ON stream_icons(image_id) WHERE image_id IS NOT NULL;`);
  },
};
/**
 * #352 schema 14 (ADR-39 §2), additive: the account's own language
 * preference. Every account (existing and new) starts `NULL`: on the next
 * start the client resolves the language from the browser (English
 * fallback) and stores it once; afterwards only the settings change it
 * (ADR-39 §1,
 * `apps/api/src/preference-routes.ts`). Production migration (release) only
 * after Nils' release go (ADR-39 header); this migration itself is
 * forward-only and safe to ship.
 */
const migrationFourteen: Migration = {
  version: 14,
  name: 'account-language',
  apply(database) {
    database.exec(`
      ALTER TABLE users ADD COLUMN language TEXT CHECK (language IS NULL OR language IN ('de','en'));`);
  },
};
/**
 * ADR-40 schema 15 (#284), additive: the personal stream archive. A row
 * means this account archived the stream. Rows are removed explicitly in the
 * transaction that ends a membership or soft-deletes a stream (ADR-40 §1),
 * so `ON DELETE RESTRICT` only guards against a bypass of that code.
 * Production migration (release) only after Nils' release go.
 */
const migrationFifteen: Migration = {
  version: 15,
  name: 'stream-archive',
  apply(database) {
    database.exec(`
      CREATE TABLE archived_streams (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        stream_id TEXT NOT NULL REFERENCES streams(id) ON DELETE RESTRICT,
        archived_at TEXT NOT NULL,
        PRIMARY KEY (user_id, stream_id)
      );
      CREATE INDEX archived_streams_by_stream ON archived_streams (stream_id);`);
  },
};
/**
 * ADR-44 schema 16 (#391), additive: personal stream pins. Rows are removed
 * explicitly in the transaction that changes a stream's level, archives or
 * deletes it or ends a membership, so `ON DELETE RESTRICT` only guards
 * against a bypass of that code. No pins for existing accounts. Production
 * migration (release) only after Nils' release go.
 */
const migrationSixteen: Migration = {
  version: 16,
  name: 'stream-pins',
  apply(database) {
    database.exec(`
      CREATE TABLE pinned_streams (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        stream_id TEXT NOT NULL REFERENCES streams(id) ON DELETE RESTRICT,
        pinned_at TEXT NOT NULL,
        PRIMARY KEY (user_id, stream_id)
      );
      CREATE INDEX pinned_streams_by_stream ON pinned_streams (stream_id);`);
  },
};
/**
 * ADR-46 schema 17 (#432), additive: a row hides a stream's open count for one
 * account. Rows are removed explicitly in the transaction that deletes the
 * stream or ends a membership (`ON DELETE RESTRICT` as above). No rows for
 * existing accounts. Production migration (release) only after Nils' release go.
 */
const migrationSeventeen: Migration = {
  version: 17,
  name: 'hidden-open-counts',
  apply(database) {
    database.exec(`
      CREATE TABLE hidden_open_counts (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        stream_id TEXT NOT NULL REFERENCES streams(id) ON DELETE RESTRICT,
        hidden_at TEXT NOT NULL,
        PRIMARY KEY (user_id, stream_id)
      );
      CREATE INDEX hidden_open_counts_by_stream ON hidden_open_counts (stream_id);`);
  },
};
export const DEFAULT_MIGRATIONS: readonly Migration[] = [
  migrationOne,
  migrationTwo,
  migrationThree,
  migrationFour,
  migrationFive,
  migrationSix,
  migrationSeven,
  migrationEight,
  migrationNine,
  migrationTen,
  migrationEleven,
  migrationTwelve,
  migrationThirteen,
  migrationFourteen,
  migrationFifteen,
  migrationSixteen,
  migrationSeventeen,
];

export class Storage {
  readonly schemaVersion: number;
  readonly journalMode: string;
  readonly foreignKeysEnabled: boolean;
  /** ADR-30 Phase 2: epoch and MAC key random per writer start, never stored. */
  private readonly scopedTokens = createScopedTokens();

  constructor(private readonly database: DatabaseConnection) {
    this.schemaVersion = readSchemaVersion(database);
    // A fresh opaque token on every writer start fences pre-restore clients,
    // including backups whose numeric revisions happen to match.
    if (this.schemaVersion >= 2)
      database
        .transaction(() => {
          const streams = database.prepare('SELECT id FROM streams').all() as {
            id: string;
          }[];
          for (const { id } of streams)
            database
              .prepare('UPDATE streams SET precondition = ? WHERE id = ?')
              .run(randomUUID(), id);
          // #273 (ADR-34 §4): a plan of an earlier writer is never
          // continued; it is sealed (cancelled), its copies discarded.
          if (this.schemaVersion >= 10)
            sealOpenTransfers(database, new Date().toISOString());
        })
        .immediate();
    this.journalMode = readJournalMode(database.pragma('journal_mode'));
    this.foreignKeysEnabled = readForeignKeysEnabled(database);
  }

  mutateOnline(
    sessionHash: string,
    now: string,
    streamId: string,
    input: OnlineMutationRequest,
  ) {
    return mutateOnline(this.database, sessionHash, now, streamId, input);
  }

  /** ADR-30 §4 Phase 2: precondition per entry or order (opt-in route). */
  mutateScopedOnline(
    sessionHash: string,
    now: string,
    streamId: string,
    input: ScopedOnlineMutationRequest,
  ) {
    return mutateScoped(
      this.database,
      this.scopedTokens,
      sessionHash,
      now,
      streamId,
      input,
    );
  }

  resolveOnline(
    sessionHash: string,
    now: string,
    streamId: string,
    operationId: string,
  ) {
    // #273: the app actor's generic seal also cancels an open item
    // transfer of the same key (ADR-34 §3, shared key identity).
    return resolveOnline(
      this.database,
      sessionHash,
      now,
      streamId,
      operationId,
      (userId) =>
        void sealTransfer(
          this.database,
          { userId, sourceStreamId: streamId, operationId },
          now,
        ),
    );
  }

  // ADR-28 Phase 2: agent writes; the token is re-verified inside the
  // write transaction (revocation, expiry and generation take effect at once).

  mutateOnlineForAgent(
    tokenHash: string,
    now: string,
    streamId: string,
    input: OnlineMutationRequest,
  ) {
    return mutateOnlineForAgent(this.database, tokenHash, now, streamId, input);
  }

  resolveOnlineForAgent(
    tokenHash: string,
    now: string,
    streamId: string,
    operationId: string,
  ) {
    return resolveOnlineForAgent(
      this.database,
      tokenHash,
      now,
      streamId,
      operationId,
    );
  }

  readStreamStateForAgent(tokenHash: string, now: string, streamId: string) {
    return readStreamStateForAgent(this.database, tokenHash, now, streamId);
  }

  // ADR-30: invitation links and membership; cookie sessions only.

  createInvitationForSession(
    sessionHash: string,
    now: string,
    streamId: string,
    input: CreateInvitationInput,
  ) {
    return createInvitation(this.database, sessionHash, now, streamId, input);
  }

  previewInvitationForSession(
    sessionHash: string,
    now: string,
    tokenHash: string,
  ) {
    return previewInvitation(this.database, sessionHash, now, tokenHash);
  }

  acceptInvitationForSession(
    sessionHash: string,
    now: string,
    tokenHash: string,
  ) {
    return acceptInvitation(this.database, sessionHash, now, tokenHash);
  }

  declineInvitationForSession(
    sessionHash: string,
    now: string,
    tokenHash: string,
  ): void {
    declineInvitation(this.database, sessionHash, now, tokenHash);
  }

  revokeInvitationForSession(
    sessionHash: string,
    now: string,
    streamId: string,
    invitationId: string,
  ): void {
    revokeInvitation(this.database, sessionHash, now, streamId, invitationId);
  }

  removeMemberForSession(
    sessionHash: string,
    now: string,
    streamId: string,
    usernameNormalized: string,
    revokeOpen: boolean,
  ): void {
    removeMember(
      this.database,
      sessionHash,
      now,
      streamId,
      usernameNormalized,
      revokeOpen,
    );
  }

  leaveStreamForSession(sessionHash: string, now: string, streamId: string) {
    leaveStream(this.database, sessionHash, now, streamId);
  }

  sharingOverviewForSession(sessionHash: string, now: string) {
    return sharingOverview(this.database, sessionHash, now);
  }

  // ADR-40 (#284): personal stream archive; cookie sessions only.

  readPinnedStreamsForSession(sessionHash: string, now: string) {
    return readPinnedStreamsForSession(this.database, sessionHash, now);
  }

  readHiddenOpenCountsForSession(sessionHash: string, now: string) {
    return readHiddenOpenCountsForSession(this.database, sessionHash, now);
  }

  putHiddenOpenCountForSession(
    sessionHash: string,
    now: string,
    streamId: string,
    hidden: boolean,
  ) {
    return putHiddenOpenCountForSession(
      this.database,
      sessionHash,
      now,
      streamId,
      hidden,
    );
  }

  readStreamPreviewsForSession(sessionHash: string, now: string) {
    return readStreamPreviewsForSession(this.database, sessionHash, now);
  }

  putPinnedStreamForSession(
    sessionHash: string,
    now: string,
    streamId: string,
    pinned: boolean,
  ) {
    return putPinnedStreamForSession(
      this.database,
      sessionHash,
      now,
      streamId,
      pinned,
    );
  }

  readArchivedStreamsForSession(sessionHash: string, now: string) {
    return readArchivedStreamsForSession(this.database, sessionHash, now);
  }

  putArchivedStreamForSession(
    sessionHash: string,
    now: string,
    streamId: string,
    archived: boolean,
  ) {
    return putArchivedStreamForSession(
      this.database,
      sessionHash,
      now,
      streamId,
      archived,
    );
  }

  // ADR-42 (#189): restore deleted entries; cookie sessions only.

  readDeletedEntriesForSession(
    sessionHash: string,
    now: string,
    streamId: string,
  ) {
    return readDeletedEntriesForSession(
      this.database,
      sessionHash,
      now,
      streamId,
    );
  }

  restoreDeletedEntryForSession(
    sessionHash: string,
    now: string,
    streamId: string,
    request: RestoreEntryRequest,
  ) {
    restoreDeletedEntryForSession(
      this.database,
      sessionHash,
      now,
      streamId,
      request,
    );
  }

  // ADR-36 (#283 part 2): personal stream folders; cookie sessions only.

  readFolderStateForSession(sessionHash: string, now: string) {
    return readFolderStateForSession(this.database, sessionHash, now);
  }

  putFolderForSession(
    sessionHash: string,
    now: string,
    folderId: string,
    name: string,
    revision: string,
  ) {
    return putFolderForSession(
      this.database,
      sessionHash,
      now,
      folderId,
      name,
      revision,
    );
  }

  deleteFolderForSession(
    sessionHash: string,
    now: string,
    folderId: string,
    revision: string,
  ) {
    return deleteFolderForSession(
      this.database,
      sessionHash,
      now,
      folderId,
      revision,
    );
  }

  // ADR-38 (#282 PR 1): shared stream icons; cookie sessions only.

  readStreamIconsForSession(sessionHash: string, now: string) {
    return readStreamIconsForSession(this.database, sessionHash, now);
  }

  putStreamIconForSession(
    sessionHash: string,
    now: string,
    streamId: string,
    emoji: string | null,
    color: StreamIcon['color'],
    imageId: string | null,
  ) {
    return putStreamIconForSession(
      this.database,
      sessionHash,
      now,
      streamId,
      emoji,
      color,
      imageId,
    );
  }

  deleteStreamIconForSession(
    sessionHash: string,
    now: string,
    streamId: string,
  ) {
    return deleteStreamIconForSession(
      this.database,
      sessionHash,
      now,
      streamId,
    );
  }

  // #352 (ADR-39 §2/§3): account language preference; cookie sessions only.

  getAccountLanguage(sessionHash: string, now: string) {
    return getAccountLanguage(this.database, sessionHash, now);
  }

  setAccountLanguage(sessionHash: string, now: string, language: Language) {
    return setAccountLanguage(this.database, sessionHash, now, language);
  }

  languageForUser(userId: string) {
    return languageForUser(this.database, userId);
  }

  putFolderAssignmentForSession(
    sessionHash: string,
    now: string,
    streamId: string,
    folderId: string | null,
    revision: string,
  ) {
    return putFolderAssignmentForSession(
      this.database,
      sessionHash,
      now,
      streamId,
      folderId,
      revision,
    );
  }

  // #262 (ADR-33): personal reminders (own rows only) and push devices.

  listPersonalRemindersForSession(
    sessionHash: string,
    now: string,
    streamId: string,
  ) {
    return listPersonalReminders(
      this.database,
      () => ({ account: sessionAccount(this.database, sessionHash, now) }),
      streamId,
    );
  }

  putPersonalReminderForSession(
    sessionHash: string,
    now: string,
    streamId: string,
    entryId: string,
    value: { readonly before: RemindBefore; readonly zone: string },
  ) {
    return putPersonalReminder(
      this.database,
      () => ({ account: sessionAccount(this.database, sessionHash, now) }),
      now,
      streamId,
      entryId,
      value,
    );
  }

  deletePersonalReminderForSession(
    sessionHash: string,
    now: string,
    streamId: string,
    entryId: string,
  ): void {
    deletePersonalReminder(
      this.database,
      () => ({ account: sessionAccount(this.database, sessionHash, now) }),
      streamId,
      entryId,
    );
  }

  /** Agent routes: the token owner's reminders, stream selection applies. */
  listPersonalRemindersForAgent(
    tokenHash: string,
    now: string,
    streamId: string,
  ) {
    return listPersonalReminders(
      this.database,
      () => agentAccount(this.database, tokenHash, now),
      streamId,
    );
  }

  putPersonalReminderForAgent(
    tokenHash: string,
    now: string,
    streamId: string,
    entryId: string,
    value: { readonly before: RemindBefore; readonly zone: string },
  ) {
    return putPersonalReminder(
      this.database,
      () => agentAccount(this.database, tokenHash, now),
      now,
      streamId,
      entryId,
      value,
    );
  }

  deletePersonalReminderForAgent(
    tokenHash: string,
    now: string,
    streamId: string,
    entryId: string,
  ): void {
    deletePersonalReminder(
      this.database,
      () => agentAccount(this.database, tokenHash, now),
      streamId,
      entryId,
    );
  }

  upsertPushSubscriptionForSession(
    sessionHash: string,
    now: string,
    input: SubscriptionInput,
  ): void {
    upsertPushSubscription(this.database, sessionHash, now, input);
  }

  removePushSubscriptionForSession(
    sessionHash: string,
    now: string,
    endpoint: string,
  ): void {
    removePushSubscription(this.database, sessionHash, now, endpoint);
  }

  ownPushSubscriptionForSession(
    sessionHash: string,
    now: string,
    endpoint: string,
  ) {
    return ownPushSubscription(this.database, sessionHash, now, endpoint);
  }

  /** #358 (ADR-33 §5): this session's own registered endpoints, for recovery. */
  pushSubscriptionEndpointsForSession(
    sessionHash: string,
    now: string,
  ): string[] {
    return sessionPushSubscriptionEndpoints(this.database, sessionHash, now);
  }

  /** The account behind a valid session (with its session row ID). */
  readSessionAccountId(sessionHash: string, now: string) {
    return sessionAccount(this.database, sessionHash, now);
  }

  /** ADR-33 §6: generated once (outside), stored; the stored row wins. */
  vapidKeys(generate: () => StoredVapidKeys, now: string): StoredVapidKeys {
    return (
      readVapidKeys(this.database) ??
      storeVapidKeys(this.database, generate(), now)
    );
  }

  /** The planner's reads and short writes (ADR-33 §4). */
  readonly reminders = {
    dueOccasions: (nowMs: number, windowMs: number) =>
      readDueOccasions(this.database, nowMs, windowMs),
    recipients: (occasion: ReminderOccasion, now: string) =>
      readRecipients(this.database, occasion, now),
    claim: (fresh: readonly NewDelivery[], now: string) =>
      claimDeliveries(this.database, fresh, now),
    content: (delivery: ClaimedDelivery, now: string) =>
      readDeliveryContent(this.database, delivery, now),
    finish: (delivery: ClaimedDelivery, finish: DeliveryFinish, now: string) =>
      finishDelivery(this.database, delivery, finish, now),
    languageForUser: (userId: string) => languageForUser(this.database, userId),
    subscriptionOutcome: (
      subscriptionId: string,
      finish: DeliveryFinish,
      now: string,
    ) =>
      this.database
        .transaction(() =>
          applySubscriptionOutcome(this.database, subscriptionId, finish, now),
        )
        .immediate(),
    cleanUp: (now: string, deliveriesBefore: string) =>
      cleanUpReminderData(this.database, now, deliveriesBefore),
  };

  // ADR-31 (schema 8): images at entries; bytes live behind `media`.

  authorizeImageUpload(sessionHash: string, now: string, streamId: string) {
    return authorizeImageUpload(this.database, sessionHash, now, streamId);
  }

  findImage(imageId: string) {
    return findImage(this.database, imageId);
  }

  imageQuotaUsed(userId: string): number {
    return imageQuotaUsed(this.database, userId);
  }

  commitStagedImage(input: StagedImageInput): void {
    commitStagedImage(this.database, input);
  }

  readImageForSession(
    sessionHash: string,
    now: string,
    streamId: string,
    imageId: string,
  ) {
    return readImageForSession(
      this.database,
      sessionHash,
      now,
      streamId,
      imageId,
    );
  }

  readImageIndexForSession(sessionHash: string, now: string, streamId: string) {
    return readImageIndexForSession(this.database, sessionHash, now, streamId);
  }

  mutateImages(
    sessionHash: string,
    now: string,
    streamId: string,
    input: ImageMutationRequest,
    isReserved?: (imageId: string) => boolean,
  ) {
    return mutateImages(
      this.database,
      this.scopedTokens,
      sessionHash,
      now,
      streamId,
      input,
      isReserved,
    );
  }

  listExpiredStagedImages(createdBefore: string) {
    return listExpiredStagedImages(this.database, createdBefore);
  }

  deleteExpiredStagedImage(imageId: string, createdBefore: string): boolean {
    return deleteExpiredStagedImage(this.database, imageId, createdBefore);
  }

  listImagePurgeCandidates(cutoff: string) {
    return listPurgeCandidates(this.database, cutoff);
  }

  markImagePurged(imageId: string, cutoff: string, now: string): boolean {
    return markImagePurged(this.database, imageId, cutoff, now);
  }

  imageRowExists(imageId: string, streamId: string): boolean {
    return imageRowExists(this.database, imageId, streamId);
  }

  listImagesExpectingObjects() {
    return listImagesExpectingObjects(this.database);
  }

  // #273 (ADR-34, schema 10): atomic item transfers. The scoped epoch is the
  // writer epoch a plan is bound to; tokens are MAC-checked by the caller.

  /** Current writer epoch and scoped token codec (MAC checks before locks). */
  get transferTokens() {
    return this.scopedTokens;
  }

  listTransferTargetsForSession(
    sessionHash: string,
    now: string,
    sourceStreamId: string,
  ) {
    return listTransferTargets(this.database, sessionHash, now, sourceStreamId);
  }

  beginTransfer(input: BeginTransferInput) {
    return beginTransfer(this.database, input);
  }

  recordTransferCopy(
    key: TransferKey,
    epoch: string,
    imageId: string,
    sizes: { readonly fullBytes: number; readonly thumbBytes: number },
    now: string,
  ) {
    return recordTransferCopy(this.database, key, epoch, imageId, sizes, now);
  }

  finishTransferPreparation(key: TransferKey, epoch: string): boolean {
    return finishTransferPreparation(this.database, key, epoch);
  }

  cancelTransfer(key: TransferKey, now: string) {
    return cancelTransfer(this.database, key, now);
  }

  readTransferTargetCount(
    sourceStreamId: string,
    operationId: string,
    prepareToken: string,
  ): number {
    return readTransferTargetCount(
      this.database,
      sourceStreamId,
      operationId,
      prepareToken,
    );
  }

  commitTransfer(input: CommitTransferInput) {
    return commitTransfer(this.database, input);
  }

  resolveTransfer(
    sessionHash: string,
    now: string,
    sourceStreamId: string,
    operationId: string,
  ) {
    return resolveTransfer(
      this.database,
      sessionHash,
      now,
      sourceStreamId,
      operationId,
    );
  }

  sealExpiredTransfers(now: string) {
    return sealExpiredTransfers(this.database, now);
  }

  isTransferImageId(imageId: string): boolean {
    return isTransferImageId(this.database, imageId);
  }

  /** #410: one tiny real read for `/health`; throws if SQLite cannot serve it. */
  checkReadable(): void {
    const row = this.database
      .prepare('SELECT schema_version FROM schema_meta WHERE id = 1')
      .get();
    if (row === undefined) throw new Error('Schema metadata is missing.');
  }

  close(): void {
    this.database.close();
  }

  countRows(table: StorageTable): number {
    const row = this.database
      .prepare(`SELECT COUNT(*) AS count FROM ${table}`)
      .get() as { count: number };
    return row.count;
  }

  readSessionIdentity(sessionTokenHash: string, now: string) {
    const row = this.database
      .prepare(
        `SELECT users.id, users.username, users.standard_stream_id, sessions.auth_generation, sessions.expires_at
      FROM sessions JOIN users ON users.id = sessions.user_id
      WHERE sessions.session_token_hash = ? AND sessions.revoked_at IS NULL
        AND sessions.expires_at > ? AND sessions.auth_generation = users.auth_generation`,
      )
      .get(sessionTokenHash, now) as
      | {
          id: string;
          username: string;
          standard_stream_id: string;
          auth_generation: number;
          expires_at: string;
        }
      | undefined;
    return (
      row && {
        accountId: row.id,
        defaultStreamId: row.standard_stream_id,
        authenticationGeneration: String(row.auth_generation),
        sessionExpiresAt: row.expires_at,
        username: row.username,
      }
    );
  }

  listStreamsForSession(sessionTokenHash: string, now: string) {
    const session = this.database
      .prepare(
        `
      SELECT sessions.user_id FROM sessions
      INNER JOIN users ON users.id = sessions.user_id
      WHERE sessions.session_token_hash = ? AND sessions.revoked_at IS NULL
        AND sessions.expires_at > ? AND sessions.auth_generation = users.auth_generation
    `,
      )
      .get(sessionTokenHash, now) as { user_id: string } | undefined;
    if (session === undefined) return undefined;
    return this.listStreams(session.user_id, ALL_MEMBER_STREAMS);
  }

  private listStreams(userId: string, scope: StreamScope): StreamSummary[] {
    const rows = this.database
      .prepare(
        `
      SELECT streams.id, streams.name, streams.created_at,
        CAST(streams.revision AS TEXT) AS revision,
        CAST(streams.order_revision AS TEXT) AS order_revision, stream_members.role,
        ${LAST_ACTIVITY_AT_SQL} AS last_activity_at
      FROM streams INNER JOIN stream_members ON stream_members.stream_id = streams.id
      WHERE stream_members.user_id = ?
        AND streams.deleted_at IS NULL AND ${STREAM_SCOPE_SQL}
      ORDER BY streams.created_at, streams.id
    `,
      )
      .all(userId, ...streamScopeParameters(scope)) as {
      id: string;
      name: string;
      created_at: string;
      revision: string;
      order_revision: string;
      role: 'owner' | 'editor' | 'viewer';
      last_activity_at: string;
    }[];
    return rows.map((row) => ({
      streamId: row.id,
      name: row.name,
      createdAt: row.created_at,
      lastActivityAt: row.last_activity_at,
      role: row.role,
      revision: row.revision,
      orderRevision: row.order_revision,
    }));
  }

  readStreamEntriesForSession(
    sessionTokenHash: string,
    now: string,
    streamId: string,
  ) {
    return this.database.transaction(() => {
      const session = this.database
        .prepare(
          `SELECT sessions.user_id FROM sessions
        INNER JOIN users ON users.id = sessions.user_id
        WHERE sessions.session_token_hash = ? AND sessions.revoked_at IS NULL
          AND sessions.expires_at > ? AND sessions.auth_generation = users.auth_generation`,
        )
        .get(sessionTokenHash, now) as { user_id: string } | undefined;
      if (!session) return { kind: 'unauthenticated' as const };
      const page = this.readEntries(
        session.user_id,
        streamId,
        ALL_MEMBER_STREAMS,
      );
      return page.kind === 'ok' ? { ...page, userId: session.user_id } : page;
    })();
  }

  /**
   * ADR-30 §4 Phase 2: the classic page plus epoch, order token and one
   * token per live entry, all from the same read transaction.
   */
  readScopedStreamEntriesForSession(
    sessionTokenHash: string,
    now: string,
    streamId: string,
  ) {
    const read = this.readScopedPage(sessionTokenHash, now, streamId, false);
    if (read.kind !== 'ok') return read;
    return { kind: 'ok' as const, value: this.scopedPage(streamId, read) };
  }

  /**
   * #232: the scoped page plus the creator of every live entry, from the
   * same read transaction. `self` compares with the session's account (an
   * agent token writes as its account); the username stays after the
   * creator left. Never an account ID.
   */
  readAttributedStreamEntriesForSession(
    sessionTokenHash: string,
    now: string,
    streamId: string,
  ) {
    const read = this.readScopedPage(sessionTokenHash, now, streamId, true);
    if (read.kind !== 'ok') return read;
    return {
      kind: 'ok' as const,
      value: { ...this.scopedPage(streamId, read), creators: read.creators },
    };
  }

  private readScopedPage(
    sessionTokenHash: string,
    now: string,
    streamId: string,
    withCreators: boolean,
  ) {
    return this.database.transaction(() => {
      const page = this.readStreamEntriesForSession(
        sessionTokenHash,
        now,
        streamId,
      );
      if (page.kind !== 'ok') return page;
      const stream = this.database
        .prepare('SELECT order_revision FROM streams WHERE id = ?')
        .get(streamId) as { order_revision: number };
      const rows = this.database
        .prepare(
          'SELECT id, changed_revision FROM entries WHERE stream_id = ? AND is_deleted = 0',
        )
        .all(streamId) as { id: string; changed_revision: number }[];
      const changed = new Map(
        rows.map((row) => [row.id, row.changed_revision]),
      );
      const revisions = page.value.order.map((entryId) => {
        const revision = changed.get(entryId);
        if (revision === undefined) throw new Error('Invalid stream order');
        return [entryId, revision] as const;
      });
      return {
        kind: 'ok' as const,
        page: page.value,
        orderRevision: stream.order_revision,
        revisions,
        creators: withCreators
          ? this.readCreators(page.userId, streamId, page.value.order)
          : {},
      };
    })();
  }

  /** Token MACs after the read transaction, from the revisions read in it. */
  private scopedPage(
    streamId: string,
    read: {
      page: StreamEntriesResponse;
      orderRevision: number;
      revisions: readonly (readonly [string, number])[];
    },
  ) {
    const tokens = this.scopedTokens;
    const entryPreconditions: Record<string, string> = {};
    for (const [entryId, revision] of read.revisions)
      entryPreconditions[entryId] = tokens.entry(streamId, entryId, revision);
    return {
      ...read.page,
      epoch: tokens.epoch,
      orderPrecondition: tokens.order(streamId, read.orderRevision),
      entryPreconditions,
    };
  }

  /** Creator per live entry in `order`; `users` rows are never deleted. */
  private readCreators(
    userId: string,
    streamId: string,
    order: readonly string[],
  ): Record<string, EntryCreator> {
    const rows = this.database
      .prepare(
        `SELECT entries.id, entries.creator_user_id = ? AS self, users.username
        FROM entries INNER JOIN users ON users.id = entries.creator_user_id
        WHERE entries.stream_id = ? AND entries.is_deleted = 0`,
      )
      .all(userId, streamId) as {
      id: string;
      self: number;
      username: string;
    }[];
    const byId = new Map(rows.map((row) => [row.id, row]));
    const creators: Record<string, EntryCreator> = {};
    for (const entryId of order) {
      const row = byId.get(entryId);
      if (!row) throw new Error('Invalid stream order');
      creators[entryId] = { self: row.self === 1, name: row.username };
    }
    return creators;
  }

  private readEntries(userId: string, streamId: string, scope: StreamScope) {
    const stream = this.database
      .prepare(
        `SELECT CAST(streams.revision AS TEXT) AS revision,
        CAST(streams.order_revision AS TEXT) AS order_revision, streams.active_order_json, streams.precondition
        FROM streams INNER JOIN stream_members ON stream_members.stream_id = streams.id
        WHERE streams.id = ? AND stream_members.user_id = ? AND streams.deleted_at IS NULL
          AND ${STREAM_SCOPE_SQL}`,
      )
      .get(streamId, userId, ...streamScopeParameters(scope)) as
      | {
          revision: string;
          order_revision: string;
          active_order_json: string;
          precondition: string;
        }
      | undefined;
    if (!stream) return { kind: 'forbidden' as const };
    const rows = this.database
      .prepare(
        `SELECT id, entry_type, created_at, text_content, is_completed,
          price_amount_minor, price_currency, due_date, due_at, due_tz,
          remind_value, remind_unit, remind_tz
        FROM entries WHERE stream_id = ? AND is_deleted = 0`,
      )
      .all(streamId) as {
      id: string;
      entry_type: 'item' | 'heading';
      created_at: string;
      text_content: string;
      is_completed: number | null;
      price_amount_minor: number | null;
      price_currency: PriceCurrency | null;
      due_date: string | null;
      due_at: string | null;
      due_tz: string | null;
      remind_value: number | null;
      remind_unit: string | null;
      remind_tz: string | null;
    }[];
    const order: unknown = JSON.parse(stream.active_order_json);
    if (
      !Array.isArray(order) ||
      order.some((id: unknown) => typeof id !== 'string') ||
      new Set(order).size !== order.length ||
      order.length !== rows.length
    )
      throw new Error('Invalid stream order');
    const byId = new Map(rows.map((row) => [row.id, row]));
    const entries = order.map((id: string) => {
      const row = byId.get(id);
      if (!row) throw new Error('Invalid stream order');
      const base = { entryId: row.id, streamId, createdAt: row.created_at };
      return row.entry_type === 'item'
        ? {
            ...base,
            type: 'item' as const,
            content: {
              text: row.text_content,
              checked: row.is_completed === 1,
              ...(row.price_amount_minor !== null && row.price_currency !== null
                ? {
                    price: {
                      amountMinor: row.price_amount_minor,
                      currency: row.price_currency,
                    },
                  }
                : {}),
              ...dueOfRow(row),
              ...remindOfRow(row),
            },
          }
        : {
            ...base,
            type: 'heading' as const,
            content: { text: row.text_content },
          };
    });
    return {
      kind: 'ok' as const,
      value: {
        revision: stream.revision,
        precondition: stream.precondition,
        orderRevision: stream.order_revision,
        order: order as string[],
        entries,
      },
    };
  }

  /**
   * ADR-27: searches the live entries of every non-deleted stream the session
   * account is a member of. Session, streams and entries come from one read
   * transaction; matching happens in TypeScript (German case folding).
   */
  searchEntriesForSession(
    sessionTokenHash: string,
    now: string,
    query: string,
    archive?: SearchArchiveMode,
  ) {
    return this.database.transaction(() => {
      const session = this.database
        .prepare(
          `SELECT sessions.user_id FROM sessions
        INNER JOIN users ON users.id = sessions.user_id
        WHERE sessions.session_token_hash = ? AND sessions.revoked_at IS NULL
          AND sessions.expires_at > ? AND sessions.auth_generation = users.auth_generation`,
        )
        .get(sessionTokenHash, now) as { user_id: string } | undefined;
      if (!session) return { kind: 'unauthenticated' as const };
      return {
        kind: 'ok' as const,
        value: this.searchEntries(
          session.user_id,
          query,
          ALL_MEMBER_STREAMS,
          archive,
        ),
      };
    })();
  }

  /** ADR-27 matching over the streams a reader may see (ADR-28 §3). */
  private searchEntries(
    userId: string,
    query: string,
    scope: StreamScope,
    archive?: SearchArchiveMode,
  ) {
    // ADR-40 §2: filtered before the hit limit, on the stream list only;
    // `collectSearchHits` ignores entries of unlisted streams.
    const archiveSql =
      archive === undefined
        ? ''
        : `AND streams.id ${archive === 'only' ? 'IN' : 'NOT IN'}
            (SELECT stream_id FROM archived_streams
             WHERE user_id = stream_members.user_id)`;
    const streams = (
      this.database
        .prepare(
          `SELECT streams.id, streams.name, streams.active_order_json
          FROM streams INNER JOIN stream_members ON stream_members.stream_id = streams.id
          WHERE stream_members.user_id = ? AND streams.deleted_at IS NULL
            AND ${STREAM_SCOPE_SQL} ${archiveSql}
          ORDER BY streams.created_at, streams.id`,
        )
        .all(userId, ...streamScopeParameters(scope)) as {
        id: string;
        name: string;
        active_order_json: string;
      }[]
    ).map((row) => {
      const order: unknown = JSON.parse(row.active_order_json);
      if (
        !Array.isArray(order) ||
        order.some((id: unknown) => typeof id !== 'string')
      )
        throw new Error('Invalid stream order');
      return { streamId: row.id, name: row.name, order: order as string[] };
    });
    const entries = (
      this.database
        .prepare(
          `SELECT entries.id, entries.stream_id, entries.entry_type,
            entries.text_content, entries.is_completed
          FROM entries
          INNER JOIN streams ON streams.id = entries.stream_id
          INNER JOIN stream_members ON stream_members.stream_id = entries.stream_id
          WHERE stream_members.user_id = ? AND streams.deleted_at IS NULL
            AND entries.is_deleted = 0 AND ${STREAM_SCOPE_SQL}`,
        )
        .all(userId, ...streamScopeParameters(scope)) as {
        id: string;
        stream_id: string;
        entry_type: 'item' | 'heading';
        text_content: string;
        is_completed: number | null;
      }[]
    ).map((row) => ({
      entryId: row.id,
      streamId: row.stream_id,
      type: row.entry_type,
      text: row.text_content,
      checked: row.entry_type === 'item' ? row.is_completed === 1 : null,
    }));
    return collectSearchHits(streams, entries, query);
  }

  // ADR-28: agent tokens. Management needs a cookie session; reads verify
  // the token again inside their read transaction (revocation is immediate).

  readSessionAccount(
    sessionTokenHash: string,
    now: string,
  ): SessionAccount | undefined {
    return readSessionAccount(this.database, sessionTokenHash, now);
  }

  createAgentTokenForSession(
    sessionTokenHash: string,
    now: string,
    input: CreateAgentTokenInput,
  ): AgentTokenSummary {
    return createAgentTokenForSession(
      this.database,
      sessionTokenHash,
      now,
      input,
    );
  }

  listAgentTokensForSession(sessionTokenHash: string, now: string) {
    return listAgentTokensForSession(this.database, sessionTokenHash, now);
  }

  revokeAgentTokenForSession(
    sessionTokenHash: string,
    now: string,
    tokenId: string,
  ) {
    return revokeAgentTokenForSession(
      this.database,
      sessionTokenHash,
      now,
      tokenId,
    );
  }

  revokeAllAgentTokensForSession(sessionTokenHash: string, now: string) {
    return revokeAllAgentTokensForSession(this.database, sessionTokenHash, now);
  }

  authenticateAgentToken(
    tokenHash: string,
    now: string,
  ): AgentPrincipal | undefined {
    return authenticateAgentToken(this.database, tokenHash, now);
  }

  listStreamsForAgent(tokenHash: string, now: string) {
    return this.database.transaction(() => {
      const principal = authenticateAgentToken(this.database, tokenHash, now);
      return principal
        ? this.listStreams(principal.userId, streamScopeOf(principal))
        : undefined;
    })();
  }

  readStreamEntriesForAgent(tokenHash: string, now: string, streamId: string) {
    return this.database.transaction(() => {
      const principal = authenticateAgentToken(this.database, tokenHash, now);
      if (!principal) return { kind: 'unauthenticated' as const };
      return this.readEntries(
        principal.userId,
        streamId,
        streamScopeOf(principal),
      );
    })();
  }

  readImageForAgent(
    tokenHash: string,
    now: string,
    streamId: string,
    imageId: string,
  ) {
    return this.database.transaction(() => {
      const principal = authenticateAgentToken(this.database, tokenHash, now);
      if (!principal) return { kind: 'unauthenticated' as const };
      return readImageForAgent(this.database, principal, streamId, imageId);
    })();
  }

  readImageIndexForAgent(tokenHash: string, now: string, streamId: string) {
    return this.database.transaction(() => {
      const principal = authenticateAgentToken(this.database, tokenHash, now);
      if (!principal) return { kind: 'unauthenticated' as const };
      return readImageIndexForAgent(this.database, principal, streamId);
    })();
  }

  searchEntriesForAgent(tokenHash: string, now: string, query: string) {
    return this.database.transaction(() => {
      const principal = authenticateAgentToken(this.database, tokenHash, now);
      if (!principal) return { kind: 'unauthenticated' as const };
      return {
        kind: 'ok' as const,
        value: this.searchEntries(
          principal.userId,
          query,
          streamScopeOf(principal),
        ),
      };
    })();
  }

  /** Best effort; never throws (ADR-28 §1). */
  touchAgentToken(
    token: Pick<AgentPrincipal, 'tokenId' | 'lastUsedAt'>,
    now: string,
  ): boolean {
    return touchAgentToken(this.database, token, now);
  }

  userCanAccessStream(userId: string, streamId: string): boolean {
    return (
      this.database
        .prepare(
          `SELECT 1 FROM stream_members
           INNER JOIN streams ON streams.id = stream_members.stream_id
           WHERE stream_members.user_id = ? AND stream_members.stream_id = ?
             AND streams.deleted_at IS NULL LIMIT 1`,
        )
        .get(userId, streamId) !== undefined
    );
  }

  userCanAccessEntry(userId: string, entryId: string): boolean {
    return (
      this.database
        .prepare(
          `SELECT 1 FROM entries
           INNER JOIN stream_members ON stream_members.stream_id = entries.stream_id
           INNER JOIN streams ON streams.id = entries.stream_id
           WHERE stream_members.user_id = ? AND entries.id = ?
             AND streams.deleted_at IS NULL LIMIT 1`,
        )
        .get(userId, entryId) !== undefined
    );
  }

  createUserWithStandardStream(
    input: CreateUserWithStandardStreamInput,
  ): CreatedUserWithStandardStream {
    requireNonEmptyFields({ ...input });

    const create = this.database.transaction(() => {
      this.database
        .prepare(
          `INSERT INTO users (
            id,
            username,
            username_normalized,
            password_hash,
            auth_generation,
            standard_stream_id,
            created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.userId,
          input.username,
          input.usernameNormalized,
          input.passwordHash,
          1,
          input.streamId,
          input.createdAt,
        );
      this.insertOwnedStream(input.streamId, input.userId, input.createdAt);
    });

    try {
      create();
    } catch (error: unknown) {
      if (isUsernameNormalizedUniqueConstraint(error)) {
        throw new UsernameAlreadyRegisteredError();
      }
      throw error;
    }
    return { userId: input.userId, streamId: input.streamId };
  }

  createOwnedStream(input: CreateOwnedStreamInput): void {
    requireNonEmptyFields({ ...input });
    this.database.transaction(() => {
      this.insertOwnedStream(
        input.streamId,
        input.ownerUserId,
        input.createdAt,
      );
    })();
  }

  /** Authentication and owner membership insertion share one SQLite write lock. */
  createStreamForSession(
    sessionTokenHash: string,
    now: string,
    name: string,
  ): StreamSummary {
    const streamId = `stream-${randomUUID()}`;
    return this.database
      .transaction(() => {
        const session = this.database
          .prepare(
            `SELECT sessions.user_id FROM sessions JOIN users ON users.id = sessions.user_id
         WHERE sessions.session_token_hash = ? AND sessions.revoked_at IS NULL
           AND sessions.expires_at > ? AND sessions.auth_generation = users.auth_generation`,
          )
          .get(sessionTokenHash, now) as { user_id: string } | undefined;
        if (!session) throw new OnlineAccessError(401);
        this.insertOwnedStream(streamId, session.user_id, now, name);
        return {
          streamId,
          name,
          createdAt: now,
          lastActivityAt: now,
          role: 'owner' as const,
          revision: '0',
          orderRevision: '0',
        };
      })
      .immediate();
  }

  /** Owner-only rename; names do not affect entry revisions or preconditions. */
  renameStreamForSession(
    sessionTokenHash: string,
    now: string,
    streamId: string,
    name: string,
  ): StreamSummary {
    return this.database
      .transaction(() => {
        this.requireOwnedLiveStream(sessionTokenHash, now, streamId);
        this.database
          .prepare('UPDATE streams SET name = ? WHERE id = ?')
          .run(name, streamId);
        const row = this.database
          .prepare(
            `SELECT streams.name, streams.created_at, CAST(streams.revision AS TEXT) AS revision,
          CAST(streams.order_revision AS TEXT) AS order_revision,
          ${LAST_ACTIVITY_AT_SQL} AS last_activity_at
          FROM streams WHERE streams.id = ?`,
          )
          .get(streamId) as {
          name: string;
          created_at: string;
          revision: string;
          order_revision: string;
          last_activity_at: string;
        };
        return {
          streamId,
          name: row.name,
          createdAt: row.created_at,
          lastActivityAt: row.last_activity_at,
          role: 'owner' as const,
          revision: row.revision,
          orderRevision: row.order_revision,
        };
      })
      .immediate();
  }

  /**
   * Soft-deletes a confirmed owned stream (owner only, ADR-30 §3).
   * The confirmed precondition must still be current, and rotating it makes
   * every in-flight entry write against the stream fail.
   */
  deleteStreamForSession(
    sessionTokenHash: string,
    now: string,
    streamId: string,
    precondition: string,
  ): { deleted: true; streamId: string } {
    return this.database
      .transaction(() => {
        this.requireOwnedLiveStream(sessionTokenHash, now, streamId);
        const row = this.database
          .prepare('SELECT precondition FROM streams WHERE id = ?')
          .get(streamId) as { precondition: string };
        if (row.precondition !== precondition)
          throw new OnlineConflict('Stale precondition');
        this.database
          .prepare(
            'UPDATE streams SET deleted_at = ?, precondition = ? WHERE id = ?',
          )
          .run(now, randomUUID(), streamId);
        // ADR-30 §3: gone for everyone; memberships end, open links revoked.
        endSharingForDeletedStream(this.database, streamId, now);
        // ADR-36 §1: every account's folder assignment of this stream ends
        // too (including the owner's own, which `endMembership` never
        // touches); rejoining a re-created stream of the same ID cannot
        // happen (IDs are never reused).
        deleteFolderAssignmentsOfStream(this.database, streamId);
        // ADR-40 §1: likewise every account's archive row.
        deleteArchiveOfStream(this.database, streamId);
        // ADR-44 §1: and every account's pin.
        deletePinsOfStream(this.database, streamId);
        deleteHiddenOpenCountsOfStream(this.database, streamId);
        return { deleted: true as const, streamId };
      })
      .immediate();
  }

  private requireOwnedLiveStream(
    sessionTokenHash: string,
    now: string,
    streamId: string,
  ): string {
    const session = this.database
      .prepare(
        `SELECT sessions.user_id FROM sessions JOIN users ON users.id = sessions.user_id
         WHERE sessions.session_token_hash = ? AND sessions.revoked_at IS NULL
           AND sessions.expires_at > ? AND sessions.auth_generation = users.auth_generation`,
      )
      .get(sessionTokenHash, now) as { user_id: string } | undefined;
    if (!session) throw new OnlineAccessError(401);
    const member = this.database
      .prepare(
        `SELECT stream_members.role FROM streams JOIN stream_members ON stream_members.stream_id = streams.id
         WHERE streams.id = ? AND stream_members.user_id = ? AND streams.deleted_at IS NULL`,
      )
      .get(streamId, session.user_id) as { role: string } | undefined;
    if (member?.role !== 'owner') throw new OnlineAccessError(403);
    return session.user_id;
  }

  readUserPasswordHashByNormalizedUsername(
    usernameNormalized: string,
  ): string | undefined {
    const row = this.database
      .prepare('SELECT password_hash FROM users WHERE username_normalized = ?')
      .get(usernameNormalized) as { password_hash: string } | undefined;
    return row?.password_hash;
  }

  readLoginUserByNormalizedUsername(
    usernameNormalized: string,
  ): LoginUser | undefined {
    const row = this.database
      .prepare(
        `SELECT id, username, password_hash, auth_generation, standard_stream_id
         FROM users
         WHERE username_normalized = ?`,
      )
      .get(usernameNormalized) as
      | {
          id: string;
          username: string;
          password_hash: string;
          auth_generation: number;
          standard_stream_id: string | null;
        }
      | undefined;
    if (row === undefined || row.standard_stream_id === null) {
      return undefined;
    }
    return {
      userId: row.id,
      passwordHash: row.password_hash,
      username: row.username,
      authenticationGeneration: row.auth_generation,
      defaultStreamId: row.standard_stream_id,
    };
  }

  createSession(input: CreateSessionInput): void {
    requireNonEmptyFields({
      sessionId: input.sessionId,
      userId: input.userId,
      sessionTokenHash: input.sessionTokenHash,
      expiresAt: input.expiresAt,
      lastSeenAt: input.lastSeenAt,
      createdAt: input.createdAt,
    });
    if (
      !Number.isInteger(input.authenticationGeneration) ||
      input.authenticationGeneration < 1
    ) {
      throw new RangeError(
        'authenticationGeneration must be a positive integer',
      );
    }
    this.database
      .prepare(
        `INSERT INTO sessions (
          id,
          user_id,
          session_token_hash,
          auth_generation,
          expires_at,
          last_seen_at,
          revoked_at,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .run(
        input.sessionId,
        input.userId,
        input.sessionTokenHash,
        input.authenticationGeneration,
        input.expiresAt,
        input.lastSeenAt,
        input.createdAt,
      );
  }

  revokeSessionByTokenHash(sessionTokenHash: string, revokedAt: string): void {
    requireNonEmptyFields({ sessionTokenHash, revokedAt });
    this.database
      .transaction(() => {
        this.database
          .prepare(
            `UPDATE sessions
         SET revoked_at = ?
         WHERE session_token_hash = ? AND revoked_at IS NULL`,
          )
          .run(revokedAt, sessionTokenHash);
        // #262 (ADR-33 §5): logout ends this session's push devices at once.
        this.database
          .prepare(
            `DELETE FROM push_subscriptions WHERE session_id IN
           (SELECT id FROM sessions WHERE session_token_hash = ?)`,
          )
          .run(sessionTokenHash);
      })
      .immediate();
  }

  /**
   * AUTH-04 (#411): slides the expiry of a valid session, at most once per
   * `SESSION_EXTENSION_INTERVAL_MILLISECONDS`. Only a due extension opens a
   * write transaction. It does not wait for the write lock (the synchronous
   * driver would stall every request); `SQLITE_BUSY` is thrown.
   */
  authenticateAndExtendSession(
    input: AuthenticateAndExtendSessionInput,
  ): AuthenticatedSession | undefined {
    requireNonEmptyFields({ ...input });
    const session = this.database
      .prepare(
        `SELECT sessions.id, sessions.user_id, sessions.auth_generation,
           sessions.last_seen_at, sessions.expires_at
         FROM sessions
         INNER JOIN users ON users.id = sessions.user_id
         WHERE sessions.session_token_hash = ?
           AND sessions.revoked_at IS NULL
           AND sessions.expires_at > ?
           AND sessions.auth_generation = users.auth_generation`,
      )
      .get(input.sessionTokenHash, input.now) as
      | {
          id: string;
          user_id: string;
          auth_generation: number;
          last_seen_at: string;
          expires_at: string;
        }
      | undefined;
    if (session === undefined) return undefined;
    const authenticated = {
      userId: session.user_id,
      authenticationGeneration: session.auth_generation,
    };
    const unchanged = {
      ...authenticated,
      extended: false,
      expiresAt: session.expires_at,
    };
    const dueBefore = new Date(
      Date.parse(input.now) - SESSION_EXTENSION_INTERVAL_MILLISECONDS,
    ).toISOString();
    if (session.last_seen_at > dueBefore) return unchanged;

    const previousTimeout = this.database.pragma('busy_timeout', {
      simple: true,
    }) as number;
    this.database.pragma('busy_timeout = 0');
    try {
      const update = this.database
        .transaction(() =>
          this.database
            .prepare(
              `UPDATE sessions
               SET last_seen_at = ?, expires_at = ?
               WHERE id = ?
                 AND revoked_at IS NULL
                 AND expires_at > ?
                 AND auth_generation = (
                   SELECT auth_generation FROM users WHERE id = ?
                 )`,
            )
            .run(
              input.now,
              input.expiresAt,
              session.id,
              input.now,
              session.user_id,
            ),
        )
        .immediate();
      return update.changes === 1
        ? { ...authenticated, extended: true, expiresAt: input.expiresAt }
        : undefined;
    } finally {
      this.database.pragma(`busy_timeout = ${previousTimeout}`);
    }
  }

  private insertOwnedStream(
    streamId: string,
    ownerUserId: string,
    createdAt: string,
    name = 'Standardstream',
  ): void {
    this.database
      .prepare(
        `INSERT INTO streams (
          id,
          creator_user_id,
          revision,
          order_revision,
          active_order_json,
          created_at,
          name
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(streamId, ownerUserId, 0, 0, '[]', createdAt, name);
    this.database
      .prepare('UPDATE streams SET precondition = ? WHERE id = ?')
      .run(randomUUID(), streamId);
    this.database
      .prepare(
        `INSERT INTO stream_members (stream_id, user_id, role, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(streamId, ownerUserId, 'owner', createdAt);
  }
}

export function openStorage(options: OpenStorageOptions): Storage {
  const database = new Database(options.databasePath);
  const migrations = options.migrations ?? DEFAULT_MIGRATIONS;
  try {
    validateMigrations(migrations);
    assertExpectedDatabaseShape(database, migrations);
    configureConnection(database);
    const copy = copyBeforeMigration(database, migrations);
    runMigrations(database, migrations);
    copy?.prune();
    return new Storage(database);
  } catch (error: unknown) {
    database.close();
    throw error;
  }
}

/** #413: only an existing database with pending migrations is copied. */
function copyBeforeMigration(
  database: DatabaseConnection,
  migrations: readonly Migration[],
) {
  if (!hasSchemaMeta(database)) return undefined;
  const version = readSchemaVersion(database);
  if (version < 1 || version >= (migrations.at(-1)?.version ?? 0))
    return undefined;
  return createPreMigrationCopy(database, version);
}

function assertExpectedDatabaseShape(
  database: DatabaseConnection,
  migrations: readonly Migration[],
): void {
  if (!databaseIsNotEmpty(database)) {
    return;
  }
  if (!hasSchemaMeta(database)) {
    throw new StorageSchemaError(
      'Refusing to migrate a database without Dream Stream schema metadata',
    );
  }

  const metadataRows = readSchemaMetadataRows(database);
  if (!hasExpectedMetadataRowShape(metadataRows)) {
    throwIncompatibleDatabaseShape();
  }
  const storedVersion = metadataRows[0].schema_version;
  const latestVersion = migrations.at(-1)?.version ?? 0;
  if (storedVersion > latestVersion) {
    throw new StorageSchemaError(
      'Stored schema version is newer than this implementation',
    );
  }

  if (storedVersion < 1) {
    throwIncompatibleDatabaseShape();
  }

  assertSchemaMatchesStoredVersion(database, migrations, storedVersion);
}

function throwIncompatibleDatabaseShape(): never {
  throw new StorageSchemaError(
    'Database has an incompatible or foreign Dream Stream schema',
  );
}

interface SchemaMetadataRow {
  id: unknown;
  schema_version: unknown;
  protocol_version: unknown;
  sync_epoch: unknown;
}

interface SchemaObject {
  type: string;
  name: string;
  tableName: string;
  sql: string;
}

interface TableInfoColumn {
  cid: number;
  name: string;
  type: string;
  notNull: number;
  defaultValue: string | null;
  primaryKey: number;
}

function assertSchemaMatchesStoredVersion(
  database: DatabaseConnection,
  migrations: readonly Migration[],
  storedVersion: number,
): void {
  const referenceDatabase = new Database(':memory:');
  try {
    for (const migration of migrations) {
      if (migration.version > storedVersion) {
        break;
      }
      migration.apply(referenceDatabase);
      referenceDatabase
        .prepare('UPDATE schema_meta SET schema_version = ? WHERE id = 1')
        .run(migration.version);
    }

    const expectedObjects = readUserDefinedSchemaObjects(referenceDatabase);
    const actualObjects = readUserDefinedSchemaObjects(database);
    if (!schemaObjectsMatch(actualObjects, expectedObjects)) {
      throwIncompatibleDatabaseShape();
    }

    for (const { name, type } of expectedObjects) {
      if (type !== 'table') {
        continue;
      }
      if (
        !tableInfoMatches(
          readTableInfo(database, name),
          readTableInfo(referenceDatabase, name),
        )
      ) {
        throwIncompatibleDatabaseShape();
      }
    }
  } finally {
    referenceDatabase.close();
  }
}

function readUserDefinedSchemaObjects(
  database: DatabaseConnection,
): SchemaObject[] {
  try {
    const rows = database
      .prepare(
        `SELECT type, name, tbl_name AS tableName, sql
         FROM sqlite_master
         WHERE name NOT LIKE 'sqlite!_%' ESCAPE '!'
         ORDER BY type, name`,
      )
      .all();
    return rows.flatMap((row) => {
      if (!isRecord(row)) {
        return [];
      }
      const { type, name, tableName, sql } = row;
      if (
        typeof type !== 'string' ||
        typeof name !== 'string' ||
        typeof tableName !== 'string' ||
        typeof sql !== 'string'
      ) {
        return [];
      }
      return [{ type, name, tableName, sql }];
    });
  } catch {
    return throwIncompatibleDatabaseShape();
  }
}

function schemaObjectsMatch(
  actualObjects: readonly SchemaObject[],
  expectedObjects: readonly SchemaObject[],
): boolean {
  return (
    actualObjects.length === expectedObjects.length &&
    actualObjects.every((actualObject, index) => {
      const expectedObject = expectedObjects[index];
      return (
        expectedObject !== undefined &&
        actualObject.type === expectedObject.type &&
        actualObject.name === expectedObject.name &&
        actualObject.tableName === expectedObject.tableName &&
        normalizeSchemaSql(actualObject.sql) ===
          normalizeSchemaSql(expectedObject.sql)
      );
    })
  );
}

function normalizeSchemaSql(sql: string): string {
  return JSON.stringify(tokenizeSchemaSql(sql));
}

const SQL_KEYWORDS = new Set([
  'ABORT',
  'AFTER',
  'AND',
  'AS',
  'BEFORE',
  'BEGIN',
  'BY',
  'CASE',
  'CHECK',
  'CREATE',
  'DEFAULT',
  'DEFERRABLE',
  'DEFERRED',
  'DELETE',
  'EACH',
  'END',
  'FOREIGN',
  'FROM',
  'INDEX',
  'INITIALLY',
  'IN',
  'INTEGER',
  'KEY',
  'NOT',
  'NULL',
  'ON',
  'OR',
  'PRIMARY',
  'RAISE',
  'REFERENCES',
  'RESTRICT',
  'ROW',
  'SELECT',
  'TABLE',
  'TEXT',
  'THEN',
  'TRIGGER',
  'UNIQUE',
  'UPDATE',
  'VALUES',
  'WHEN',
]);

function tokenizeSchemaSql(sql: string): string[] {
  const tokens: string[] = [];
  let index = 0;
  while (index < sql.length) {
    const character = sql[index];
    if (character === undefined) {
      break;
    }
    if (/\s/u.test(character)) {
      index += 1;
      continue;
    }
    if (sql.startsWith('--', index)) {
      index = skipLineComment(sql, index + 2);
      continue;
    }
    if (sql.startsWith('/*', index)) {
      index = skipBlockComment(sql, index + 2);
      continue;
    }
    if (character === "'" || character === '"' || character === '`') {
      const [quotedToken, nextIndex] = readQuotedToken(sql, index, character);
      tokens.push(quotedToken);
      index = nextIndex;
      continue;
    }
    if (character === '[') {
      const [quotedToken, nextIndex] = readBracketQuotedToken(sql, index);
      tokens.push(quotedToken);
      index = nextIndex;
      continue;
    }
    if (/[A-Za-z_]/u.test(character)) {
      const nextIndex = readWordEnd(sql, index);
      const word = sql.slice(index, nextIndex);
      tokens.push(
        SQL_KEYWORDS.has(word.toUpperCase()) ? word.toUpperCase() : word,
      );
      index = nextIndex;
      continue;
    }
    if (/[0-9]/u.test(character)) {
      const nextIndex = readNumberEnd(sql, index);
      tokens.push(sql.slice(index, nextIndex));
      index = nextIndex;
      continue;
    }
    const operator = sql.slice(index, index + 2);
    if (['!=', '<=', '<>', '>=', '||'].includes(operator)) {
      tokens.push(operator);
      index += 2;
      continue;
    }
    tokens.push(character);
    index += 1;
  }
  return tokens;
}

function skipLineComment(sql: string, index: number): number {
  const lineEnd = sql.indexOf('\n', index);
  return lineEnd === -1 ? sql.length : lineEnd + 1;
}

function skipBlockComment(sql: string, index: number): number {
  const commentEnd = sql.indexOf('*/', index);
  return commentEnd === -1 ? sql.length : commentEnd + 2;
}

function readQuotedToken(
  sql: string,
  startIndex: number,
  quoteCharacter: "'" | '"' | '`',
): [string, number] {
  let index = startIndex + 1;
  while (index < sql.length) {
    if (sql[index] === quoteCharacter) {
      if (sql[index + 1] === quoteCharacter) {
        index += 2;
        continue;
      }
      return [sql.slice(startIndex, index + 1), index + 1];
    }
    index += 1;
  }
  return [sql.slice(startIndex), sql.length];
}

function readBracketQuotedToken(
  sql: string,
  startIndex: number,
): [string, number] {
  const quoteEnd = sql.indexOf(']', startIndex + 1);
  const nextIndex = quoteEnd === -1 ? sql.length : quoteEnd + 1;
  return [sql.slice(startIndex, nextIndex), nextIndex];
}

function readWordEnd(sql: string, startIndex: number): number {
  let index = startIndex + 1;
  while (index < sql.length && /[A-Za-z0-9_$]/u.test(sql[index] ?? '')) {
    index += 1;
  }
  return index;
}

function readNumberEnd(sql: string, startIndex: number): number {
  let index = startIndex + 1;
  while (index < sql.length && /[0-9._]/u.test(sql[index] ?? '')) {
    index += 1;
  }
  return index;
}

function readTableInfo(
  database: DatabaseConnection,
  tableName: string,
): TableInfoColumn[] {
  try {
    const rows = database.prepare(`PRAGMA table_info(${tableName})`).all();
    return rows.flatMap((row) => {
      if (!isRecord(row)) {
        return [];
      }
      const { cid, name, type, notnull, dflt_value, pk } = row;
      if (
        typeof cid !== 'number' ||
        typeof name !== 'string' ||
        typeof type !== 'string' ||
        typeof notnull !== 'number' ||
        (typeof dflt_value !== 'string' && dflt_value !== null) ||
        typeof pk !== 'number'
      ) {
        return [];
      }
      return [
        {
          cid,
          name,
          type,
          notNull: notnull,
          defaultValue: dflt_value,
          primaryKey: pk,
        },
      ];
    });
  } catch {
    return throwIncompatibleDatabaseShape();
  }
}

function tableInfoMatches(
  actualColumns: readonly TableInfoColumn[],
  expectedColumns: readonly TableInfoColumn[],
): boolean {
  return JSON.stringify(actualColumns) === JSON.stringify(expectedColumns);
}

function readSchemaMetadataRows(
  database: DatabaseConnection,
): SchemaMetadataRow[] {
  try {
    return database
      .prepare(
        'SELECT id, schema_version, protocol_version, sync_epoch FROM schema_meta',
      )
      .all() as SchemaMetadataRow[];
  } catch {
    return throwIncompatibleDatabaseShape();
  }
}

function hasExpectedMetadataRowShape(
  rows: readonly SchemaMetadataRow[],
): rows is readonly [SchemaMetadataRow & { schema_version: number }] {
  if (rows.length !== 1) {
    return false;
  }
  const [row] = rows;
  if (!isRecord(row)) {
    return false;
  }
  return (
    row['id'] === 1 &&
    typeof row['schema_version'] === 'number' &&
    Number.isInteger(row['schema_version']) &&
    row['schema_version'] >= 0 &&
    typeof row['protocol_version'] === 'string' &&
    row['protocol_version'].length > 0 &&
    typeof row['sync_epoch'] === 'string' &&
    row['sync_epoch'].length > 0
  );
}

function hasSchemaMeta(database: DatabaseConnection): boolean {
  return (
    database
      .prepare(
        "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'schema_meta'",
      )
      .get() !== undefined
  );
}

function configureConnection(database: DatabaseConnection): void {
  database.pragma('foreign_keys = ON');
  const journalMode = readJournalMode(database.pragma('journal_mode = WAL'));
  if (journalMode !== 'wal') {
    throw new StorageSchemaError(
      `WAL was not enabled; received ${journalMode}`,
    );
  }
  if (!readForeignKeysEnabled(database)) {
    throw new StorageSchemaError('Foreign keys were not enabled');
  }
}

function runMigrations(
  database: DatabaseConnection,
  migrations: readonly Migration[],
): void {
  validateMigrations(migrations);
  const schemaMetaPresent = hasSchemaMeta(database);

  if (!schemaMetaPresent && databaseIsNotEmpty(database)) {
    throw new StorageSchemaError(
      'Refusing to migrate a database without Dream Stream schema metadata',
    );
  }

  let currentVersion = schemaMetaPresent ? readSchemaVersion(database) : 0;
  const latestVersion = migrations.at(-1)?.version ?? 0;
  if (currentVersion > latestVersion) {
    throw new StorageSchemaError(
      'Stored schema version is newer than this implementation',
    );
  }
  const pendingMigrations = migrations.filter(
    (migration) => migration.version > currentVersion,
  );
  if (pendingMigrations.length === 0) {
    return;
  }

  database.transaction(() => {
    for (const migration of pendingMigrations) {
      migration.apply(database);
      currentVersion = migration.version;
      database
        .prepare('UPDATE schema_meta SET schema_version = ? WHERE id = 1')
        .run(currentVersion);
    }
  })();
}

function validateMigrations(migrations: readonly Migration[]): void {
  let priorVersion = 0;
  for (const migration of migrations) {
    if (
      !Number.isInteger(migration.version) ||
      migration.version !== priorVersion + 1
    ) {
      throw new StorageSchemaError(
        'Migrations must be contiguous and start at version 1',
      );
    }
    priorVersion = migration.version;
  }
}

function databaseIsNotEmpty(database: DatabaseConnection): boolean {
  return (
    database
      .prepare(
        "SELECT 1 AS present FROM sqlite_master WHERE name NOT LIKE 'sqlite!_%' ESCAPE '!' LIMIT 1",
      )
      .get() !== undefined
  );
}

function readSchemaVersion(database: DatabaseConnection): number {
  const row = database
    .prepare('SELECT schema_version FROM schema_meta WHERE id = 1')
    .get() as { schema_version: number } | undefined;
  if (row === undefined) {
    throw new StorageSchemaError('Schema metadata is missing');
  }
  return row.schema_version;
}

function readJournalMode(pragmaResult: unknown = undefined): string {
  if (pragmaResult !== undefined) {
    return readPragmaString(pragmaResult, 'journal_mode');
  }
  throw new StorageSchemaError('Journal mode result is missing');
}

function readForeignKeysEnabled(database: DatabaseConnection): boolean {
  return (
    readPragmaNumber(database.pragma('foreign_keys'), 'foreign_keys') === 1
  );
}

function readPragmaString(result: unknown, key: string): string {
  if (!Array.isArray(result) || result.length !== 1) {
    throw new StorageSchemaError(`Unexpected PRAGMA ${key} result`);
  }
  const row = (result as readonly unknown[])[0];
  if (!isRecord(row) || !(key in row)) {
    throw new StorageSchemaError(`Unexpected PRAGMA ${key} row`);
  }
  const value = row[key];
  if (typeof value !== 'string') {
    throw new StorageSchemaError(`Unexpected PRAGMA ${key} value`);
  }
  return value;
}

function readPragmaNumber(result: unknown, key: string): number {
  if (!Array.isArray(result) || result.length !== 1) {
    throw new StorageSchemaError(`Unexpected PRAGMA ${key} result`);
  }
  const row = (result as readonly unknown[])[0];
  if (!isRecord(row) || !(key in row)) {
    throw new StorageSchemaError(`Unexpected PRAGMA ${key} row`);
  }
  const value = row[key];
  if (typeof value !== 'number') {
    throw new StorageSchemaError(`Unexpected PRAGMA ${key} value`);
  }
  return value;
}

function isUsernameNormalizedUniqueConstraint(error: unknown): boolean {
  return (
    isRecord(error) &&
    error['code'] === 'SQLITE_CONSTRAINT_UNIQUE' &&
    typeof error['message'] === 'string' &&
    error['message'].includes('users.username_normalized')
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireNonEmptyFields(values: Record<string, string>): void {
  for (const [field, value] of Object.entries(values)) {
    if (value.length === 0) {
      throw new StorageSchemaError(`${field} must not be empty`);
    }
  }
}
