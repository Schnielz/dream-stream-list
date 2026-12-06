import { safeStorage } from './safe-storage';

/**
 * ADR-36 §4: collapse state is per device and account only (never synced),
 * stored under a key that includes the account ID so switching accounts on
 * the same device never leaks or clobbers another account's state. Default
 * is expanded; a folder is only ever listed here while collapsed.
 */
const KEY_PREFIX = 'dream-stream-folders-collapsed:';

function keyFor(accountId: string): string {
  return `${KEY_PREFIX}${accountId}`;
}

function readCollapsed(accountId: string): ReadonlySet<string> {
  const raw = safeStorage.getItem(keyFor(accountId));
  if (!raw) return new Set();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === 'string'));
  } catch {
    return new Set();
  }
}

function writeCollapsed(
  accountId: string,
  collapsed: ReadonlySet<string>,
): void {
  safeStorage.setItem(keyFor(accountId), JSON.stringify([...collapsed]));
}

export function isFolderCollapsed(
  accountId: string,
  folderId: string,
): boolean {
  return readCollapsed(accountId).has(folderId);
}

export function setFolderCollapsed(
  accountId: string,
  folderId: string,
  collapsed: boolean,
): void {
  const current = new Set(readCollapsed(accountId));
  if (collapsed) current.add(folderId);
  else current.delete(folderId);
  writeCollapsed(accountId, current);
}

export function toggleFolderCollapsed(
  accountId: string,
  folderId: string,
): boolean {
  const next = !isFolderCollapsed(accountId, folderId);
  setFolderCollapsed(accountId, folderId, next);
  return next;
}
