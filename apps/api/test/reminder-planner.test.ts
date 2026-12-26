import {
  createDecipheriv,
  createECDH,
  hkdfSync,
  randomUUID,
} from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { OnlineMutationRequest } from '@dream-stream/contracts';
import {
  PLANNER_TICK_MS,
  ReminderPlanner,
  deliveryFinish,
  pushTtl,
  type PlannerScheduler,
} from '../src/push/planner.js';
import { PushSender } from '../src/push/push-sender.js';
import type { PushRelay } from '../src/push/relay-client.js';
import type { RelayOutcome, RelayRequest } from '../src/push/relay-contract.js';
import { generateVapidKeys } from '../src/push/web-push-crypto.js';
import { origin } from './agent-fixture.js';
import { sharingFixture, type Member } from './sharing-fixture.js';

/**
 * #262 / ADR-33 §4: the planner with an injected fake clock, scheduler and
 * relay – no sleeps, no network. Real SQLite file and real API writes.
 */

const T = (iso: string) => Date.parse(iso);
const DUE_AT = '2026-11-20T10:00:00Z';
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/device';

class FakeRelay implements PushRelay {
  readonly requests: RelayRequest[] = [];
  readonly outcomes: RelayOutcome[] = [];
  send(request: RelayRequest): Promise<RelayOutcome> {
    this.requests.push(request);
    return Promise.resolve(
      this.outcomes.shift() ?? { outcome: 'accepted', status: 201 },
    );
  }
}

class FakeScheduler implements PlannerScheduler {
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
  fire() {
    const timer = this.timers.shift();
    if (!timer) throw new Error('no timer');
    timer.callback();
    return timer.delayMs;
  }
}

interface Device {
  readonly endpoint: string;
  readonly ecdh: ReturnType<typeof createECDH>;
  readonly auth: Buffer;
}

function decrypt(body: string, device: Device): Record<string, unknown> {
  const raw = Buffer.from(body, 'base64url');
  const salt = raw.subarray(0, 16);
  const asPublic = raw.subarray(21, 86);
  const secret = device.ecdh.computeSecret(asPublic);
  const ikm = Buffer.from(
    hkdfSync(
      'sha256',
      secret,
      device.auth,
      Buffer.concat([
        Buffer.from('WebPush: info\0'),
        device.ecdh.getPublicKey(),
        asPublic,
      ]),
      32,
    ),
  );
  const key = (info: string, length: number) =>
    Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from(info), length));
  const record = raw.subarray(86);
  const decipher = createDecipheriv(
    'aes-128-gcm',
    key('Content-Encoding: aes128gcm\0', 16),
    key('Content-Encoding: nonce\0', 12),
  );
  decipher.setAuthTag(record.subarray(record.length - 16));
  const plain = Buffer.concat([
    decipher.update(record.subarray(0, record.length - 16)),
    decipher.final(),
  ]);
  return JSON.parse(plain.subarray(0, plain.length - 1).toString()) as Record<
    string,
    unknown
  >;
}

