/**
 * Internal contract between the API and the `push-relay` service (ADR-33
 * §6). The relay builds the outgoing headers itself from these checked
 * fields; it never forwards free headers.
 */

export const RELAY_PATH = '/v1/relay/push';
/** Encrypted body limit (one 4096-byte record) and request limit. */
export const RELAY_MAX_BODY_BYTES = 4096;
export const RELAY_MAX_REQUEST_BYTES = 8 * 1024;
export const PUSH_URGENCIES = ['very-low', 'low', 'normal', 'high'] as const;
export type PushUrgency = (typeof PUSH_URGENCIES)[number];
export const VAPID_AUTHORIZATION_PATTERN =
  /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/u;

export interface RelayRequest {
  readonly endpoint: string;
  readonly ttl: number;
  readonly urgency: PushUrgency;
  readonly topic?: string;
  readonly authorization: string;
  /** Encrypted `aes128gcm` body, base64url. */
  readonly body: string;
}

/**
 * - `accepted`: the push service answered 2xx.
 * - `rejected`: non-2xx (also 3xx, never followed), with `status`; without
 *   `status` when the relay refused the request itself (nothing sent).
 * - `not_sent`: provably nothing transmitted and transient.
 * - `unknown`: (partly) sent but no complete answer.
 */
export type RelayOutcome =
  | { readonly outcome: 'accepted'; readonly status: number }
  | {
      readonly outcome: 'rejected';
      readonly status?: number;
      readonly retryAfter?: number;
    }
  | { readonly outcome: 'not_sent' }
  | { readonly outcome: 'unknown' };

const TOPIC = /^[A-Za-z0-9_-]{1,32}$/u;
const BASE64URL = /^[A-Za-z0-9_-]+$/u;

/** Field checks of the relay input except the endpoint allowlist. */
export function isWellFormedRelayRequest(
  value: unknown,
): value is RelayRequest {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return false;
  const record = value as Record<string, unknown>;
  const allowed = new Set([
    'endpoint',
    'ttl',
    'urgency',
    'topic',
    'authorization',
    'body',
  ]);
  if (Object.keys(record).some((key) => !allowed.has(key))) return false;
  const { endpoint, ttl, urgency, topic, authorization, body } = record;
  return (
    typeof endpoint === 'string' &&
    typeof ttl === 'number' &&
    Number.isInteger(ttl) &&
    ttl >= 60 &&
    ttl <= 3600 &&
    typeof urgency === 'string' &&
    (PUSH_URGENCIES as readonly string[]).includes(urgency) &&
    (topic === undefined || (typeof topic === 'string' && TOPIC.test(topic))) &&
    typeof authorization === 'string' &&
    authorization.length <= 1024 &&
    VAPID_AUTHORIZATION_PATTERN.test(authorization) &&
    typeof body === 'string' &&
    body.length > 0 &&
    BASE64URL.test(body) &&
    Buffer.from(body, 'base64url').length <= RELAY_MAX_BODY_BYTES
  );
}

/** Parses the relay's JSON answer; anything else is null (→ unknown). */
export function parseRelayOutcome(value: unknown): RelayOutcome | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const status = record['status'];
  const retryAfter = record['retryAfter'];
  const validStatus =
    status === undefined ||
    (typeof status === 'number' &&
      Number.isInteger(status) &&
      status >= 100 &&
      status <= 599);
  const validRetry =
    retryAfter === undefined ||
    (typeof retryAfter === 'number' &&
      Number.isFinite(retryAfter) &&
      retryAfter >= 0);
  if (!validStatus || !validRetry) return null;
  switch (record['outcome']) {
    case 'accepted':
      return typeof status === 'number'
        ? { outcome: 'accepted', status }
        : null;
    case 'rejected':
      return {
        outcome: 'rejected',
        ...(typeof status === 'number' ? { status } : {}),
        ...(typeof retryAfter === 'number' ? { retryAfter } : {}),
      };
    case 'not_sent':
      return { outcome: 'not_sent' };
    case 'unknown':
      return { outcome: 'unknown' };
    default:
      return null;
  }
}
