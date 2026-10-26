import { describe, expect, it } from 'vitest';
import { DEFAULT_APPLICATION_ORIGIN } from '../src/auth/security.js';
import {
  readApplicationOrigin,
  readRuntimeSecurityConfig,
} from '../src/runtime-config.js';

describe('runtime security configuration', () => {
  it('uses the configured application origin and retains a fail-closed default', () => {
    expect(readApplicationOrigin({})).toBe(DEFAULT_APPLICATION_ORIGIN);
    expect(
      readApplicationOrigin({
        DREAM_STREAM_APPLICATION_ORIGIN: 'https://list.example.test',
      }),
    ).toBe('https://list.example.test');
  });

  it('reads bounded login limits and only exact direct proxy addresses from runtime configuration', () => {
    expect(
      readRuntimeSecurityConfig({
        DREAM_STREAM_APPLICATION_ORIGIN: 'https://list.example.test',
        DREAM_STREAM_TRUSTED_PROXY_ADDRESSES: '198.51.100.7, 2001:db8::7',
        DREAM_STREAM_LOGIN_ATTEMPT_LIMIT: '3',
        DREAM_STREAM_LOGIN_ATTEMPT_WINDOW_MILLISECONDS: '60000',
      }),
    ).toEqual({
      applicationOrigin: 'https://list.example.test',
      trustedProxyAddresses: ['198.51.100.7', '2001:db8::7'],
      loginAttemptLimit: 3,
      loginAttemptWindowMilliseconds: 60_000,
    });
  });

  it('rejects unsafe runtime security configuration instead of silently weakening it', () => {
    expect(() =>
      readRuntimeSecurityConfig({
        DREAM_STREAM_TRUSTED_PROXY_ADDRESSES: 'proxy.internal',
      }),
    ).toThrow('Trusted proxy addresses must be literal IP addresses.');
    expect(() =>
      readRuntimeSecurityConfig({ DREAM_STREAM_LOGIN_ATTEMPT_LIMIT: '0' }),
    ).toThrow(
      'DREAM_STREAM_LOGIN_ATTEMPT_LIMIT must be an integer from 1 to 20.',
    );
    expect(() =>
      readRuntimeSecurityConfig({ DREAM_STREAM_LOGIN_ATTEMPT_LIMIT: '1e1' }),
    ).toThrow(
      'DREAM_STREAM_LOGIN_ATTEMPT_LIMIT must be an integer from 1 to 20.',
    );
    expect(() =>
      readRuntimeSecurityConfig({
        DREAM_STREAM_LOGIN_ATTEMPT_WINDOW_MILLISECONDS: '900001',
      }),
    ).toThrow(
      'DREAM_STREAM_LOGIN_ATTEMPT_WINDOW_MILLISECONDS must be an integer from 1000 to 900000.',
    );
  });
});
