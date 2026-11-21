import http, { type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createPushRelayServer,
  retryAfterSeconds,
  type PushRelayDependencies,
  type RelayLogLine,
  type RelayScheduler,
} from '../src/push-relay/relay-server.js';
import { httpPushRelay } from '../src/push/relay-client.js';
import type { RelayRequest } from '../src/push/relay-contract.js';

/**
 * #262 / ADR-33 §6: the push relay against a local test push service. Only
 * these tests inject a looser allowlist and the loopback address; the
 * production defaults are tested unchanged.
 */

const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0))
    await new Promise((resolve) => {
      server.closeAllConnections();
      server.close(resolve);
    });
});

const listen = async (server: Server) => {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
};

interface Received {
  readonly method: string | undefined;
  readonly url: string | undefined;
  readonly headers: IncomingHttpHeaders;
  readonly body: Buffer;
}

async function pushService(
  answer: (request: Received, response: http.ServerResponse) => void,
) {
  const received: Received[] = [];
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const entry = {
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: Buffer.concat(chunks),
      };
      received.push(entry);
      answer(entry, response);
    });
  });
  const port = await listen(server);
  return { received, base: `http://127.0.0.1:${port}` };
}

/** Test allowlist: exactly the local push service path shape. */
const testDeps = (
  base: string,
  extra: Partial<PushRelayDependencies> = {},
): PushRelayDependencies => ({
  allowEndpoint: (raw) =>
    raw.startsWith(`${base}/push/`) &&
    /^\/push\/[a-z0-9]+$/u.test(new URL(raw).pathname)
      ? raw
      : null,
  isAllowedAddress: (address) => address === '127.0.0.1',
  log: () => undefined,
  ...extra,
});

const JWT = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.eyJhdWQiOiJ4In0.c2lnbmF0dXJl';
const request = (endpoint: string, extra: Partial<RelayRequest> = {}) => ({
  endpoint,
  ttl: 3600,
  urgency: 'high' as const,
  topic: 'abcdefghijklmnopqrstuvwxyzABCDEF',
  authorization: `vapid t=${JWT}, k=${'B'.repeat(87)}`,
  body: Buffer.from('ciphertext').toString('base64url'),
  ...extra,
});

