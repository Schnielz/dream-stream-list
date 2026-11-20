import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import {
  normalizePushEndpoint,
  pushEndpointHost,
} from '@dream-stream/contracts';
import { isPublicAddress } from '../net/address-policy.js';
import { createPublicLookup } from '../net/public-lookup.js';
import {
  RELAY_MAX_REQUEST_BYTES,
  RELAY_PATH,
  isWellFormedRelayRequest,
  type RelayOutcome,
  type RelayRequest,
} from '../push/relay-contract.js';

/**
 * ADR-33 §6: the `push-relay` egress service. No database, no keys, no
 * plaintext: it forwards an already encrypted body to an allowlisted push
 * service, building every outgoing header itself from checked fields. DNS
 * answers must be public addresses and the socket connects to exactly the
 * checked one; redirects are never followed; 10 s in total from the
 * arrival of the request (queue wait and the answer body included); at
 * most four sends at a time, 64 waiting.
 *
 * Allowlist and address policy are constructor dependencies. Only tests
 * inject looser ones (a loopback test push service); no environment
 * variable or switch in production code can loosen them.
 */

export interface RelayLogLine {
  readonly outcome: RelayOutcome['outcome'];
  readonly status: number | null;
  /** Push service host only – never path, token, headers or body. */
  readonly host: string;
  readonly durationMs: number;
}

export interface PushRelayDependencies {
  /** Normalised endpoint or null; default: the contracts allowlist. */
  readonly allowEndpoint?: (raw: string) => string | null;
  /** Default: public internet addresses only. */
  readonly isAllowedAddress?: (address: string) => boolean;
  readonly timeoutMs?: number;
  readonly maxConcurrent?: number;
  readonly maxQueue?: number;
  readonly log?: (line: RelayLogLine) => void;
  /** Injected in tests (fake clock and timers, no sleeps). */
  readonly clock?: RelayClock;
  readonly scheduler?: RelayScheduler;
}

