import { describe, expect, it } from 'vitest';
import { assertNoDuplicateKeys, de, en } from './catalog';

/** #352 (ADR-39 §4): catalog merge invariants. */
describe('i18n catalog', () => {
  it('has no duplicate keys across areas', () => {
    expect(assertNoDuplicateKeys()).toEqual([]);
  });

  it('has exactly the same keys in German and English', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(de).sort());
  });

  it('has at least the known settings keys', () => {
    expect(de['settings.title']).toBe('Einstellungen');
    expect(en['settings.title']).toBe('Settings');
  });
});