function setup() {
  const f = sharingFixture();
  let nowMs = T('2026-11-20T09:00:00Z');
  f.setNow(new Date(nowMs));
  const relay = new FakeRelay();
  const sender = new PushSender(relay, generateVapidKeys(), origin);
  const scheduler = new FakeScheduler();
  const clock = { now: () => nowMs };
  const planner = () =>
    new ReminderPlanner({
      store: f.storage.reminders,
      sender,
      clock,
      scheduler,
    });
  const at = (iso: string) => {
    nowMs = T(iso);
    f.setNow(new Date(nowMs));
  };
  const subscribe = async (member: Member, name: string): Promise<Device> => {
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    const auth = Buffer.alloc(16, name.length);
    const endpoint = `${ENDPOINT}-${name}`;
    const response = await f.app.inject({
      method: 'PUT',
      url: '/v1/account/push-subscriptions',
      headers: member.headers,
      payload: {
        endpoint,
        keys: {
          p256dh: ecdh.getPublicKey().toString('base64url'),
          auth: auth.toString('base64url'),
        },
        zone: 'Europe/Berlin',
      },
    });
    expect(response.statusCode, response.body).toBe(200);
    return { endpoint, ecdh, auth };
  };
  const write = async (
    member: Member,
    streamId: string,
    command: OnlineMutationRequest['command'],
  ) => {
    const page = await member.read(streamId);
    const response = await member.mutate(streamId, page.precondition, command);
    expect(response.statusCode, response.body).toBe(200);
  };
  const item = async (
    member: Member,
    streamId: string,
    content: Record<string, unknown>,
  ) => {
    await write(member, streamId, {
      kind: 'create',
      type: 'item',
      content: { text: 'Zahnarzt', checked: false, ...content },
    });
    return (await member.read(streamId)).entries.at(-1)!.entryId;
  };
  const edit = (
    member: Member,
    streamId: string,
    entryId: string,
    content: Record<string, unknown>,
  ) =>
    write(member, streamId, {
      kind: 'edit',
      entryId,
      type: 'item',
      content: { text: 'Zahnarzt', checked: false, ...content },
    });
  const setPersonal = async (
    member: Member,
    streamId: string,
    entryId: string,
    before: { value: number; unit: string },
  ) => {
    const response = await f.app.inject({
      method: 'PUT',
      url: `/v1/streams/${streamId}/entries/${entryId}/personal-reminder`,
      headers: member.headers,
      payload: { before, zone: 'Europe/Berlin' },
    });
    expect(response.statusCode, response.body).toBe(200);
  };
  const deliveries = () =>
    f
      .raw()
      .prepare(
        'SELECT kind, status, attempts, next_attempt_at, http_status, recipient_user_id FROM reminder_deliveries ORDER BY claimed_at, rowid',
      )
      .all() as {
      kind: string;
      status: string;
      attempts: number;
      next_attempt_at: string | null;
      http_status: number | null;
      recipient_user_id: string;
    }[];
  const subscriptions = () =>
    f
      .raw()
      .prepare(
        'SELECT endpoint, failure_count FROM push_subscriptions ORDER BY endpoint',
      )
      .all() as { endpoint: string; failure_count: number }[];
  const shared = { due: { at: DUE_AT, zone: 'Europe/Berlin' } };
  const sharedRemind = (value = 0, unit = 'minutes') => ({
    ...shared,
    remind: { before: { value, unit }, zone: 'Europe/Berlin' },
  });
  return {
    ...f,
    relay,
    scheduler,
    planner,
    at,
    subscribe,
    item,
    edit,
    write,
    setPersonal,
    deliveries,
    subscriptions,
    shared,
    sharedRemind,
  };
}

