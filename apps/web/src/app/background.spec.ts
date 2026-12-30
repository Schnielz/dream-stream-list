import { describe, expect, it } from 'vitest';
import {
  BACKGROUNDS,
  BACKGROUND_LIMIT,
  BACKGROUND_STORAGE_KEY,
  parseBackgrounds,
  readStoredBackgrounds,
  storeBackgrounds,
  withBackground,
} from './background';

function memoryStorage(value?: string, fail = false) {
  const data = new Map<string, string>(
    value === undefined ? [] : [[BACKGROUND_STORAGE_KEY, value]],
  );
  return {
    data,
    getItem(key: string): string | null {
      if (fail) throw new DOMException('denied', 'SecurityError');
      return data.get(key) ?? null;
    },
    setItem(key: string, next: string): void {
      if (fail) throw new DOMException('full', 'QuotaExceededError');
      data.set(key, next);
    },
  };
}

describe('stream backgrounds (#420, per stream and device)', () => {
  it('offers the plain default first and six motifs', () => {
    expect(BACKGROUNDS.map((b) => b.id)).toEqual([
      'ruhig',
      'verlauf',
      'punkte',
      'wellen',
      'linien',
      'blaetter',
      'sterne',
    ]);
  });

  it('reads a map of stream to motif and drops unknown and default ids', () => {
    expect([
      ...parseBackgrounds(
        '{"a":"punkte","b":"taeglich","c":5,"d":"ruhig","e":"sterne"}',
      ),
    ]).toEqual([
      ['a', 'punkte'],
      ['e', 'sterne'],
    ]);
  });

  it.each([null, undefined, '', '{', '"punkte"', '["punkte"]', '7', 'null'])(
    'treats %j as no choice at all',
    (value) => expect(parseBackgrounds(value).size).toBe(0),
  );

  it('stores only non-default choices and keeps the others', () => {
    let map = parseBackgrounds('{"a":"punkte"}');
    map = withBackground(map, 'b', 'wellen');
    expect([...map]).toEqual([
      ['a', 'punkte'],
      ['b', 'wellen'],
    ]);
    map = withBackground(map, 'a', 'ruhig');
    expect([...map]).toEqual([['b', 'wellen']]);
  });

  it(`keeps at most ${BACKGROUND_LIMIT} streams and drops the oldest choice`, () => {
    let map = parseBackgrounds(null);
    for (let i = 0; i < BACKGROUND_LIMIT; i++)
      map = withBackground(map, `s-${i}`, 'punkte');
    // Choosing again makes a stream the newest one.
    map = withBackground(map, 's-0', 'wellen');
    map = withBackground(map, 's-new', 'sterne');
    expect(map.size).toBe(BACKGROUND_LIMIT);
    expect(map.has('s-1')).toBe(false);
    expect(map.get('s-0')).toBe('wellen');
    expect(map.get('s-new')).toBe('sterne');
  });

  it('caps a longer stored map as well', () => {
    const stored = Object.fromEntries(
      Array.from({ length: BACKGROUND_LIMIT + 5 }, (_, i) => [
        `s-${i}`,
        'punkte',
      ]),
    );
    const map = parseBackgrounds(JSON.stringify(stored));
    expect(map.size).toBe(BACKGROUND_LIMIT);
    expect(map.has('s-4')).toBe(false);
    expect(map.has('s-5')).toBe(true);
  });

  it('round-trips through storage and survives blocked storage', () => {
    const storage = memoryStorage();
    const map = withBackground(parseBackgrounds(null), 'a', 'linien');
    expect(storeBackgrounds(storage, map)).toBe(true);
    expect(storage.data.get('dsl.background.v1')).toBe('{"a":"linien"}');
    expect([...readStoredBackgrounds(storage)]).toEqual([['a', 'linien']]);
    expect(readStoredBackgrounds(memoryStorage('x', true)).size).toBe(0);
    expect(storeBackgrounds(memoryStorage(undefined, true), map)).toBe(false);
    expect(storeBackgrounds(null, map)).toBe(false);
    expect(readStoredBackgrounds(null).size).toBe(0);
  });
});
