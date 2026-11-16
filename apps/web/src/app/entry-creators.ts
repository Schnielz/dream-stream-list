import type { EntryCreator } from '@dream-stream/contracts';

/**
 * #232: entries another account added, as entry ID → that account's
 * username. Own entries (also those of the own agent tokens, queued or
 * optimistic creates) are never in it: missing means "own". Only names,
 * never account IDs; the map is what the view, the cache and the offline
 * view keep.
 */
export type ForeignCreators = ReadonlyMap<string, string>;

export const NO_FOREIGN_CREATORS: ForeignCreators = new Map();

/** The foreign creators of a validated `creators` answer (`self` dropped). */
export function foreignCreatorsOf(
  creators: Readonly<Record<string, EntryCreator>>,
): ForeignCreators {
  const foreign = new Map<string, string>();
  for (const [entryId, creator] of Object.entries(creators))
    if (!creator.self) foreign.set(entryId, creator.name);
  return foreign;
}

/** Plain object for IndexedDB; only entries still on the page. */
export function serializeForeignCreators(
  foreign: ForeignCreators,
  entryIds: readonly string[],
): Record<string, string> {
  const stored: Record<string, string> = {};
  for (const entryId of entryIds) {
    const name = foreign.get(entryId);
    if (name !== undefined) stored[entryId] = name;
  }
  return stored;
}

/**
 * Creators of a cached copy. Older copies have none (everything shows as
 * before); anything malformed is ignored rather than trusted.
 */
export function readCachedForeignCreators(
  value: unknown,
  entryIds: readonly string[],
): ForeignCreators {
  if (!value || typeof value !== 'object') return NO_FOREIGN_CREATORS;
  const foreign = new Map<string, string>();
  for (const entryId of entryIds) {
    if (!Object.hasOwn(value, entryId)) continue;
    const name: unknown = (value as Record<string, unknown>)[entryId];
    if (typeof name === 'string' && name.length > 0 && name.length <= 32)
      foreign.set(entryId, name);
  }
  return foreign;
}