describe('pushTtl and outcome mapping (ADR-33 §4)', () => {
  it('keeps TTL an integer that shrinks with lateness', () => {
    const fire = T(DUE_AT);
    expect(pushTtl(fire, fire)).toBe(3600);
    expect(pushTtl(fire + 400, fire)).toBe(3599);
    expect(pushTtl(fire + 50 * 60_000, fire)).toBe(600);
    expect(pushTtl(fire + 59.5 * 60_000, fire)).toBe(60);
    expect(pushTtl(fire - 5_000, fire)).toBe(3600);
  });

  it('maps every relay outcome', () => {
    const fire = T(DUE_AT);
    const now = fire + 60_000;
    expect(
      deliveryFinish({ outcome: 'accepted', status: 201 }, 1, now, fire),
    ).toEqual({
      status: 'sent',
      httpStatus: 201,
    });
    for (const status of [404, 410])
      expect(
        deliveryFinish({ outcome: 'rejected', status }, 1, now, fire),
      ).toEqual({
        status: 'gone',
        httpStatus: status,
      });
    for (const outcome of [
      { outcome: 'not_sent' },
      { outcome: 'rejected', status: 429 },
      { outcome: 'rejected', status: 503 },
    ] as RelayOutcome[])
      expect(deliveryFinish(outcome, 1, now, fire)).toMatchObject({
        status: 'retry',
        nextAttemptAt: new Date(now + 30_000).toISOString(),
      });
    expect(
      deliveryFinish(
        { outcome: 'rejected', status: 429, retryAfter: 120 },
        2,
        now,
        fire,
      ),
    ).toMatchObject({ nextAttemptAt: new Date(now + 120_000).toISOString() });
    expect(
      deliveryFinish(
        { outcome: 'rejected', status: 503, retryAfter: 9_999 },
        1,
        now,
        fire,
      ),
    ).toMatchObject({ nextAttemptAt: new Date(now + 600_000).toISOString() });
    expect(deliveryFinish({ outcome: 'not_sent' }, 3, now, fire)).toMatchObject(
      {
        status: 'failed',
      },
    );
    // The window closes: no retry past fire_at + 60 min.
    expect(
      deliveryFinish({ outcome: 'not_sent' }, 1, fire + 59.8 * 60_000, fire),
    ).toMatchObject({ status: 'failed' });
    for (const status of [301, 302, 400, 401, 403, 413])
      expect(
        deliveryFinish({ outcome: 'rejected', status }, 1, now, fire),
      ).toEqual({
        status: 'failed',
        httpStatus: status,
        countsAgainstSubscription: true,
      });
    expect(deliveryFinish({ outcome: 'rejected' }, 1, now, fire)).toEqual({
      status: 'failed',
      httpStatus: null,
      countsAgainstSubscription: false,
    });
    expect(deliveryFinish({ outcome: 'unknown' }, 1, now, fire)).toEqual({
      status: 'unknown',
    });
  });
});

