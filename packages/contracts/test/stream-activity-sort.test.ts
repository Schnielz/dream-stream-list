import { describe, expect, it } from 'vitest';
import { compareStreamsByActivity } from '@dream-stream/contracts';

/**
 * #283 part 1: pure sort order for the stream overview — activity desc,
 * then stream createdAt desc, then streamId asc as the final stable
 * tie-break (see `streamSummarySchema`'s `lastActivityAt` doc comment).
 */
const of = (
  streamId: string,
  createdAt: string,
  lastActivityAt: string = createdAt,
) => ({ streamId, createdAt, lastActivityAt });

describe('compareStreamsByActivity', () => {
  it('sorts by lastActivityAt descending', () => {
    const a = of('a', '2030-01-01T00:00:00Z', '2030-01-01T00:00:00.000Z');
    const b = of('b', '2030-01-01T00:00:00Z', '2030-06-01T00:00:00.000Z');
    expect([a, b].sort(compareStreamsByActivity)).toEqual([b, a]);
  });

  it('breaks an activity tie by stream createdAt descending', () => {
    const older = of('a', '2029-01-01T00:00:00Z', '2030-01-01T00:00:00.000Z');
    const newer = of('b', '2029-06-01T00:00:00Z', '2030-01-01T00:00:00.000Z');
    expect([older, newer].sort(compareStreamsByActivity)).toEqual([
      newer,
      older,
    ]);
  });

  it('breaks a full tie by streamId ascending, for determinism', () => {
    const z = of('z', '2030-01-01T00:00:00Z');
    const a = of('a', '2030-01-01T00:00:00Z');
    expect([z, a].sort(compareStreamsByActivity)).toEqual([a, z]);
  });

  it('treats an empty stream (lastActivityAt === createdAt) as its own activity', () => {
    const empty = of('empty', '2030-01-01T00:00:00Z');
    const active = of(
      'active',
      '2029-01-01T00:00:00Z',
      '2029-06-01T00:00:00.000Z',
    );
    expect([empty, active].sort(compareStreamsByActivity)).toEqual([
      empty,
      active,
    ]);
  });
});