async function relayTo(deps: PushRelayDependencies) {
  const port = await listen(createPushRelayServer(deps));
  const origin = `http://127.0.0.1:${port}`;
  const post = async (body: unknown) => {
    const response = await fetch(`${origin}/v1/relay/push`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    return {
      status: response.status,
      json: (await response.json()) as unknown,
    };
  };
  return { origin, post };
}

/** Fake timers: the deadline is driven by the test, never by sleeping. */
class FakeScheduler implements RelayScheduler {
  readonly timers: { callback: () => void; delayMs: number; id: number }[] = [];
  private next = 0;
  setTimeout(callback: () => void, delayMs: number) {
    const id = ++this.next;
    this.timers.push({ callback, delayMs, id });
    return id;
  }
  clearTimeout(handle: unknown) {
    const index = this.timers.findIndex((timer) => timer.id === handle);
    if (index >= 0) this.timers.splice(index, 1);
  }
  fire(index: number) {
    const [timer] = this.timers.splice(index, 1);
    if (!timer) throw new Error('no timer');
    timer.callback();
  }
}

describe('push relay service', () => {
  it('forwards only checked fields as its own headers and reports accepted', async () => {
    const service = await pushService((_r, response) => {
      response.writeHead(201).end();
    });
    const lines: RelayLogLine[] = [];
    const relay = await relayTo(
      testDeps(service.base, { log: (line) => lines.push(line) }),
    );
    const answer = await relay.post(request(`${service.base}/push/device1`));
    expect(answer).toEqual({
      status: 200,
      json: { outcome: 'accepted', status: 201 },
    });
    const [sent] = service.received;
    expect(sent!.method).toBe('POST');
    expect(sent!.url).toBe('/push/device1');
    expect(sent!.headers).toMatchObject({
      ttl: '3600',
      urgency: 'high',
      topic: 'abcdefghijklmnopqrstuvwxyzABCDEF',
      authorization: `vapid t=${JWT}, k=${'B'.repeat(87)}`,
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
    });
    expect(sent!.body.toString()).toBe('ciphertext');
    // Logs: outcome, status, host and duration only.
    expect(lines).toHaveLength(1);
    expect(Object.keys(lines[0]!).sort()).toEqual([
      'durationMs',
      'host',
      'outcome',
      'status',
    ]);
    expect(JSON.stringify(lines)).not.toContain('device1');
    expect(JSON.stringify(lines)).not.toContain(JWT);
    expect(JSON.stringify(lines)).not.toContain('Y2lwaGVy');
  });

  it('rejects malformed requests itself, without status and without sending', async () => {
    const service = await pushService((_r, response) =>
      response.writeHead(201).end(),
    );
    const relay = await relayTo(testDeps(service.base));
    const endpoint = `${service.base}/push/device1`;
    for (const bad of [
      request(endpoint, { ttl: 59 }),
      request(endpoint, { ttl: 3601 }),
      request(endpoint, { ttl: 60.5 }),
      request(endpoint, { urgency: 'urgent' as never }),
      request(endpoint, { topic: 'x'.repeat(33) }),
      request(endpoint, { topic: 'bad topic' }),
      request(endpoint, { authorization: 'Bearer abc' }),
      request(endpoint, { authorization: `vapid t=${JWT}, k=short` }),
      request(endpoint, {
        authorization: `vapid t=${JWT}, k=${'B'.repeat(87)}\r\nX: 1`,
      }),
      request(endpoint, { body: Buffer.alloc(4097).toString('base64url') }),
      request(endpoint, { body: 'not base64!' }),
      { ...request(endpoint), headers: { 'x-extra': '1' } },
      request(`${service.base}/other/device1`),
      request('https://fcm.googleapis.com.evil.example/fcm/send/abc'),
    ])
      expect(
        (await relay.post(bad)).json,
        JSON.stringify(bad).slice(0, 80),
      ).toEqual({
        outcome: 'rejected',
      });
    expect((await relay.post('{not json')).status).toBe(400);
    expect((await relay.post('x'.repeat(9000))).status).toBe(400);
    expect(service.received).toHaveLength(0);
  });

  it('never follows redirects: 3xx is rejected with its status', async () => {
    const target = await pushService((_r, response) =>
      response.writeHead(201).end(),
    );
    const service = await pushService((_r, response) =>
      response
        .writeHead(307, { location: `${target.base}/push/elsewhere` })
        .end(),
    );
    const relay = await relayTo(testDeps(service.base));
    expect(
      (await relay.post(request(`${service.base}/push/device1`))).json,
    ).toEqual({
      outcome: 'rejected',
      status: 307,
    });
    expect(target.received).toHaveLength(0);
  });

  it('passes Retry-After of 429/503 and the status of other errors', async () => {
    let status = 429;
    const service = await pushService((_r, response) =>
      response
        .writeHead(status, { 'retry-after': '120' })
        .end('x'.repeat(10_000)),
    );
    const relay = await relayTo(testDeps(service.base));
    const endpoint = `${service.base}/push/device1`;
    expect((await relay.post(request(endpoint))).json).toEqual({
      outcome: 'rejected',
      status: 429,
      retryAfter: 120,
    });
    status = 410;
    expect((await relay.post(request(endpoint))).json).toEqual({
      outcome: 'rejected',
      status: 410,
    });
    expect(
      retryAfterSeconds(
        'Fri, 20 Nov 2026 10:02:00 GMT',
        Date.parse('2026-11-20T10:00:00Z'),
      ),
    ).toBe(120);
    expect(retryAfterSeconds('soon')).toBeUndefined();
  });

  it('refuses private addresses by the default policy and unreachable services as not_sent', async () => {
    const service = await pushService((_r, response) =>
      response.writeHead(201).end(),
    );
    // Allowlist passes, but the default address policy refuses loopback.
    const strict = await relayTo({
      allowEndpoint: (raw) => raw,
      log: () => undefined,
    });
    expect(
      (await strict.post(request(`${service.base}/push/device1`))).json,
    ).toEqual({
      outcome: 'rejected',
    });
    // A name resolving to loopback is refused by the lookup as well.
    expect(
      (
        await strict.post(
          request(
            `http://localhost:${new URL(service.base).port}/push/device1`,
          ),
        )
      ).json,
    ).toEqual({ outcome: 'rejected' });
    expect(service.received).toHaveLength(0);
    // Nothing listening: not_sent.
    const closed = http.createServer();
    const port = await listen(closed);
    await new Promise((resolve) => closed.close(resolve));
    servers.splice(servers.indexOf(closed), 1);
    const base = `http://127.0.0.1:${port}`;
    const relay = await relayTo(testDeps(base));
    expect((await relay.post(request(`${base}/push/device1`))).json).toEqual({
      outcome: 'not_sent',
    });
  });

  it('reports unknown when sent but unanswered within the deadline', async () => {
    const service = await pushService(() => {
      /* never answers */
    });
    const relay = await relayTo(testDeps(service.base, { timeoutMs: 300 }));
    expect(
      (await relay.post(request(`${service.base}/push/device1`))).json,
    ).toEqual({
      outcome: 'unknown',
    });
    expect(service.received).toHaveLength(1);
  });

  it('runs at most N sends at once and reports not_sent when the queue is full', async () => {
    const pending: http.ServerResponse[] = [];
    const service = await pushService((_r, response) => pending.push(response));
    const relay = await relayTo(
      testDeps(service.base, { maxConcurrent: 1, maxQueue: 1 }),
    );
    const endpoint = `${service.base}/push/device1`;
    const first = relay.post(request(endpoint));
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    const second = relay.post(request(endpoint));
    // Give the queued request time to arrive at the relay.
    await vi.waitFor(async () => {
      const third = await relay.post(request(endpoint));
      expect(third.json).toEqual({ outcome: 'not_sent' });
    });
    pending.shift()!.writeHead(201).end();
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    pending.shift()!.writeHead(201).end();
    expect((await first).json).toEqual({ outcome: 'accepted', status: 201 });
    expect((await second).json).toEqual({ outcome: 'accepted', status: 201 });
  });

  it('counts the queue wait toward the 10 s deadline', async () => {
    const pending: http.ServerResponse[] = [];
    const service = await pushService((_r, response) => pending.push(response));
    const scheduler = new FakeScheduler();
    let nowMs = 0;
    const relay = await relayTo(
      testDeps(service.base, {
        maxConcurrent: 1,
        scheduler,
        clock: { now: () => nowMs },
      }),
    );
    const endpoint = `${service.base}/push/device1`;
    const first = relay.post(request(endpoint));
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    expect(scheduler.timers.map((timer) => timer.delayMs)).toEqual([10_000]);
    // Queued behind the first: its 10 s run from arrival.
    nowMs = 4_000;
    const second = relay.post(request(endpoint));
    await vi.waitFor(() => expect(scheduler.timers).toHaveLength(2));
    expect(scheduler.timers[1]!.delayMs).toBe(10_000);
    nowMs = 14_000;
    scheduler.fire(1);
    expect((await second).json).toEqual({ outcome: 'not_sent' });
    // A later one gets only what is left of its 10 s once a slot frees up.
    const third = relay.post(request(endpoint));
    await vi.waitFor(() => expect(scheduler.timers).toHaveLength(2));
    nowMs = 21_000;
    pending.shift()!.writeHead(201).end();
    expect((await first).json).toEqual({ outcome: 'accepted', status: 201 });
    await vi.waitFor(() => {
      expect(pending).toHaveLength(1);
      expect(scheduler.timers.map((timer) => timer.delayMs)).toEqual([3_000]);
    });
    pending.shift()!.writeHead(201).end();
    expect((await third).json).toEqual({ outcome: 'accepted', status: 201 });
    expect(service.received).toHaveLength(2);
  });

  it('ends an answer body still trickling in at the deadline', async () => {
    let closed = false;
    const service = await pushService((_r, response) => {
      response.on('close', () => {
        closed = true;
      });
      response.writeHead(201);
      response.write('x');
      /* the body never ends */
    });
    const scheduler = new FakeScheduler();
    // Pair the fake deadline scheduler with a fixed clock: real elapsed
    // milliseconds must not change the exact scheduled-delay assertion.
    const relay = await relayTo(
      testDeps(service.base, { scheduler, clock: { now: () => 0 } }),
    );
    expect(
      (await relay.post(request(`${service.base}/push/device1`))).json,
    ).toEqual({ outcome: 'accepted', status: 201 });
    // The outcome is known, the deadline still bounds the body.
    expect(scheduler.timers.map((timer) => timer.delayMs)).toEqual([10_000]);
    expect(closed).toBe(false);
    scheduler.fire(0);
    await vi.waitFor(() => expect(closed).toBe(true));
  });

  it('keeps the production allowlist regardless of the environment', async () => {
    const service = await pushService((_r, response) =>
      response.writeHead(201).end(),
    );
    const previous = { ...process.env };
    process.env['DREAM_STREAM_PUSH_ALLOWLIST'] = service.base;
    process.env['DREAM_STREAM_PUSH_RELAY_ALLOW_PRIVATE'] = '1';
    try {
      const relay = await relayTo({ log: () => undefined });
      expect(
        (await relay.post(request(`${service.base}/push/device1`))).json,
      ).toEqual({
        outcome: 'rejected',
      });
      expect(service.received).toHaveLength(0);
    } finally {
      process.env = previous;
    }
  });

  it('answers health checks', async () => {
    const relay = await relayTo({ log: () => undefined });
    const health = await fetch(`${relay.origin}/health`);
    expect(await health.json()).toEqual({ status: 'ok' });
  });
});

describe('API → relay client', () => {
  it('maps the relay answer and its failures (ADR-33 §6)', async () => {
    let mode: 'ok' | 'error' | 'garbage' | 'hang' = 'ok';
    const server = http.createServer((_request, response) => {
      if (mode === 'ok')
        response.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            outcome: 'rejected',
            status: 503,
            retryAfter: 30,
          }),
        );
      else if (mode === 'error') response.writeHead(500).end('{}');
      else if (mode === 'garbage') response.writeHead(200).end('not json');
    });
    const port = await listen(server);
    const client = httpPushRelay(`http://127.0.0.1:${port}`, {
      timeoutMs: 300,
    });
    const body = request('https://fcm.googleapis.com/fcm/send/x');
    expect(await client.send(body)).toEqual({
      outcome: 'rejected',
      status: 503,
      retryAfter: 30,
    });
    mode = 'error';
    expect(await client.send(body)).toEqual({ outcome: 'rejected' });
    mode = 'garbage';
    expect(await client.send(body)).toEqual({ outcome: 'unknown' });
    mode = 'hang';
    expect(await client.send(body)).toEqual({ outcome: 'unknown' });
    const closed = http.createServer();
    const closedPort = await listen(closed);
    await new Promise((resolve) => closed.close(resolve));
    servers.splice(servers.indexOf(closed), 1);
    expect(
      await httpPushRelay(`http://127.0.0.1:${closedPort}`).send(body),
    ).toEqual({ outcome: 'not_sent' });
  });
});
