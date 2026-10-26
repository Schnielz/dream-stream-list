import { isIP } from 'node:net';
import {
  DEFAULT_APPLICATION_ORIGIN,
  normalizeApplicationOrigin,
} from './auth/security.js';

const DEFAULT_LOGIN_ATTEMPT_LIMIT = 5;
const DEFAULT_LOGIN_ATTEMPT_WINDOW_MILLISECONDS = 15 * 60 * 1_000;

export interface RuntimeSecurityConfig {
  readonly applicationOrigin: string;
  readonly trustedProxyAddresses: readonly string[];
  readonly loginAttemptLimit: number;
  readonly loginAttemptWindowMilliseconds: number;
}

export function readApplicationOrigin(environment: NodeJS.ProcessEnv): string {
  return (
    environment['DREAM_STREAM_APPLICATION_ORIGIN'] ?? DEFAULT_APPLICATION_ORIGIN
  );
}

export function readRuntimeSecurityConfig(
  environment: NodeJS.ProcessEnv,
): RuntimeSecurityConfig {
  return {
    applicationOrigin: normalizeApplicationOrigin(
      readApplicationOrigin(environment),
    ),
    trustedProxyAddresses: readTrustedProxyAddresses(environment),
    loginAttemptLimit: readBoundedInteger(
      environment['DREAM_STREAM_LOGIN_ATTEMPT_LIMIT'],
      'DREAM_STREAM_LOGIN_ATTEMPT_LIMIT',
      DEFAULT_LOGIN_ATTEMPT_LIMIT,
      1,
      20,
    ),
    loginAttemptWindowMilliseconds: readBoundedInteger(
      environment['DREAM_STREAM_LOGIN_ATTEMPT_WINDOW_MILLISECONDS'],
      'DREAM_STREAM_LOGIN_ATTEMPT_WINDOW_MILLISECONDS',
      DEFAULT_LOGIN_ATTEMPT_WINDOW_MILLISECONDS,
      1_000,
      DEFAULT_LOGIN_ATTEMPT_WINDOW_MILLISECONDS,
    ),
  };
}

function readTrustedProxyAddresses(
  environment: NodeJS.ProcessEnv,
): readonly string[] {
  const value = environment['DREAM_STREAM_TRUSTED_PROXY_ADDRESSES'];
  if (value === undefined || value === '') {
    return [];
  }
  const addresses = value.split(',').map((address) => address.trim());
  if (addresses.some((address) => address === '' || isIP(address) === 0)) {
    throw new Error('Trusted proxy addresses must be literal IP addresses.');
  }
  return addresses;
}

function readBoundedInteger(
  value: string | undefined,
  variableName: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  if (value === undefined) {
    return fallback;
  }
  const parsed = Number(value);
  if (
    !/^(0|[1-9][0-9]*)$/u.test(value) ||
    !Number.isSafeInteger(parsed) ||
    parsed < minimum ||
    parsed > maximum
  ) {
    throw new Error(
      `${variableName} must be an integer from ${minimum} to ${maximum}.`,
    );
  }
  return parsed;
}