export interface RelayClock {
  now(): number;
}
export interface RelayScheduler {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

const realScheduler: RelayScheduler = {
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) =>
    clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export const RELAY_TIMEOUT_MS = 10_000;
const RESPONSE_READ_LIMIT = 4 * 1024;

class AddressRefused extends Error {}

export function createPushRelayServer(deps: PushRelayDependencies = {}) {
  const allowEndpoint = deps.allowEndpoint ?? normalizePushEndpoint;
  const isAllowedAddress = deps.isAllowedAddress ?? isPublicAddress;
  const timeoutMs = deps.timeoutMs ?? RELAY_TIMEOUT_MS;
  const maxConcurrent = deps.maxConcurrent ?? 4;
  const maxQueue = deps.maxQueue ?? 64;
  const log =
    deps.log ?? ((line: RelayLogLine) => console.log(JSON.stringify(line)));
  const clock = deps.clock ?? { now: () => Date.now() };
  const scheduler = deps.scheduler ?? realScheduler;
  const lookup = createPublicLookup(
    isAllowedAddress,
    () => new AddressRefused('address'),
  );
  let active = 0;
  /** Each entry hands the free send slot over to one queued request. */
  const waiting: (() => void)[] = [];

  /** Waits for a send slot until `remainingMs` ran out (then false). */
  const admit = (remainingMs: number): Promise<boolean> =>
    new Promise((resolve) => {
      const take = () => {
        scheduler.clearTimeout(timer);
        resolve(true);
      };
      const timer = scheduler.setTimeout(() => {
        const index = waiting.indexOf(take);
        if (index >= 0) waiting.splice(index, 1);
        resolve(false);
      }, remainingMs);
      waiting.push(take);
    });

  const forward = (
    endpoint: string,
    request: RelayRequest,
    remainingMs: number,
  ): Promise<RelayOutcome> =>
    new Promise((resolve) => {
      const url = new URL(endpoint);
      const host = url.hostname.replace(/^\[|\]$/gu, '');
      if (isIP(host) && !isAllowedAddress(host))
        return resolve({ outcome: 'rejected' });
      const body = Buffer.from(request.body, 'base64url');
      const client = url.protocol === 'https:' ? https : http;
      let connected = false;
      let settled = false;
      // The deadline stays armed after the outcome is known: it also
      // bounds reading (and discarding) the answer body.
      const finish = (outcome: RelayOutcome) => {
        if (settled) return;
        settled = true;
        resolve(outcome);
      };
      const outgoing = client.request(
        url,
        {
          method: 'POST',
          lookup,
          // No pool: every connection is resolved and checked anew.
          agent: false,
          headers: {
            TTL: String(request.ttl),
            Urgency: request.urgency,
            ...(request.topic === undefined ? {} : { Topic: request.topic }),
            Authorization: request.authorization,
            'Content-Encoding': 'aes128gcm',
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(body.length),
          },
        },
        (response) => {
          const status = response.statusCode ?? 0;
          // Read at most 4 KB of the answer, then drop the connection.
          let read = 0;
          response.on('data', (chunk: Buffer) => {
            read += chunk.length;
            if (read > RESPONSE_READ_LIMIT) response.destroy();
          });
          response.on('error', () => undefined);
          response.on('close', () => scheduler.clearTimeout(timer));
          response.resume();
          if (status >= 200 && status < 300)
            return finish({ outcome: 'accepted', status });
          const retryAfter =
            status === 429 || status === 503
              ? retryAfterSeconds(response.headers['retry-after'])
              : undefined;
          finish({
            outcome: 'rejected',
            status,
            ...(retryAfter === undefined ? {} : { retryAfter }),
          });
        },
      );
      outgoing.on('socket', (socket) => {
        socket.once(
          url.protocol === 'https:' ? 'secureConnect' : 'connect',
          () => {
            connected = true;
          },
        );
      });
      // Absolute deadline: nothing transmitted yet → not_sent, else unknown;
      // after the outcome it ends a body that is still being received.
      const timer = scheduler.setTimeout(() => {
        outgoing.destroy(new Error('timeout'));
      }, remainingMs);
      outgoing.on('error', (error) => {
        scheduler.clearTimeout(timer);
        if (error instanceof AddressRefused)
          return finish({ outcome: 'rejected' });
        finish(connected ? { outcome: 'unknown' } : { outcome: 'not_sent' });
      });
      outgoing.end(body);
    });

  const relay = async (raw: unknown): Promise<RelayOutcome> => {
    if (!isWellFormedRelayRequest(raw)) return { outcome: 'rejected' };
    const endpoint = allowEndpoint(raw.endpoint);
    if (endpoint === null) return { outcome: 'rejected' };
    // The 10 s run from arrival: time in the queue counts.
    const arrived = clock.now();
    const report = (outcome: RelayOutcome): RelayOutcome => {
      log({
        outcome: outcome.outcome,
        status: 'status' in outcome ? (outcome.status ?? null) : null,
        host: pushEndpointHost(endpoint),
        durationMs: clock.now() - arrived,
      });
      return outcome;
    };
    if (active >= maxConcurrent) {
      if (waiting.length >= maxQueue) return { outcome: 'not_sent' };
      if (!(await admit(timeoutMs))) return report({ outcome: 'not_sent' });
    } else active++;
    try {
      const remainingMs = arrived + timeoutMs - clock.now();
      if (remainingMs <= 0) return report({ outcome: 'not_sent' });
      return report(await forward(endpoint, raw, remainingMs));
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };

  return http.createServer((request, response) => {
    void handle(request, response, relay).catch(() => {
      if (!response.headersSent) send(response, 500, { error: 'internal' });
      else response.destroy();
    });
  });
}

async function handle(
  request: IncomingMessage,
  response: ServerResponse,
  relay: (raw: unknown) => Promise<RelayOutcome>,
): Promise<void> {
  const path = (request.url ?? '/').split('?')[0];
  if (request.method === 'GET' && path === '/health')
    return send(response, 200, { status: 'ok' });
  if (request.method === 'POST' && path === RELAY_PATH) {
    const body = await readJson(request);
    if (body === undefined) return send(response, 400, { error: 'invalid' });
    return send(response, 200, await relay(body));
  }
  send(response, 404, { error: 'not found' });
}

/** Seconds from `Retry-After` (delta seconds or HTTP date), else undefined. */
export function retryAfterSeconds(
  value: string | string[] | undefined,
  nowMs = Date.now(),
): number | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === undefined) return undefined;
  if (/^\d{1,6}$/u.test(raw.trim())) return Number(raw.trim());
  const date = Date.parse(raw);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, Math.ceil((date - nowMs) / 1000));
}

function send(response: ServerResponse, status: number, value: unknown) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body),
  });
  response.end(body);
}

function readJson(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    request.on('data', (chunk: Buffer) => {
      if (done) return;
      size += chunk.length;
      if (size > RELAY_MAX_REQUEST_BYTES) {
        done = true;
        resolve(undefined);
        request.resume();
      } else chunks.push(chunk);
    });
    request.on('end', () => {
      if (done) return;
      done = true;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        resolve(undefined);
      }
    });
    request.on('error', () => {
      if (!done) resolve(undefined);
      done = true;
    });
  });
}
