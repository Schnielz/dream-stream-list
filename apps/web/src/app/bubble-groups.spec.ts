import { describe, expect, it } from 'vitest';
import { groupBubbles } from './bubble-groups';

const item = (id: string, author: string | null = null) => ({
  id,
  heading: false,
  author,
});
const heading = (id: string) => ({ id, heading: true, author: null });
const flags = (rows: Parameters<typeof groupBubbles>[0]) =>
  [...groupBubbles(rows)].map(
    ([id, { first, last }]) => `${id}:${first ? 'F' : ''}${last ? 'L' : ''}`,
  );

describe('groupBubbles', () => {
  it('joins adjacent items into one group', () => {
    expect(flags([item('a'), item('b'), item('c')])).toEqual([
      'a:F',
      'b:',
      'c:L',
    ]);
  });
  it('starts a new group after a heading and never groups headings', () => {
    expect(flags([item('a'), heading('h'), item('b'), item('c')])).toEqual([
      'a:FL',
      'b:F',
      'c:L',
    ]);
  });
  it('starts a new group for another author, also own after foreign', () => {
    expect(
      flags([
        item('a'),
        item('b', 'Anna'),
        item('c', 'Anna'),
        item('d', 'Ben'),
        item('e'),
      ]),
    ).toEqual(['a:FL', 'b:F', 'c:L', 'd:FL', 'e:FL']);
  });
  it('returns nothing for an empty list or headings only', () => {
    expect(flags([])).toEqual([]);
    expect(flags([heading('h'), heading('i')])).toEqual([]);
  });
});
