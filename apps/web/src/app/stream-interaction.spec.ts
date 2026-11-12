import { expect, it } from 'vitest';
import {
  moveByKey,
  moveEntries,
  nextVisibleNeighbour,
  searchStream,
} from './stream-interaction';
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
it('finds only visible heading dates and navigates date and text hits in display order', () => {
  const rows: Entry[] = [
    {
      entryId: 'item',
      streamId: 's',
      type: 'item',
      createdAt: '2026-04-05T12:00:00Z',
      content: { text: '05.04.2026', checked: false },
    },
    {
      entryId: 'heading',
      streamId: 's',
      type: 'heading',
      createdAt: '2026-04-05T12:00:00Z',
      content: { text: '05.04.2026' },
    },
    {
      entryId: 'later',
      streamId: 's',
      type: 'heading',
      createdAt: '2026-04-05T12:00:00Z',
      content: { text: 'Weitere Überschrift' },
    },
  ];
  const result = searchStream(rows, '05.04.2026');
  expect(result.hits).toHaveLength(4);
  expect(result.rows[0]).not.toHaveProperty('dateParts');
  expect(result.rows[1]?.parts[0]).toEqual({ text: '05.04.2026', hit: 1 });
  expect(result.rows[1]).toHaveProperty('dateParts', [
    { text: '05.04.2026', hit: 2 },
  ]);
  expect(result.rows[2]).toHaveProperty('dateParts', [
    { text: '05.04.2026', hit: 3 },
  ]);
  expect(searchStream(rows, '[').hits).toEqual([]);
});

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

it('moves by key past the next visible entry and keeps hidden ones in place (#184)', () => {
  const order = ['a', 'x', 'b', 'y', 'c'];
  const visible = new Set(['a', 'b', 'c']);
  expect(moveByKey(order, visible, new Set(['b']), true)).toEqual([
    'b',
    'a',
    'x',
    'y',
    'c',
  ]);
  expect(moveByKey(order, visible, new Set(['b']), false)).toEqual([
    'a',
    'x',
    'y',
    'c',
    'b',
  ]);
  expect(moveByKey(order, visible, new Set(['a']), true)).toEqual(order);
  expect(moveByKey(order, visible, new Set(['c']), false)).toEqual(order);
  const moved = moveByKey(order, visible, new Set(['a', 'c']), false);
  expect([...moved].sort()).toEqual([...order].sort());
});

it('drops relative to the full order, so hidden entries keep their place (#184)', () => {
  // Drag targets are visible rows only; the hidden "x" and "y" stay put.
  expect(
    moveEntries(['a', 'x', 'b', 'y', 'c'], new Set(['c']), 'b', false),
  ).toEqual(['a', 'x', 'c', 'b', 'y']);
});

it('finds the focus target for a hidden row: next, else previous, else none (#184)', () => {
  const previous = ['a', 'b', 'c', 'd'];
  expect(nextVisibleNeighbour(previous, 'b', new Set(['a', 'd']))).toBe('d');
  expect(nextVisibleNeighbour(previous, 'd', new Set(['a', 'b']))).toBe('b');
  expect(nextVisibleNeighbour(previous, 'a', new Set())).toBeNull();
  expect(nextVisibleNeighbour(previous, 'z', new Set(['a']))).toBeNull();
});
