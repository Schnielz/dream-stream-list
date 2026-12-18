import {
  ITEM_TRANSFER_LIMITS,
  type Entry,
  type ItemTransferPrepareRequest,
  type ItemTransferTarget,
  type Language,
} from '@dream-stream/contracts';

/**
 * #273 (ADR-34 §6): the pure parts of „Verschieben“ – which entries, which
 * targets, why the action is blocked and what the confirmation must say.
 * No DOM, no HTTP; tested directly. `language` (ADR-39 §4) defaults to
 * `de` so callers outside this leaf's files (e.g. `stream-editor.ts`,
 * another area) keep working unchanged until they pass it explicitly.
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

const TRANSFER_BLOCK_REASON: Record<
  | 'hasHeading'
  | 'offline'
  | 'transferOpen'
  | 'dragging'
  | 'editorBusy'
  | 'queued'
  | 'undoActive',
  Record<Language, string>
> = {
  hasHeading: {
    de: 'Nur Listeneinträge auswählen',
    en: 'Select list items only',
  },
  offline: {
    de: 'Offline: Verschieben braucht eine Verbindung',
    en: 'Offline: moving needs a connection',
  },
  transferOpen: {
    de: 'Erst das laufende Verschieben abschließen',
    en: 'Finish the move in progress first',
  },
  dragging: {
    de: 'Erst das Ziehen beenden',
    en: 'Finish dragging first',
  },
  editorBusy: {
    de: 'Erst die offene Änderung abschließen',
    en: 'Finish the open edit first',
  },
  queued: {
    de: 'Erst die Warteschlange senden lassen',
    en: 'Let the queue send first',
  },
  undoActive: {
    de: 'Erst die Rückgängig-Frist abwarten',
    en: 'Wait for the undo window first',
  },
};

/** `null`: „Verschieben“ may open; else the visible reason. */
export function transferBlockReason(
  input: TransferGateInput,
  language: Language = 'de',
): string | null {
  if (input.selectedCount === 0) return null;
  if (input.hasHeading) return TRANSFER_BLOCK_REASON.hasHeading[language];
  if (!input.online) return TRANSFER_BLOCK_REASON.offline[language];
  if (input.transferOpen) return TRANSFER_BLOCK_REASON.transferOpen[language];
  if (input.dragging) return TRANSFER_BLOCK_REASON.dragging[language];
  if (input.editorBusy) return TRANSFER_BLOCK_REASON.editorBusy[language];
  if (input.queued) return TRANSFER_BLOCK_REASON.queued[language];
  if (input.undoActive) return TRANSFER_BLOCK_REASON.undoActive[language];
  return null;
}

/** Case-insensitive name filter (follows the display language); never drops a selection. */
export function filterTargets(
  targets: readonly ItemTransferTarget[],
  query: string,
  language: Language = 'de',
): ItemTransferTarget[] {
  const needle = query.trim().toLocaleLowerCase(language);
  if (!needle) return [...targets];
  return targets.filter((target) =>
    target.name.toLocaleLowerCase(language).includes(needle),
  );
}

/**
 * Display label: the name, plus a short ID suffix when another writable
 * stream has the same name (identity is always the stream ID).
 */
export function targetLabel(
  target: ItemTransferTarget,
  all: readonly ItemTransferTarget[],
  language: Language = 'de',
): string {
  const twins = all.filter(
    (other) =>
      other.name.toLocaleLowerCase(language) ===
      target.name.toLocaleLowerCase(language),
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

const ENTRY_WORD: Record<
  Language,
  { one: string; other: (n: number) => string }
> = {
  de: { one: '1 Eintrag', other: (n) => `${n} Einträge` },
  en: { one: '1 entry', other: (n) => `${n} entries` },
};
const MOVE_VERB: Record<Language, { one: string; other: string }> = {
  de: { one: 'wandert', other: 'wandern' },
  en: { one: 'will move', other: 'will move' },
};
const DISAPPEAR_VERB: Record<Language, { one: string; other: string }> = {
  de: { one: 'verschwindet', other: 'verschwinden' },
  en: { one: 'will disappear', other: 'will disappear' },
};

/** What the confirmation states before anything is sent. */
export function transferSummary(
  input: TransferSummaryInput,
  language: Language = 'de',
): string[] {
  const entryWord = ENTRY_WORD[language];
  const items =
    input.entryCount === 1 ? entryWord.one : entryWord.other(input.entryCount);
  const others = input.targets.filter((target) => !target.source);
  const lines: string[] = [];
  const includesSource = input.targets.some((target) => target.source);
  const one = input.entryCount === 1;
  if (language === 'de') {
    const moveVerb = one ? MOVE_VERB.de.one : MOVE_VERB.de.other;
    const disappearVerb = one ? DISAPPEAR_VERB.de.one : DISAPPEAR_VERB.de.other;
    lines.push(
      includesSource
        ? `${items} ${moveVerb} in „${input.sourceName}“ ans Ende.`
        : `${items} ${disappearVerb} aus „${input.sourceName}“, sobald alles übertragen ist.`,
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
  const moveVerb = one ? MOVE_VERB.en.one : MOVE_VERB.en.other;
  const disappearVerb = one ? DISAPPEAR_VERB.en.one : DISAPPEAR_VERB.en.other;
  lines.push(
    includesSource
      ? `${items} ${moveVerb} to the end of "${input.sourceName}".`
      : `${items} ${disappearVerb} from "${input.sourceName}" once everything is transferred.`,
  );
  if (others.length)
    lines.push(
      `Every other stream gets its own copies at the end: ${others
        .map((target) => `"${target.name}"`)
        .join(', ')}.`,
    );
  if (input.withImages && others.length)
    lines.push('Image copies count toward your image quota.');
  if (input.withDue && input.targets.length > 1)
    lines.push(
      'Reminders apply per stream: being in several target streams can mean several notifications.',
    );
  return lines;
}
