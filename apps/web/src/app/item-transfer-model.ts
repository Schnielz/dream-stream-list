import {
  ITEM_TRANSFER_LIMITS,
  type Entry,
  type ItemTransferPrepareRequest,
  type ItemTransferTarget,
} from '@dream-stream/contracts';

/**
 * #273 (ADR-34 §6): the pure parts of „Verschieben“ – which entries, which
 * targets, why the action is blocked and what the confirmation must say.
 * No DOM, no HTTP; tested directly.
 */

/** The selected items in source order, only those currently shown. */
export function transferSelection(
  shown: readonly Entry[],
  selection: ReadonlySet<string>,
): { readonly entryIds: string[]; readonly hasHeading: boolean } {
  const picked = shown.filter((entry) => selection.has(entry.entryId));
  return {
    entryIds: picked
      .filter((entry) => entry.type === 'item')
      .map((entry) => entry.entryId),
    hasHeading: picked.some((entry) => entry.type === 'heading'),
  };
}

export interface TransferGateInput {
  readonly selectedCount: number;
  readonly hasHeading: boolean;
  readonly online: boolean;
  /** Draft, action draft, pending/unclear write, review or not ready. */
  readonly editorBusy: boolean;
  /** Waiting or sent-but-unread queue items in any stream. */
  readonly queued: boolean;
  readonly undoActive: boolean;
  readonly dragging: boolean;
  /** Another transfer is still open or unclear. */
  readonly transferOpen: boolean;
}

/** `null`: „Verschieben“ may open; else the visible reason (German). */
export function transferBlockReason(input: TransferGateInput): string | null {
  if (input.selectedCount === 0) return null;
  if (input.hasHeading) return 'Nur Listeneinträge auswählen';
  if (!input.online) return 'Offline: Verschieben braucht eine Verbindung';
  if (input.transferOpen) return 'Erst das laufende Verschieben abschließen';
  if (input.dragging) return 'Erst das Ziehen beenden';
  if (input.editorBusy) return 'Erst die offene Änderung abschließen';
  if (input.queued) return 'Erst die Warteschlange senden lassen';
  if (input.undoActive) return 'Erst die Rückgängig-Frist abwarten';
  return null;
}

/** Case-insensitive (German rules) name filter; never drops a selection. */
export function filterTargets(
  targets: readonly ItemTransferTarget[],
  query: string,
): ItemTransferTarget[] {
  const needle = query.trim().toLocaleLowerCase('de');
  if (!needle) return [...targets];
  return targets.filter((target) =>
    target.name.toLocaleLowerCase('de').includes(needle),
  );
}

/**
 * Display label: the name, plus a short ID suffix when another writable
 * stream has the same name (identity is always the stream ID).
 */
export function targetLabel(
  target: ItemTransferTarget,
  all: readonly ItemTransferTarget[],
): string {
  const twins = all.filter(
    (other) =>
      other.name.toLocaleLowerCase('de') ===
      target.name.toLocaleLowerCase('de'),
  );
  if (twins.length < 2) return target.name;
  return `${target.name} · ${target.streamId.slice(-4)}`;
}

/** The envelope as sent; built from frozen selection, tokens and targets. */
export function transferEnvelope(input: {
  readonly operationId: string;
  readonly sourceStreamId: string;
  readonly entryIds: readonly string[];
  readonly orderPrecondition: string;
  readonly entryPreconditions: Readonly<Record<string, string>>;
  readonly targets: readonly ItemTransferTarget[];
}): ItemTransferPrepareRequest | null {
  const entryPreconditions: Record<string, string> = {};
  for (const id of input.entryIds) {
    const token = input.entryPreconditions[id];
    if (!token) return null;
    entryPreconditions[id] = token;
  }
  return {
    operationId: input.operationId,
    entryIds: [...input.entryIds],
    sourceOrderPrecondition: input.orderPrecondition,
    entryPreconditions,
    includeSource: input.targets.some(
      (target) => target.streamId === input.sourceStreamId,
    ),
    targets: input.targets
      .filter((target) => target.streamId !== input.sourceStreamId)
      .map((target) => ({
        streamId: target.streamId,
        precondition: target.precondition,
      })),
  };
}

/** The request must fit the server's body limit (else it answers 413). */
export function envelopeTooLarge(request: ItemTransferPrepareRequest): boolean {
  return (
    new TextEncoder().encode(JSON.stringify(request)).length >
    ITEM_TRANSFER_LIMITS.requestBytes
  );
}

export interface TransferSummaryInput {
  readonly sourceName: string;
  readonly entryCount: number;
  readonly targets: readonly {
    readonly name: string;
    readonly source: boolean;
  }[];
  /** Any selected item has a due date (shared or own reminder possible). */
  readonly withDue: boolean;
  readonly withImages: boolean;
}

/** What the confirmation states before anything is sent. */
export function transferSummary(input: TransferSummaryInput): string[] {
  const items =
    input.entryCount === 1 ? '1 Eintrag' : `${input.entryCount} Einträge`;
  const others = input.targets.filter((target) => !target.source);
  const lines: string[] = [];
  const includesSource = input.targets.some((target) => target.source);
  const one = input.entryCount === 1;
  lines.push(
    includesSource
      ? `${items} ${one ? 'wandert' : 'wandern'} in „${input.sourceName}“ ans Ende.`
      : `${items} ${one ? 'verschwindet' : 'verschwinden'} aus „${input.sourceName}“, sobald alles übertragen ist.`,
  );
  if (others.length)
    lines.push(
      `Jeder weitere Stream bekommt eigene Kopien am Ende: ${others
        .map((target) => `„${target.name}“`)
        .join(', ')}.`,
    );
  if (input.withImages && others.length)
    lines.push('Bildkopien zählen zu deinem Bildkontingent.');
  if (input.withDue && input.targets.length > 1)
    lines.push(
      'Erinnerungen gelten je Stream: Wer in mehreren Ziel-Streams ist, kann mehrere Benachrichtigungen bekommen.',
    );
  return lines;
}
