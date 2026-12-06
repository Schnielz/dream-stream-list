import { beforeEach, describe, expect, it } from 'vitest';
import {
  isFolderCollapsed,
  setFolderCollapsed,
  toggleFolderCollapsed,
} from './folder-collapse';

describe('ADR-36 §4: folder collapse state (per device and account)', () => {
  beforeEach(() => localStorage.clear());

  it('defaults to expanded', () => {
    expect(isFolderCollapsed('account-1', 'folder-1')).toBe(false);
  });

  it('persists collapse/expand per folder', () => {
    setFolderCollapsed('account-1', 'folder-1', true);
    expect(isFolderCollapsed('account-1', 'folder-1')).toBe(true);
    expect(isFolderCollapsed('account-1', 'folder-2')).toBe(false);
    setFolderCollapsed('account-1', 'folder-1', false);
    expect(isFolderCollapsed('account-1', 'folder-1')).toBe(false);
  });

  it('toggles and returns the new state', () => {
    expect(toggleFolderCollapsed('account-1', 'folder-1')).toBe(true);
    expect(toggleFolderCollapsed('account-1', 'folder-1')).toBe(false);
  });

  it('keeps state separate per account on the same device', () => {
    setFolderCollapsed('account-1', 'folder-1', true);
    expect(isFolderCollapsed('account-2', 'folder-1')).toBe(false);
  });

  it('tolerates corrupted stored JSON', () => {
    localStorage.setItem(
      'dream-stream-folders-collapsed:account-1',
      '{not json',
    );
    expect(isFolderCollapsed('account-1', 'folder-1')).toBe(false);
  });
});
