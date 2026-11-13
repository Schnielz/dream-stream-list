import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

/**
 * ADR-28 §7 / Verifikation 6: tests, fixtures and docs only use tokens that
 * are generated at runtime or obviously invalid. No tracked or new file may
 * contain the shape of a real token.
 */
it('keeps real-looking agent tokens out of the repository', () => {
  const root = resolve(import.meta.dirname, '../../..');
  const files = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: root, encoding: 'utf8' },
  )
    .split('\0')
    .filter(Boolean);
  expect(files.length).toBeGreaterThan(100);
  const realToken = /dsl_at_[A-Za-z0-9_-]{43}/u;
  const offenders = files.filter((file) => {
    const path = resolve(root, file);
    let size: number;
    try {
      size = statSync(path).size;
    } catch {
      return false; // deleted in the working tree
    }
    if (size > 5_000_000) return false;
    const text = readFileSync(path, 'latin1');
    // An all-`x` body is the documented synthetic example, not a token.
    return [...text.matchAll(new RegExp(realToken, 'gu'))].some(
      (match) => !/^dsl_at_x{43}$/u.test(match[0]),
    );
  });
  expect(offenders).toEqual([]);
});
