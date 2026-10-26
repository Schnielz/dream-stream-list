import { describe, expect, it } from 'vitest';
import { formatSafeErrorForConsole } from '../src/safe-error.js';

describe('formatSafeErrorForConsole', () => {
  it('does not expose sensitive error content', () => {
    const prohibitedValues = ['correct horse', 'session-id', 'entry body'];
    const error = new Error(prohibitedValues.join(' '));

    const output = formatSafeErrorForConsole('Server startup failed.', error);

    expect(output).toBe('Server startup failed.');
    for (const prohibitedValue of prohibitedValues) {
      expect(output).not.toContain(prohibitedValue);
    }
  });
});
