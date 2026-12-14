import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

/**
 * ADR-28 §7 / Verifikation 6 and ADR-30 „Logs“: tests, fixtures and docs
 * only use agent tokens and invitation links that are generated at runtime
 * or obviously invalid. No tracked or new file may contain the shape of a
 * real one.
 */
it('keeps real-looking agent and invitation tokens out of the repository', () => {
  const root = resolve(import.meta.dirname, '../../..');
  const files = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: root, encoding: 'utf8' },
  )
    .split('\0')
    .filter(Boolean);
  expect(files.length).toBeGreaterThan(100);
  const realToken = /dsl_(?:at|inv)_[A-Za-z0-9_-]{43}/u;
  const offenders = files.filter((file) => {
    const path = resolve(root, file);
    let size: number;
    try {
      const stat = statSync(path);
      // #327: a tracked symlink to a directory (the emoji data asset into
      // node_modules) is no file of ours; its files are not tracked.
      if (!stat.isFile()) return false;
      size = stat.size;
    } catch {
      return false; // deleted in the working tree
    }
    if (size > 5_000_000) return false;
    const text = readFileSync(path, 'latin1');
    // An all-`x` body is the documented synthetic example, not a token.
    return [...text.matchAll(new RegExp(realToken, 'gu'))].some(
      (match) => !/^dsl_(?:at|inv)_x{43}$/u.test(match[0]),
    );
  });
  expect(offenders).toEqual([]);
});
