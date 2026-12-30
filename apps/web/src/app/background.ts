/**
 * Background of a stream (#420, ADR-45 §3): a personal choice per stream,
 * stored on this device only. The motifs are plain files in
 * public/backgrounds, painted through a CSS mask (styles.css, `.motif-*`).
 */
import type { MessageKey } from './i18n/catalog.js';
import type { StorageLike } from './safe-storage.js';

export const BACKGROUNDS = [
  { id: 'ruhig', nameKey: 'streams.background.ruhig' },
  { id: 'verlauf', nameKey: 'streams.background.verlauf' },
  { id: 'punkte', nameKey: 'streams.background.punkte' },
  { id: 'wellen', nameKey: 'streams.background.wellen' },
  { id: 'linien', nameKey: 'streams.background.linien' },
  { id: 'blaetter', nameKey: 'streams.background.blaetter' },
  { id: 'sterne', nameKey: 'streams.background.sterne' },
] as const satisfies readonly { id: string; nameKey: MessageKey }[];

export type BackgroundId = (typeof BACKGROUNDS)[number]['id'];
export const DEFAULT_BACKGROUND: BackgroundId = 'ruhig';
export const BACKGROUND_STORAGE_KEY = 'dsl.background.v1';
/** Streams with an own choice; beyond that the oldest one is dropped. */
export const BACKGROUND_LIMIT = 200;

/** Stream id to motif, oldest choice first; the default is never kept. */
export type BackgroundChoices = ReadonlyMap<string, BackgroundId>;

const isChoice = (value: unknown): value is BackgroundId =>
  value !== DEFAULT_BACKGROUND &&
  BACKGROUNDS.some((background) => background.id === value);

const capped = (entries: [string, BackgroundId][]): BackgroundChoices =>
  new Map(entries.slice(-BACKGROUND_LIMIT));

/** Unknown ids and malformed values count as „no choice“. */
export function parseBackgrounds(
  value: string | null | undefined,
): BackgroundChoices {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value ?? 'null');
  } catch {
    return new Map();
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    return new Map();
  return capped(
    Object.entries(parsed).filter((entry): entry is [string, BackgroundId] =>
      isChoice(entry[1]),
    ),
  );
}

export function withBackground(
  choices: BackgroundChoices,
  streamId: string,
  id: BackgroundId,
): BackgroundChoices {
  const others = [...choices].filter(([stream]) => stream !== streamId);
  return capped(isChoice(id) ? [...others, [streamId, id]] : others);
}

export function readStoredBackgrounds(
  storage: StorageLike | null,
): BackgroundChoices {
  try {
    return parseBackgrounds(storage?.getItem(BACKGROUND_STORAGE_KEY));
  } catch {
    return new Map();
  }
}

/** False (never a throw) when storage refuses. */
export function storeBackgrounds(
  storage: StorageLike | null,
  choices: BackgroundChoices,
): boolean {
  if (!storage) return false;
  try {
    return (
      storage.setItem(
        BACKGROUND_STORAGE_KEY,
        JSON.stringify(Object.fromEntries(choices)),
      ) !== false
    );
  } catch {
    return false;
  }
}
