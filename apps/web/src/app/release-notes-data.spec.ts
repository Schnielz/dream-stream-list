import { describe, expect, it } from 'vitest';
import { RELEASE_NOTES } from './release-notes-data';
import { LATEST_RELEASE } from './release-notes-version';

/** #389: only the newest release is shipped; each release PR replaces it. */
describe('release notes data', () => {
  it('carries the id of the latest release', () => {
    expect(RELEASE_NOTES.id).toBe(LATEST_RELEASE);
  });

  it('has items with a text in both languages', () => {
    expect(RELEASE_NOTES.items.length).toBeGreaterThan(0);
    for (const item of RELEASE_NOTES.items) {
      expect(item.de.trim()).not.toBe('');
      expect(item.en.trim()).not.toBe('');
    }
  });
});
