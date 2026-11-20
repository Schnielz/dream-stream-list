import {
  RELAY_PATH,
  parseRelayOutcome,
  type RelayOutcome,
  type RelayRequest,
} from './relay-contract.js';

/** How the API hands an encrypted push to the relay (ADR-33 §6). */
export interface PushRelay {
  send(request: RelayRequest): Promise<RelayOutcome>;
}

/** Larger than the relay's own 10 s, so it normally answers itself. */
export const RELAY_CLIENT_TIMEOUT_MS = 15_000;

const NOT_CONNECTED = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

function errorCode(error: unknown): string | undefined {
  const cause =
    error instanceof Error && 'cause' in error ? error.cause : undefined;
  if (typeof cause === 'object' && cause !== null && 'code' in cause)
    return String(cause.code);
  return undefined;
}

/**
 * HTTP client for the internal relay, e.g. http://push-relay:3002.
 * Connection refused or no route → `not_sent`; any HTTP status ≠ 200 →
 * `rejected` without status (failed, no retry, subscription untouched);
 * timeout, reset or an unreadable 200 body → `unknown` (never retried).
 */
export function httpPushRelay(
  origin: string,
  options: {
    readonly timeoutMs?: number;
    readonly fetch?: typeof fetch;
  } = {},
): PushRelay {
  const url = new URL(RELAY_PATH, new URL(origin));
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? RELAY_CLIENT_TIMEOUT_MS;
  return {
    async send(request) {
      let response: Response;
      try {
        response = await doFetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(request),
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        const code = errorCode(error);
        return code !== undefined && NOT_CONNECTED.has(code)
          ? { outcome: 'not_sent' }
          : { outcome: 'unknown' };
      }
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined);
        return { outcome: 'rejected' };
      }
      try {
        return (
          parseRelayOutcome(await response.json()) ?? {
            outcome: 'unknown',
          }
        );
      } catch {
        return { outcome: 'unknown' };
      }
    },
  };
}
