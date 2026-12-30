import { describe, expect, it } from 'vitest';
import {
  describeSafeError,
  formatSafeErrorForConsole,
} from '../src/safe-error.js';

const baits = ['correct horse', 'session-id', 'entry body'];

function expectNoBait(value: unknown, prohibited = baits) {
  const text = JSON.stringify(value);
  for (const bait of prohibited) expect(text).not.toContain(bait);
}

function withStack(stack: string, message = 'boom'): Error {
  const error = new Error(message);
  error.stack = stack;
  return error;
}

describe('describeSafeError', () => {
  it('reports class, code and repository-relative locations', () => {
    const error = Object.assign(new TypeError('entry body'), {
      code: 'SQLITE_BUSY',
    });

    const described = describeSafeError(error);

    expect(described.name).toBe('TypeError');
    expect(described.code).toBe('SQLITE_BUSY');
    expect(described.at[0]).toMatch(
      /^(\S+ )?apps\/api\/test\/safe-error\.test\.ts:\d+:\d+$/u,
    );
    expectNoBait(described);
  });

  it('drops names and codes that are not plain identifiers', () => {
    const error = Object.assign(new Error('x'), { code: 'session-id' });
    error.name = 'correct horse';

    const described = describeSafeError(error);

    expect(described.name).toBe('Error');
    expect(described).not.toHaveProperty('code');
    expectNoBait(described);
  });

  it.each([['correct horse'], [undefined], [null], [{ message: 'x' }]])(
    'describes the non-Error value %j without its content',
    (value) => {
      expect(describeSafeError(value)).toEqual({ name: 'NonError', at: [] });
    },
  );

  it('ignores frame-like lines inside a multi-line message', () => {
    const error = new Error(
      'correct horse\n    at hunter2 (/apps/x.js:1:2)\nsession-id',
    );

    const described = describeSafeError(error);

    expect(described.at.length).toBeGreaterThan(0);
    expectNoBait(described, [...baits, 'hunter2', 'x.js']);
  });

  it('returns no locations when the message is not part of the stack', () => {
    const error = new Error('entry body\n    at hunter2 (/apps/x.js:1:2)');
    void error.stack;
    error.message = 'replaced';

    expect(describeSafeError(error).at).toEqual([]);
  });

  it('returns no locations when the message was emptied afterwards', () => {
    const error = new Error('entry body\n    at hunter2 (/apps/x.js:1:2)');
    void error.stack;
    error.message = '';

    expect(describeSafeError(error).at).toEqual([]);
  });

  it('keeps only strict frames and shortens their paths', () => {
    const error = withStack(
      [
        'Error: boom',
        '    at load (/home/someone/apps/repo/apps/api/src/a.ts:1:2)',
        '    at async Store.read (file:///srv/x/packages/c/dist/b.js:3:4)',
        '    at new Thing (/srv/x/node_modules/lib/apps/c.js:5:6)',
        '    at node:internal/process/task_queues:105:5',
        '    at Object.<anonymous> (/srv/x/apps/d.js:7:8)',
        '    at eval (eval at run (/srv/x/apps/e.js:1:1), <anonymous>:1:1)',
        '    at outside (/home/someone/secret.js:1:1)',
        '    at new Promise (<anonymous>)',
        '    at /srv/x/apps/f.js:9',
        'entry body',
        '    at hunter2 (/apps/x.js:1:2)',
      ].join('\n'),
    );

    expect(describeSafeError(error).at).toEqual([
      'load apps/api/src/a.ts:1:2',
      'Store.read packages/c/dist/b.js:3:4',
      'Thing node_modules/lib/apps/c.js:5:6',
      'node:internal/process/task_queues:105:5',
      'apps/d.js:7:8',
    ]);
  });

  it('lists at most eight locations', () => {
    const frames = Array.from(
      { length: 12 },
      (_, index) => `    at /srv/apps/a.js:${index + 1}:1`,
    );

    const described = describeSafeError(
      withStack(['Error: boom', ...frames].join('\n')),
    );

    expect(described.at).toHaveLength(8);
  });

  it('describes one level of cause, also a cyclic one', () => {
    const inner = Object.assign(new RangeError('session-id'), {
      code: 'ERR_INNER',
      cause: new Error('too deep'),
    });
    const outer = new Error('entry body', { cause: inner });
    const cyclic = new Error('correct horse');
    cyclic.cause = cyclic;

    const described = describeSafeError(outer);

    expect(described.cause).toMatchObject({
      name: 'RangeError',
      code: 'ERR_INNER',
    });
    expect(described.cause).not.toHaveProperty('cause');
    expect(describeSafeError(cyclic).cause).not.toHaveProperty('cause');
    expectNoBait([described, describeSafeError(cyclic)]);
  });

  it('survives throwing getters', () => {
    const error = new Error('entry body');
    for (const key of ['name', 'code', 'stack', 'message', 'cause'])
      Object.defineProperty(error, key, {
        get: () => {
          throw new Error('session-id');
        },
      });

    expect(describeSafeError(error)).toEqual({ name: 'Error', at: [] });
  });
});

describe('formatSafeErrorForConsole', () => {
  it('appends the safe description and no sensitive content', () => {
    const error = new Error(baits.join(' '));

    const output = formatSafeErrorForConsole('Server startup failed.', error);

    expect(output.startsWith('Server startup failed. {')).toBe(true);
    expect(JSON.parse(output.slice('Server startup failed. '.length))).toEqual(
      describeSafeError(error),
    );
    expectNoBait(output);
  });
});
