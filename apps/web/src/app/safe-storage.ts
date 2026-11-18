/**
 * The only way the web app touches `localStorage` (#197; enforced by lint).
 * Blocked or full storage (SecurityError, private modes, quota) must never
 * break the app: reads give null, writes and removals report false.
 * Without storage only the persistence across reloads/tabs is lost.
 */
export const safeStorage = {
  getItem(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  /** False when the value was not stored. */
  setItem(key: string, value: string): boolean {
    try {
      window.localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  },
  /** False when storage refused (the value may then still be present). */
  removeItem(key: string): boolean {
    try {
      window.localStorage.removeItem(key);
      return true;
    } catch {
      return false;
    }
  },
};

/** The parts of `Storage` the cosmetic device settings need (fakeable). */
export interface StorageLike {
  getItem(key: string): string | null;
  /** A boolean false (or a throw) means the value was not stored. */
  setItem(key: string, value: string): boolean | void;
}

/** Whether a `storage` event came from the area `storage` reads and writes. */
export function isStorageArea(
  area: Storage | null,
  storage: StorageLike | null,
): boolean {
  if (storage !== safeStorage) return area === storage;
  try {
    return area === window.localStorage;
  } catch {
    return false;
  }
}
