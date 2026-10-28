import { expect, it } from 'vitest';
import { moveEntries, searchStream } from './stream-interaction';
import type { Entry } from '@dream-stream/contracts';
const entries: Entry[] = [
  'Alpha alpha',
  '<img src=x onerror=alert(1)>',
  'Gamma',
].map((text, i) => ({
  entryId: String(i),
  streamId: 's',
  type: 'item',
  createdAt: '2026-01-01',
  content: { text, checked: false },
}));
it('moves a non-contiguous selection as a stable block without removing other IDs', () => {
  expect(
    moveEntries(['a', 'b', 'c', 'd'], new Set(['c', 'a']), 'd', true),
  ).toEqual(['b', 'd', 'a', 'c']);
  expect(moveEntries(['a', 'b'], new Set(['a']), 'a', true)).toEqual([
    'a',
    'b',
  ]);
});
it('searches every literal occurrence without filtering or interpreting markup', () => {
  const result = searchStream(entries, 'alpha');
  expect(result.hits).toEqual([
    { entryId: '0', part: 0 },
    { entryId: '0', part: 2 },
  ]);
  expect(result.rows).toHaveLength(3);
  expect(result.rows[0]?.parts).toEqual([
    { text: 'Alpha', hit: 0 },
    { text: ' ', hit: -1 },
    { text: 'alpha', hit: 1 },
  ]);
  expect(searchStream(entries, '<img').rows[1]?.parts[0]).toEqual({
    text: '<img',
    hit: 0,
  });
  expect(searchStream(entries, '[').hits).toEqual([]);
  expect(searchStream(entries, '').rows[0]?.parts).toEqual([
    { text: 'Alpha alpha', hit: -1 },
  ]);
});
