import {
  compareStreamsByActivity,
  type StreamSummary,
} from '@dream-stream/contracts';
import { streamLabel } from './cross-search';
import type { Stream } from './read-api';

/**
 * #283 part 1: the fallback label index must follow creation order, never
 * the activity-sorted display position (`streamLabel`'s callers used the
 * array index before the overview itself was sorted by activity).
 */
export function creationOrderLabels(
  streams: readonly Stream[],
): ReadonlyMap<string, string> {
  return new Map(
    streams.map((stream, index) => [
      stream.streamId,
      streamLabel(stream.name, index),
    ]),
  );
}

/**
 * #283 part 1: overview order (activity desc, then createdAt desc, then
 * streamId). Tolerates a `Stream` cached before this field existed by
 * falling back `lastActivityAt` to `createdAt`, same as an empty stream.
 */
export function sortedByActivity<
  T extends Pick<StreamSummary, 'streamId' | 'createdAt'> & {
    lastActivityAt?: string;
  },
>(streams: readonly T[]): T[] {
  return [...streams].sort((a, b) =>
    compareStreamsByActivity(
      { ...a, lastActivityAt: a.lastActivityAt ?? a.createdAt },
      { ...b, lastActivityAt: b.lastActivityAt ?? b.createdAt },
    ),
  );
}

/**
 * #283 part 1: orders anything addressed by `streamId` (e.g. item-transfer
 * targets, which carry no timestamps of their own) the same way as the
 * overview, using the account's own stream list as the activity source. A
 * target missing there (should not happen: both come from the same
 * membership) sorts last, stably.
 */
export function sortedByStreamActivity<T extends { streamId: string }>(
  items: readonly T[],
  activityOf: ReadonlyMap<
    string,
    Pick<StreamSummary, 'createdAt' | 'lastActivityAt'>
  >,
): T[] {
  const of = (item: T) =>
    activityOf.get(item.streamId) ?? { createdAt: '', lastActivityAt: '' };
  return [...items].sort((a, b) =>
    compareStreamsByActivity(
      { streamId: a.streamId, ...of(a) },
      { streamId: b.streamId, ...of(b) },
    ),
  );
}