describe('ReminderPlanner', () => {
  it('sends a shared reminder once per current member device, encrypted with the current text', async () => {
    const f = setup();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    // #352 (ADR-39 §5): German account language, matching the pre-#352 default.
    f.raw()
      .prepare('UPDATE users SET language = ? WHERE id IN (?, ?)')
      .run('de', anna.accountId, ben.accountId);
    const streamId = await f.share(anna, ben, 'Familie');
    const annaPhone = await f.subscribe(anna, 'anna');
    const benPhone = await f.subscribe(ben, 'ben');
    const id = await f.item(anna, streamId, {
      text: 'Zahnarzt\u202e Termin',
      ...f.sharedRemind(30, 'minutes'),
    });
    f.at('2026-11-20T09:29:50Z');
    await f.planner().tick();
    expect(f.relay.requests).toHaveLength(0);
    f.at('2026-11-20T09:30:10Z');
    await f.planner().tick();
    expect(f.relay.requests).toHaveLength(2);
    const byEndpoint = new Map(f.relay.requests.map((r) => [r.endpoint, r]));
    for (const device of [annaPhone, benPhone]) {
      const request = byEndpoint.get(device.endpoint)!;
      expect(request.ttl).toBe(3590);
      expect(request.urgency).toBe('high');
      expect(request.topic).toMatch(/^[A-Za-z0-9_-]{32}$/u);
      expect(request.body).not.toContain('Zahnarzt');
      const payload = decrypt(request.body, device) as {
        notification: Record<string, unknown> & {
          data: {
            onActionClick: { default: { url: string; operation: string } };
          };
        };
      };
      expect(payload.notification).toMatchObject({
        title: 'Familie',
        body: 'Zahnarzt Termin – fällig Fr 20.11., 11:00 Uhr',
        tag: `dsl-entry-${id}`,
        data: {
          streamId,
          entryId: id,
          onActionClick: {
            default: {
              operation: 'focusLastFocusedOrOpen',
              url: `/?open-stream=${streamId}&open-entry=${id}`,
            },
          },
        },
      });
    }
    // Same occasion, later ticks and a restarted planner: never again.
    f.at('2026-11-20T09:30:40Z');
    await f.planner().tick();
    await f.planner().tick();
    expect(f.relay.requests).toHaveLength(2);
    expect(f.deliveries().map((d) => d.status)).toEqual(['sent', 'sent']);
  });

  it('sends English reminder texts for an account without a chosen language (#352, ADR-39 §5)', async () => {
    const f = setup();
    const anna = await f.member('anna');
    const annaPhone = await f.subscribe(anna, 'anna');
    await f.item(anna, anna.defaultId, {
      text: '**Dentist** [appointment](https://x.example/a)',
      ...f.sharedRemind(30, 'minutes'),
    });
    f.at('2026-11-20T09:30:10Z');
    await f.planner().tick();
    expect(f.relay.requests).toHaveLength(1);
    const payload = decrypt(f.relay.requests[0]!.body, annaPhone) as {
      notification: { body: string; title: string };
    };
    expect(payload.notification).toMatchObject({
      title: 'Standardstream',
      body: 'Dentist appointment – due Fri 20 Nov, 11:00',
    });
  });

  it('never notifies for checked, deleted, deleted-stream or resting reminders', async () => {
    const f = setup();
    const anna = await f.member('anna');
    await f.subscribe(anna, 'anna');
    const checked = await f.item(anna, anna.defaultId, {
      checked: true,
      ...f.sharedRemind(),
    });
    const deleted = await f.item(anna, anna.defaultId, f.sharedRemind());
    const page = await anna.read(anna.defaultId);
    await anna.mutate(anna.defaultId, page.precondition, {
      kind: 'delete',
      entryId: deleted,
    });
    const resting = await f.item(anna, anna.defaultId, f.shared);
    await f.setPersonal(anna, anna.defaultId, resting, {
      value: 0,
      unit: 'minutes',
    });
    await f.edit(anna, anna.defaultId, resting, {});
    const other = await anna.createStream('Weg');
    await f.item(anna, other, f.sharedRemind());
    await anna.deleteStream(other);
    f.at('2026-11-20T10:00:05Z');
    await f.planner().tick();
    expect(f.relay.requests).toHaveLength(0);
    expect(f.deliveries()).toEqual([]);
    expect(checked).toBeTruthy();
  });

  it('catches up less than an hour late, drops older occasions', async () => {
    const f = setup();
    const anna = await f.member('anna');
    await f.subscribe(anna, 'anna');
    await f.item(anna, anna.defaultId, f.sharedRemind());
    f.at('2026-11-20T11:01:00Z');
    await f.planner().tick();
    expect(f.relay.requests).toHaveLength(0);
    const second = setup();
    const ben = await second.member('ben');
    await second.subscribe(ben, 'ben');
    await second.item(ben, ben.defaultId, second.sharedRemind());
    second.at('2026-11-20T10:59:00Z');
    await second.planner().tick();
    expect(second.relay.requests).toHaveLength(1);
    expect(second.relay.requests[0]!.ttl).toBe(60);
  });

  it('never sends retroactively; a changed due or span plans anew', async () => {
    const f = setup();
    const anna = await f.member('anna');
    await f.subscribe(anna, 'anna');
    // Saved after its fire time: nothing.
    f.at('2026-11-20T10:00:30Z');
    const late = await f.item(anna, anna.defaultId, f.sharedRemind());
    f.at('2026-11-20T10:01:00Z');
    await f.planner().tick();
    expect(f.relay.requests).toHaveLength(0);
    // Moving the due re-arms for the new fire time.
    await f.edit(anna, anna.defaultId, late, {
      due: { at: '2026-11-20T10:05:00Z', zone: 'Europe/Berlin' },
      remind: { before: { value: 0, unit: 'minutes' }, zone: 'Europe/Berlin' },
    });
    f.at('2026-11-20T10:05:00Z');
    await f.planner().tick();
    expect(f.relay.requests).toHaveLength(1);
    // A personal reminder set after its fire time stays silent too.
    const second = await f.item(anna, anna.defaultId, f.shared);
    await f.setPersonal(anna, anna.defaultId, second, {
      value: 10,
      unit: 'minutes',
    });
    await f.planner().tick();
    expect(f.relay.requests).toHaveLength(1);
  });

  it('sends personal reminders to their owner only, and only while a member', async () => {
    const f = setup();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const streamId = await f.share(anna, ben);
    const annaPhone = await f.subscribe(anna, 'anna');
    await f.subscribe(ben, 'ben');
    const id = await f.item(anna, streamId, f.shared);
    await f.setPersonal(anna, streamId, id, { value: 1, unit: 'hours' });
    await f.setPersonal(ben, streamId, id, { value: 2, unit: 'hours' });
    expect((await anna.removeMember(streamId, 'ben')).statusCode).toBe(204);
    f.at('2026-11-20T08:00:00Z');
    await f.planner().tick();
    f.at('2026-11-20T09:00:00Z');
    await f.planner().tick();
    expect(f.relay.requests.map((r) => r.endpoint)).toEqual([
      annaPhone.endpoint,
    ]);
    expect(f.deliveries()).toMatchObject([
      { kind: 'personal', status: 'sent' },
    ]);
  });

  it('a removed member gets no shared reminder', async () => {
    const f = setup();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const streamId = await f.share(anna, ben);
    await f.subscribe(anna, 'anna');
    await f.subscribe(ben, 'ben');
    await f.item(anna, streamId, f.sharedRemind());
    await ben.leave(streamId);
    f.at('2026-11-20T10:00:00Z');
    await f.planner().tick();
    expect(f.relay.requests).toHaveLength(1);
    expect(f.relay.requests[0]!.endpoint).toBe(`${ENDPOINT}-anna`);
  });

  it('deletes the device on 404/410', async () => {
    const f = setup();
    const anna = await f.member('anna');
    await f.subscribe(anna, 'anna');
    await f.item(anna, anna.defaultId, f.sharedRemind());
    f.relay.outcomes.push({ outcome: 'rejected', status: 410 });
    f.at('2026-11-20T10:00:00Z');
    await f.planner().tick();
    expect(f.deliveries()).toMatchObject([
      { status: 'gone', http_status: 410 },
    ]);
    expect(f.subscriptions()).toEqual([]);
  });

  it('retries not_sent and 429/5xx via next_attempt_at, at most three attempts, re-encrypting each time', async () => {
    const f = setup();
    const anna = await f.member('anna');
    await f.subscribe(anna, 'anna');
    await f.item(anna, anna.defaultId, f.sharedRemind());
    f.relay.outcomes.push(
      { outcome: 'not_sent' },
      { outcome: 'rejected', status: 429, retryAfter: 90 },
      { outcome: 'rejected', status: 503 },
    );
    f.at('2026-11-20T10:00:00Z');
    await f.planner().tick();
    expect(f.deliveries()).toMatchObject([
      {
        status: 'retry',
        attempts: 1,
        next_attempt_at: '2026-11-20T10:00:30.000Z',
      },
    ]);
    f.at('2026-11-20T10:00:29Z');
    await f.planner().tick();
    expect(f.relay.requests).toHaveLength(1);
    f.at('2026-11-20T10:00:30Z');
    await f.planner().tick();
    expect(f.deliveries()).toMatchObject([
      {
        status: 'retry',
        attempts: 2,
        next_attempt_at: '2026-11-20T10:02:00.000Z',
      },
    ]);
    f.at('2026-11-20T10:02:00Z');
    await f.planner().tick();
    expect(f.deliveries()).toMatchObject([
      { status: 'failed', attempts: 3, http_status: 503 },
    ]);
    f.at('2026-11-20T10:30:00Z');
    await f.planner().tick();
    expect(f.relay.requests).toHaveLength(3);
    const bodies = new Set(f.relay.requests.map((r) => r.body));
    expect(bodies.size).toBe(3);
    expect(f.relay.requests.map((r) => r.ttl)).toEqual([3600, 3570, 3480]);
    // Transient failures never count against the device.
    expect(f.subscriptions()).toMatchObject([{ failure_count: 0 }]);
  });

  it('fails 3xx/4xx without retry and drops the device after three in a row; relay refusals never count', async () => {
    const f = setup();
    const anna = await f.member('anna');
    await f.subscribe(anna, 'anna');
    const due = (minute: number) => ({
      due: { at: `2026-11-20T10:0${minute}:00Z`, zone: 'Europe/Berlin' },
      remind: { before: { value: 0, unit: 'minutes' }, zone: 'Europe/Berlin' },
    });
    for (let minute = 0; minute < 7; minute++)
      await f.item(anna, anna.defaultId, due(minute));
    f.relay.outcomes.push(
      { outcome: 'rejected' },
      { outcome: 'rejected' },
      { outcome: 'rejected' },
      { outcome: 'unknown' },
      { outcome: 'rejected', status: 302 },
      { outcome: 'rejected', status: 403 },
      { outcome: 'rejected', status: 400 },
    );
    for (let minute = 0; minute < 6; minute++) {
      f.at(`2026-11-20T10:0${minute}:00Z`);
      await f.planner().tick();
    }
    // Three relay refusals and an unknown never count; 302 and 403 do.
    expect(f.subscriptions()).toMatchObject([{ failure_count: 2 }]);
    expect(f.deliveries().map((d) => d.status)).toEqual([
      'failed',
      'failed',
      'failed',
      'unknown',
      'failed',
      'failed',
    ]);
    f.at('2026-11-20T10:06:00Z');
    await f.planner().tick();
    expect(f.subscriptions()).toEqual([]);
    // Nothing was retried.
    f.at('2026-11-20T10:30:00Z');
    await f.planner().tick();
    expect(f.relay.requests).toHaveLength(7);
  });

  it.each([
    ['logout', 'logout'],
    ['removal from the stream', 'remove'],
    ['checking the item', 'check'],
    ['moving the device to another account', 'move'],
    ['deleting the personal reminder', 'personal'],
  ] as const)(
    'sends nothing more after %s between a failed attempt and its retry',
    async (_name, change) => {
      const f = setup();
      const anna = await f.member('anna');
      const ben = await f.member('ben');
      const streamId = await f.share(anna, ben);
      const benPhone = await f.subscribe(ben, 'ben');
      const id = await f.item(anna, streamId, f.sharedRemind());
      if (change === 'personal') {
        await f.edit(anna, streamId, id, f.shared);
        await f.setPersonal(ben, streamId, id, { value: 0, unit: 'minutes' });
      }
      f.relay.outcomes.push({ outcome: 'not_sent' });
      f.at('2026-11-20T10:00:00Z');
      await f.planner().tick();
      expect(f.deliveries()).toMatchObject([{ status: 'retry' }]);
      if (change === 'logout')
        expect((await ben.logout()).statusCode).toBe(200);
      if (change === 'remove')
        expect((await anna.removeMember(streamId, 'ben')).statusCode).toBe(204);
      if (change === 'check')
        await f.edit(anna, streamId, id, {
          checked: true,
          ...f.sharedRemind(),
        });
      if (change === 'personal')
        expect(
          (
            await f.app.inject({
              method: 'DELETE',
              url: `/v1/streams/${streamId}/entries/${id}/personal-reminder`,
              headers: ben.headers,
            })
          ).statusCode,
        ).toBe(204);
      if (change === 'move') {
        const carl = await f.member('carl');
        const moved = await f.app.inject({
          method: 'PUT',
          url: '/v1/account/push-subscriptions',
          headers: carl.headers,
          payload: {
            endpoint: benPhone.endpoint,
            keys: {
              p256dh: benPhone.ecdh.getPublicKey().toString('base64url'),
              auth: benPhone.auth.toString('base64url'),
            },
            zone: 'Europe/Berlin',
          },
        });
        expect(moved.statusCode).toBe(200);
      }
      f.at('2026-11-20T10:00:30Z');
      await f.planner().tick();
      expect(f.relay.requests).toHaveLength(1);
      expect(f.deliveries()).toMatchObject([{ status: 'cancelled' }]);
    },
  );

  it('drops a retry that is picked up more than an hour after its fire time', async () => {
    const f = setup();
    const anna = await f.member('anna');
    await f.subscribe(anna, 'anna');
    await f.item(anna, anna.defaultId, f.sharedRemind());
    f.relay.outcomes.push({ outcome: 'not_sent' });
    f.at('2026-11-20T10:00:00Z');
    await f.planner().tick();
    expect(f.deliveries()).toMatchObject([
      { status: 'retry', next_attempt_at: '2026-11-20T10:00:30.000Z' },
    ]);
    // Downtime: the next tick only runs two hours later.
    f.at('2026-11-20T12:00:00Z');
    await f.planner().tick();
    expect(f.relay.requests).toHaveLength(1);
    expect(f.deliveries()).toMatchObject([
      { status: 'cancelled', attempts: 1, next_attempt_at: null },
    ]);
  });

  it('rechecks every queued delivery right before sending it', async () => {
    const f = setup();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const stream = await f.share(anna, ben);
    await f.subscribe(ben, 'ben');
    for (let index = 0; index < 5; index++)
      await f.item(anna, stream, f.sharedRemind());
    // The relay holds every request until released.
    const releases: (() => void)[] = [];
    f.relay.send = (request) => {
      f.relay.requests.push(request);
      return new Promise((resolve) =>
        releases.push(() => resolve({ outcome: 'accepted', status: 201 })),
      );
    };
    f.at('2026-11-20T10:00:00Z');
    const ticking = f.planner().tick();
    // SEND_CONCURRENCY: four in flight, the fifth waits in the queue.
    expect(f.relay.requests).toHaveLength(4);
    f.at('2026-11-20T10:01:00Z');
    expect((await anna.removeMember(stream, 'ben')).statusCode).toBe(204);
    // From now on the relay answers at once (a wrong send must not hang).
    f.relay.send = (request) => {
      f.relay.requests.push(request);
      return Promise.resolve({ outcome: 'accepted', status: 201 });
    };
    for (const release of releases.splice(0)) release();
    await ticking;
    expect(f.relay.requests).toHaveLength(4);
    expect(f.deliveries().map((row) => row.status)).toEqual([
      'sent',
      'sent',
      'sent',
      'sent',
      'cancelled',
    ]);
  });

  const archive = async (
    f: ReturnType<typeof setup>,
    member: Member,
    streamId: string,
    archived = true,
  ) => {
    const response = await f.app.inject({
      method: 'PUT',
      url: `/v1/archived-streams/${streamId}`,
      headers: member.headers,
      payload: { archived },
    });
    expect(response.statusCode, response.body).toBe(200);
  };

  it('mutes shared and personal reminders for the archiving account only (ADR-40 §3)', async () => {
    const f = setup();
    const anna = await f.member('anna');
    const ben = await f.member('ben');
    const streamId = await f.share(anna, ben);
    const annaPhone = await f.subscribe(anna, 'anna');
    await f.subscribe(ben, 'ben');
    await f.item(anna, streamId, f.sharedRemind());
    const own = await f.item(anna, streamId, f.shared);
    await f.setPersonal(ben, streamId, own, { value: 0, unit: 'minutes' });
    await archive(f, ben, streamId);
    f.at('2026-11-20T10:00:00Z');
    await f.planner().tick();
    expect(f.relay.requests.map((r) => r.endpoint)).toEqual([
      annaPhone.endpoint,
    ]);
    expect(f.deliveries()).toMatchObject([
      { kind: 'shared', recipient_user_id: anna.accountId },
    ]);
    // The stored personal reminder is kept for a later restore.
    expect(
      f.raw().prepare('SELECT COUNT(*) FROM personal_reminders').pluck().get(),
    ).toBe(1);
  });

  it('cancels a queued delivery when the stream is archived before sending (ADR-40 §3)', async () => {
    const f = setup();
    const anna = await f.member('anna');
    await f.subscribe(anna, 'anna');
    const streamId = await anna.createStream('Einkauf');
    for (let index = 0; index < 5; index++)
      await f.item(anna, streamId, f.sharedRemind());
    const releases: (() => void)[] = [];
    f.relay.send = (request) => {
      f.relay.requests.push(request);
      return new Promise((resolve) =>
        releases.push(() => resolve({ outcome: 'accepted', status: 201 })),
      );
    };
    f.at('2026-11-20T10:00:00Z');
    const ticking = f.planner().tick();
    expect(f.relay.requests).toHaveLength(4);
    await archive(f, anna, streamId);
    f.relay.send = (request) => {
      f.relay.requests.push(request);
      return Promise.resolve({ outcome: 'accepted', status: 201 });
    };
    for (const release of releases.splice(0)) release();
    await ticking;
    expect(f.relay.requests).toHaveLength(4);
    expect(f.deliveries().map((row) => row.status)).toEqual([
      'sent',
      'sent',
      'sent',
      'sent',
      'cancelled',
    ]);
  });

  it('cancels a retry after archiving and delivers later reminders again once restored (ADR-40 §3)', async () => {
    const f = setup();
    const anna = await f.member('anna');
    await f.subscribe(anna, 'anna');
    const streamId = await anna.createStream('Einkauf');
    await f.item(anna, streamId, f.sharedRemind());
    f.relay.outcomes.push({ outcome: 'not_sent' });
    f.at('2026-11-20T10:00:00Z');
    await f.planner().tick();
    expect(f.deliveries()).toMatchObject([{ status: 'retry' }]);
    await archive(f, anna, streamId);
    f.at('2026-11-20T10:00:30Z');
    await f.planner().tick();
    expect(f.relay.requests).toHaveLength(1);
    expect(f.deliveries()).toMatchObject([{ status: 'cancelled' }]);

    await archive(f, anna, streamId, false);
    await f.item(anna, streamId, {
      due: { at: '2026-11-20T11:00:00Z', zone: 'Europe/Berlin' },
      remind: {
        before: { value: 0, unit: 'minutes' },
        zone: 'Europe/Berlin',
      },
    });
    f.at('2026-11-20T11:00:00Z');
    await f.planner().tick();
    expect(f.relay.requests).toHaveLength(2);
    expect(f.deliveries().map((row) => row.status)).toEqual([
      'cancelled',
      'sent',
    ]);
  });

  it('runs as a non-overlapping setTimeout chain: first tick at once, then every 30 s', async () => {
    const f = setup();
    const anna = await f.member('anna');
    await f.subscribe(anna, 'anna');
    await f.item(anna, anna.defaultId, f.sharedRemind());
    const planner = f.planner();
    planner.start();
    planner.start();
    expect(f.scheduler.timers.map((t) => t.delayMs)).toEqual([0]);
    f.at('2026-11-20T10:00:00Z');
    expect(f.scheduler.fire()).toBe(0);
    // The next tick is only scheduled once this one has finished.
    expect(f.scheduler.timers).toHaveLength(0);
    await planner.stop();
    expect(f.relay.requests).toHaveLength(1);
    expect(f.scheduler.timers).toHaveLength(0);
    const again = f.planner();
    again.start();
    f.scheduler.fire();
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(f.scheduler.timers.map((t) => t.delayMs)).toEqual([PLANNER_TICK_MS]);
    await again.stop();
    expect(f.scheduler.timers).toHaveLength(0);
    expect(randomUUID()).toBeTruthy();
  });
});
