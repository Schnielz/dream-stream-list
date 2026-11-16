import {
  isAttributedStreamEntriesResponse,
  isScopedStreamEntriesResponse,
  isStreamEntriesResponse,
  scopedAffectedEntryIds,
  type OnlineCommand,
  type OnlineMutationRequest,
  type ScopedOnlineMutationRequest,
  type StreamEntriesResponse,
} from '@dream-stream/contracts';
import {
  NO_FOREIGN_CREATORS,
  foreignCreatorsOf,
  ownCreatorNameOf,
  type ForeignCreators,
} from './entry-creators';

/**
 * ADR-30 §4 Phase 2: the app reads `scoped-entries` and writes over
 * `scoped-mutations`; against an older server (404) it uses the classic
 * routes. Both tokens of one write always come from the same fresh read.
 */
export type MutationRequest =
  OnlineMutationRequest | ScopedOnlineMutationRequest;

/** Tokens of a scoped read; never stored, never taken from the cache. */
export interface ScopedTokens {
  readonly epoch: string;
  readonly orderPrecondition: string;
  readonly entryPreconditions: Readonly<Record<string, string>>;
}

/** A validated entries answer: the classic page plus scoped tokens, if any. */
export interface FreshPage {
  readonly page: StreamEntriesResponse;
  readonly scoped: ScopedTokens | null;
  /**
   * #232: entries of other accounts with their names; empty when the
   * server sent no creators (older server: nothing is marked).
   */
  readonly foreign: ForeignCreators;
  /**
   * #237: whether the answer carried creators at all; without them nobody
   * is named, not even the own account (AC 7).
   */
  readonly attributed: boolean;
  /** #237: the own username from a `self` creator, if the page has one. */
  readonly ownName: string | null;
}

/**
 * Accepts a classic, scoped or attributed (#232) answer, strictly by its
 * own schema.
 */
export function readFreshPage(value: unknown): FreshPage | null {
  if (isAttributedStreamEntriesResponse(value)) {
    const { epoch, orderPrecondition, entryPreconditions, creators, ...page } =
      value;
    return {
      page,
      scoped: { epoch, orderPrecondition, entryPreconditions },
      foreign: foreignCreatorsOf(creators),
      attributed: true,
      ownName: ownCreatorNameOf(creators),
    };
  }
  if (isScopedStreamEntriesResponse(value)) {
    const { epoch, orderPrecondition, entryPreconditions, ...page } = value;
    return {
      page,
      scoped: { epoch, orderPrecondition, entryPreconditions },
      foreign: NO_FOREIGN_CREATORS,
      attributed: false,
      ownName: null,
    };
  }
  return isStreamEntriesResponse(value)
    ? {
        page: value,
        scoped: null,
        foreign: NO_FOREIGN_CREATORS,
        attributed: false,
        ownName: null,
      }
    : null;
}

/**
 * Keeps a scoped request below the server's 16 KB body limit; a larger
 * `deleteMany` goes over the classic route with the stream token of the
 * same read (stricter, never looser).
 */
export const SCOPED_BODY_BUDGET = 15 * 1_024;

/**
 * The request for `command` with the tokens of one fresh read. `classic`
 * forces the classic route (an undo of a classic delete must use it).
 */
export function buildMutation(
  operationId: string,
  command: OnlineCommand,
  precondition: string,
  scoped: ScopedTokens | null,
  classic = false,
): MutationRequest {
  const fallback: OnlineMutationRequest = {
    operationId,
    precondition,
    command,
  };
  if (!scoped || classic) return fallback;
  let request: ScopedOnlineMutationRequest;
  if (command.kind === 'create' || command.kind === 'undo')
    request = {
      operationId,
      precondition: { scope: 'epoch', epoch: scoped.epoch },
      command,
    };
  else if (command.kind === 'reorder')
    request = {
      operationId,
      precondition: { scope: 'order', order: scoped.orderPrecondition },
      command,
    };
  else {
    const ids = scopedAffectedEntryIds(command) ?? [];
    const entries: Record<string, string> = {};
    for (const id of ids) {
      const token = scoped.entryPreconditions[id];
      // Unknown to this read: the stream-wide token decides (classic).
      if (token === undefined || !Object.hasOwn(scoped.entryPreconditions, id))
        return fallback;
      entries[id] = token;
    }
    request = {
      operationId,
      precondition: { scope: 'entries', entries },
      command,
    };
  }
  return JSON.stringify(request).length > SCOPED_BODY_BUDGET
    ? fallback
    : request;
}

export function isScopedRequest(
  request: MutationRequest,
): request is ScopedOnlineMutationRequest {
  return typeof request.precondition !== 'string';
}
