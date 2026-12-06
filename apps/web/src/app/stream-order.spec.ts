import { describe, expect, it } from 'vitest';
import {
  creationOrderLabels,
  sortedByActivity,
  sortedByStreamActivity,
} from './stream-order';
import type { Stream } from './read-api';

const stream = (
  streamId: string,
  name: string,
  createdAt: string,
  lastActivityAt?: string,
): Stream => ({
  streamId,
  name,
  createdAt,
  lastActivityAt: lastActivityAt ?? createdAt,
  role: 'owner',
  revision: '0',
  orderRevision: '0',
});

describe('creationOrderLabels', () => {
  it('numbers unnamed streams by their position in the given (creation-order) array', () => {
    const streams = [
      stream('a', '', '2030-01-01T00:00:00Z'),
      stream('b', 'Named', '2030-01-02T00:00:00Z'),
      stream('c', '', '2030-01-03T00:00:00Z'),
    ];
    const labels = creationOrderLabels(streams);
    expect(labels.get('a')).toBe('Stream 1');
    expect(labels.get('b')).toBe('Named');
    expect(labels.get('c')).toBe('Stream 3');
  });
});

describe('sortedByActivity', () => {
  it('sorts descending by lastActivityAt, independent of input order', () => {
    const older = stream('a', 'A', '2030-01-01T00:00:00Z');
    const newer = stream(
      'b',
      'B',
      '2029-01-01T00:00:00Z',
      '2030-06-01T00:00:00.000Z',
    );
    expect(sortedByActivity([older, newer])).toEqual([newer, older]);
  });

  it('falls back lastActivityAt to createdAt for a cached stream missing the field', () => {
    const legacy = stream('a', 'A', '2029-01-01T00:00:00Z') as Omit<
      Stream,
      'lastActivityAt'
    >;
    delete (legacy as { lastActivityAt?: string }).lastActivityAt;
    const fresh = stream('b', 'B', '2030-01-01T00:00:00Z');
    expect(sortedByActivity([legacy as Stream, fresh])).toEqual([
      fresh,
      legacy,
    ]);
  });
});

describe('sortedByStreamActivity', () => {
  it('orders items addressed by streamId using the account stream activity', () => {
    const activity = new Map([
      [
        'x',
        {
          createdAt: '2029-01-01T00:00:00Z',
          lastActivityAt: '2029-01-01T00:00:00.000Z',
        },
      ],
      [
        'y',
        {
          createdAt: '2029-01-02T00:00:00Z',
          lastActivityAt: '2030-01-01T00:00:00.000Z',
        },
      ],
    ]);
    expect(
      sortedByStreamActivity([{ streamId: 'x' }, { streamId: 'y' }], activity),
    ).toEqual([{ streamId: 'y' }, { streamId: 'x' }]);
  });

  it('sorts an item missing from the activity map last, stably', () => {
    const activity = new Map([
      [
        'x',
        {
          createdAt: '2029-01-01T00:00:00Z',
          lastActivityAt: '2029-01-01T00:00:00.000Z',
        },
      ],
    ]);
    expect(
      sortedByStreamActivity(
        [{ streamId: 'unknown' }, { streamId: 'x' }],
        activity,
      ),
    ).toEqual([{ streamId: 'x' }, { streamId: 'unknown' }]);
  });
});
