import { describe, expect, it } from 'vitest';
import { ConfigError, readConfig } from '../src/config.js';
import { runtimeToken } from './fake-api.js';

describe('environment-only configuration (ADR-28 §8)', () => {
  const token = runtimeToken();
  const valid = {
    DSL_API_ORIGIN: 'https://dream-stream.invalid:8443',
    DSL_AGENT_TOKEN: token,
  };

  it('accepts an https origin and a well-formed token', () => {
    expect(readConfig(valid)).toEqual({
      origin: 'https://dream-stream.invalid:8443',
      token,
    });
    expect(
      readConfig({ ...valid, DSL_API_ORIGIN: 'https://h.invalid/' }),
    ).toEqual({
      origin: 'https://h.invalid',
      token,
    });
  });

  // The TLS cases only assert that the server refuses to run with verification off.
  it.each([
    [
      'TLS verification switched off',
      { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
      'NODE_TLS_REJECT_UNAUTHORIZED=0',
    ],
    [
      'http origin',
      { DSL_API_ORIGIN: 'http://dream-stream.invalid' },
      'https://',
    ],
    ['missing origin', { DSL_API_ORIGIN: undefined }, 'DSL_API_ORIGIN fehlt'],
    [
      'origin with path',
      { DSL_API_ORIGIN: 'https://h.invalid/v1' },
      'nur Schema, Host und Port',
    ],
    [
      'origin with credentials',
      { DSL_API_ORIGIN: 'https://u:p@h.invalid' },
      'nur Schema, Host und Port',
    ],
    ['not a URL', { DSL_API_ORIGIN: 'dream-stream' }, 'keine gültige URL'],
    ['missing token', { DSL_AGENT_TOKEN: undefined }, 'DSL_AGENT_TOKEN'],
    ['malformed token', { DSL_AGENT_TOKEN: `${token}x` }, 'DSL_AGENT_TOKEN'],
  ])('refuses to start: %s', (_name, override, message) => {
    let thrown: unknown;
    try {
      readConfig({ ...valid, ...override });
    } catch (error: unknown) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ConfigError);
    const text = (thrown as Error).message;
    expect(text).toContain(message);
    expect(text).not.toContain(token);
    expect(text).not.toContain(token.slice('dsl_at_'.length));
  });

  it('TLS refusal wins even with an otherwise valid configuration', () => {
    expect(() =>
      readConfig({ ...valid, NODE_TLS_REJECT_UNAUTHORIZED: '0' }),
    ).toThrow(ConfigError);
    expect(
      readConfig({ ...valid, NODE_TLS_REJECT_UNAUTHORIZED: '1' }).origin,
    ).toBe(valid.DSL_API_ORIGIN);
  });
});
