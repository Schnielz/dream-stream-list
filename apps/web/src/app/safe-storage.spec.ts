import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCENT,
  browserStorage,
  readStoredAccent,
  storeAccent,
} from './accent';
import { ThemeController, readStoredTheme } from './theme';
import { blockLocalStorage } from './blocked-storage.testing';
import { isStorageArea, safeStorage } from './safe-storage';

describe('safeStorage (#197)', () => {
  let restore: (() => void) | undefined;
  beforeEach(() => localStorage.clear());
  afterEach(() => restore?.());

  it('reads, writes and removes through a working localStorage', () => {
    expect(safeStorage.setItem('k', 'v')).toBe(true);
    expect(localStorage.getItem('k')).toBe('v');
    expect(safeStorage.getItem('k')).toBe('v');
    expect(safeStorage.removeItem('k')).toBe(true);
    expect(safeStorage.getItem('k')).toBeNull();
  });

  it('never throws when localStorage access throws', () => {
    restore = blockLocalStorage();
    expect(safeStorage.getItem('k')).toBeNull();
    expect(safeStorage.setItem('k', 'v')).toBe(false);
    expect(safeStorage.removeItem('k')).toBe(false);
  });

  it('reports false when a write is refused (quota, read only)', () => {
    const spy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('full', 'QuotaExceededError');
      });
    try {
      expect(safeStorage.setItem('k', 'v')).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it('keeps accent and theme choices working for this page', () => {
    restore = blockLocalStorage();
    expect(readStoredAccent(browserStorage()).id).toBe(DEFAULT_ACCENT.id);
    expect(storeAccent(browserStorage(), DEFAULT_ACCENT)).toBe(false);
    expect(readStoredTheme(browserStorage())).toBe('system');
    const controller = new ThemeController(document, browserStorage());
    controller.select('dark');
    expect(controller.preference).toBe('system');
    controller.destroy();
    expect(isStorageArea(null, safeStorage)).toBe(false);
  });

  it('recognises storage events of the real area only', () => {
    expect(isStorageArea(localStorage, safeStorage)).toBe(true);
    expect(isStorageArea(sessionStorage, safeStorage)).toBe(false);
  });
});
