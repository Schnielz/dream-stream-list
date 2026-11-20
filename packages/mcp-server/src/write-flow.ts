import { randomUUID } from 'node:crypto';
import { Value } from '@sinclair/typebox/value';
import {
  itemExtrasOf,
  onlineMutationRequestSchema,
  type Due,
  type OnlineCommand,
  type OnlineResult,
  type Price,
  type Remind,
} from '@dream-stream/contracts';
import type { AgentApi, ApiOutcome } from './api-client.js';

/** One live entry as the MCP server sees it; text/checked only with `read`. */
export interface ViewEntry {
  readonly entryId: string;
  readonly type: 'item' | 'heading';
  readonly text?: string;
  readonly checked?: boolean;
  readonly price?: Price;
  readonly due?: Due;
  /** #262: the shared reminder (content), carried like price and due. */
  readonly remind?: Remind;
}

/** Fresh read of a stream: current precondition and entries in order. */
export interface StreamView {
  readonly precondition: string;
  readonly entries: readonly ViewEntry[];
  /** True when the view carries texts (`…/entries`), false for `…/state`. */
  readonly withContent: boolean;
}

/**
 * Fresh read before every write (ADR-28 §8): `…/entries` with `read`,
 * otherwise the text-less `…/state`.
 */
export async function readStreamView(
  api: AgentApi,
  streamId: string,
  canRead: boolean,
): Promise<ApiOutcome<StreamView>> {
  if (canRead) {
    const outcome = await api.entries(streamId);
    if (outcome.kind !== 'ok') return outcome;
    const byId = new Map(outcome.value.entries.map((e) => [e.entryId, e]));
    const entries: ViewEntry[] = [];
    for (const entryId of outcome.value.order) {
      const entry = byId.get(entryId);
      if (!entry) continue;
      entries.push(
        entry.type === 'item'
          ? {
              entryId,
              type: 'item',
              text: entry.content.text,
              checked: entry.content.checked,
              // Price, due and shared reminder travel with the text
              // (#202, #125, #262).
              ...itemExtrasOf(entry.content),
            }
          : { entryId, type: 'heading', text: entry.content.text },
      );
    }
    return {
      kind: 'ok',
      value: {
        precondition: outcome.value.precondition,
        entries,
        withContent: true,
      },
    };
  }
  const outcome = await api.state(streamId);
  if (outcome.kind !== 'ok') return outcome;
  return {
    kind: 'ok',
    value: {
      precondition: outcome.value.precondition,
      entries: outcome.value.entries,
      withContent: false,
    },
  };
}

export type MutationReport =
  | {
      readonly kind: 'applied';
      readonly operationId: string;
      readonly result: OnlineResult;
      /** The outcome was only known through `resolve`. */
      readonly resolved: boolean;
    }
  | {
      /** Not executed, proven by `resolve` (sealed as cancelled). */
      readonly kind: 'cancelled';
      readonly operationId: string;
    }
  | {
      /** 409: nothing sent again; the fresh state goes back to the agent. */
      readonly kind: 'conflict';
      readonly operationId: string;
      readonly fresh: ApiOutcome<StreamView>;
    }
  | {
      readonly kind: 'rejected';
      readonly operationId: string;
      readonly status: number;
      readonly code: string | null;
      readonly message: string | null;
      readonly retryAfterSeconds: number | null;
    }
  | {
      /** Neither the mutation nor its single `resolve` gave an answer. */
      readonly kind: 'unclear';
      readonly operationId: string;
    }
  | { readonly kind: 'invalid'; readonly operationId: string };

export interface MutationDependencies {
  readonly api: AgentApi;
  readonly canRead: boolean;
  readonly newOperationId?: () => string;
  readonly log: (message: string) => void;
}

/**
 * Sends one command with the precondition of the fresh read and a new UUID
 * as operation ID. Never sends the command twice: 409 returns the fresh
 * state; an unclear outcome gets exactly one `resolve` with the same
 * operation ID and stream (ADR-18, ADR-28 §8).
 */
export async function sendMutation(
  deps: MutationDependencies,
  streamId: string,
  view: StreamView,
  command: OnlineCommand,
): Promise<MutationReport> {
  const operationId = (deps.newOperationId ?? randomUUID)();
  const request = { operationId, precondition: view.precondition, command };
  if (!Value.Check(onlineMutationRequestSchema, request))
    return { kind: 'invalid', operationId };
  const outcome = await deps.api.mutate(streamId, request);
  if (outcome.kind === 'ok')
    return outcome.value.outcome === 'applied'
      ? { kind: 'applied', operationId, result: outcome.value, resolved: false }
      : { kind: 'cancelled', operationId };
  if (outcome.kind === 'rejected') {
    if (outcome.status === 409)
      return {
        kind: 'conflict',
        operationId,
        fresh: await readStreamView(deps.api, streamId, deps.canRead),
      };
    return { ...outcome, operationId };
  }
  deps.log(
    `Schreibausgang unklar (${outcome.reason}${outcome.status === null ? '' : ` ${outcome.status}`}); einmaliges resolve für Operation ${operationId}.`,
  );
  const resolved = await deps.api.resolve(streamId, operationId);
  if (resolved.kind === 'ok') {
    deps.log(
      `resolve für Operation ${operationId}: ${resolved.value.outcome}.`,
    );
    return resolved.value.outcome === 'applied'
      ? { kind: 'applied', operationId, result: resolved.value, resolved: true }
      : { kind: 'cancelled', operationId };
  }
  deps.log(`resolve für Operation ${operationId} gescheitert: Ausgang unklar.`);
  return { kind: 'unclear', operationId };
}
