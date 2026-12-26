import { stripMarkdown } from '@dream-stream/contracts';
import {
  REMINDER_WINDOW_MS,
  type ClaimedDelivery,
  type DeliveryFinish,
  type NewDelivery,
} from '../storage/reminders.js';
import type { Storage } from '../storage/index.js';
import { reminderNotification } from './payload.js';
import type { PushSender } from './push-sender.js';
import type { RelayOutcome } from './relay-contract.js';

/**
 * ADR-33 §4: the reminder planner inside the single API writer. Every 30 s
 * (a `setTimeout` chain, never overlapping): read due occasions, claim them
 * per device in one short transaction (with the recheck), then send outside
 * any transaction and record each result in its own short write. Clock and
 * scheduler are injected; tests drive ticks and retries with fakes.
 */

export interface PlannerClock {
  now(): number;
}
export interface PlannerScheduler {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const PLANNER_TICK_MS = 30_000;
export { REMINDER_WINDOW_MS };
export const MAX_ATTEMPTS = 3;
export const RETRY_BASE_MS = 30_000;
export const RETRY_AFTER_CAP_MS = 10 * 60 * 1000;
export const SEND_CONCURRENCY = 4;
const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const DELIVERY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** `TTL = max(60, 3600 − ceil(lateness in s))`, always an integer. */
export function pushTtl(nowMs: number, fireAtMs: number): number {
  const lateness = Math.max(0, Math.ceil((nowMs - fireAtMs) / 1000));
  return Math.max(60, 3600 - lateness);
}

/** ADR-33 §4 step 4: relay outcome → delivery status and next attempt. */
export function deliveryFinish(
  outcome: RelayOutcome,
  attempts: number,
  nowMs: number,
  fireAtMs: number,
): DeliveryFinish {
  switch (outcome.outcome) {
    case 'accepted':
      return { status: 'sent', httpStatus: outcome.status };
    case 'unknown':
      return { status: 'unknown' };
    case 'not_sent':
      return retryOrFail(null, undefined, attempts, nowMs, fireAtMs);
    case 'rejected': {
      const status = outcome.status;
      if (status === undefined)
        return {
          status: 'failed',
          httpStatus: null,
          countsAgainstSubscription: false,
        };
      if (status === 404 || status === 410)
        return { status: 'gone', httpStatus: status };
      if (status === 429 || (status >= 500 && status <= 599))
        return retryOrFail(
          status,
          outcome.retryAfter,
          attempts,
          nowMs,
          fireAtMs,
        );
      return {
        status: 'failed',
        httpStatus: status,
        countsAgainstSubscription: true,
      };
    }
  }
}

function retryOrFail(
  httpStatus: number | null,
  retryAfterSeconds: number | undefined,
  attempts: number,
  nowMs: number,
  fireAtMs: number,
): DeliveryFinish {
  const backoff = RETRY_BASE_MS * 2 ** (attempts - 1);
  const requested =
    retryAfterSeconds === undefined
      ? 0
      : Math.min(retryAfterSeconds * 1000, RETRY_AFTER_CAP_MS);
  const next = nowMs + Math.max(requested, backoff);
  if (attempts >= MAX_ATTEMPTS || next >= fireAtMs + REMINDER_WINDOW_MS)
    return { status: 'failed', httpStatus, countsAgainstSubscription: false };
  return {
    status: 'retry',
    httpStatus,
    nextAttemptAt: new Date(next).toISOString(),
  };
}

export interface ReminderPlannerOptions {
  readonly store: Storage['reminders'];
  readonly sender: PushSender;
  readonly clock?: PlannerClock;
  readonly scheduler?: PlannerScheduler;
  readonly tickMs?: number;
  /** Errors of a tick: message-free (no entry data, no endpoints). */
  readonly onError?: (error: unknown) => void;
}

export class ReminderPlanner {
  private readonly store: Storage['reminders'];
  private readonly sender: PushSender;
  private readonly clock: PlannerClock;
  private readonly scheduler: PlannerScheduler;
  private readonly tickMs: number;
  private readonly onError: (error: unknown) => void;
  private timer: unknown = null;
  private stopped = true;
  private running: Promise<void> | null = null;
  private lastCleanupMs = Number.NEGATIVE_INFINITY;

  constructor(options: ReminderPlannerOptions) {
    this.store = options.store;
    this.sender = options.sender;
    this.clock = options.clock ?? { now: () => Date.now() };
    this.scheduler = options.scheduler ?? {
      setTimeout: (callback, delay) => {
        const handle = setTimeout(callback, delay);
        handle.unref();
        return handle;
      },
      clearTimeout: (handle) =>
        clearTimeout(handle as ReturnType<typeof setTimeout>),
    };
    this.tickMs = options.tickMs ?? PLANNER_TICK_MS;
    this.onError = options.onError ?? (() => undefined);
  }

  /** The first tick runs right away (picks up due retries after a restart). */
  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.schedule(0);
  }

  /** Stops the chain; resolves when a running tick has finished. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer !== null) this.scheduler.clearTimeout(this.timer);
    this.timer = null;
    await this.running;
  }

  private schedule(delayMs: number): void {
    if (this.stopped) return;
    this.timer = this.scheduler.setTimeout(() => {
      this.timer = null;
      this.running = this.tick()
        .catch((error: unknown) => this.onError(error))
        .finally(() => {
          this.running = null;
          this.schedule(this.tickMs);
        });
    }, delayMs);
  }

  /** One planner tick; exported for tests (driven by a fake clock). */
  async tick(): Promise<void> {
    const nowMs = this.clock.now();
    const now = new Date(nowMs).toISOString();
    if (nowMs - this.lastCleanupMs >= CLEANUP_INTERVAL_MS) {
      this.store.cleanUp(
        now,
        new Date(nowMs - DELIVERY_RETENTION_MS).toISOString(),
      );
      this.lastCleanupMs = nowMs;
    }
    // 1. Read: occasions in the window and their devices.
    const fresh: NewDelivery[] = [];
    for (const occasion of this.store.dueOccasions(nowMs, REMINDER_WINDOW_MS))
      for (const recipient of this.store.recipients(occasion, now))
        fresh.push({
          endpointHash: recipient.subscription.endpointHash,
          entryId: occasion.entryId,
          kind: occasion.kind,
          reminderUserId: occasion.reminderUserId,
          fireAt: occasion.fireAt,
          recipientUserId: recipient.recipientUserId,
          subscriptionId: recipient.subscription.id,
          sessionId: recipient.subscription.sessionId,
        });
    // 2. Claim (recheck inside the same short write lock).
    const claimed = this.store.claim(fresh, now);
    // 3./4. Send outside any transaction, at most four at a time.
    let next = 0;
    const worker = async () => {
      while (next < claimed.length) {
        const delivery = claimed[next++]!;
        await this.deliver(delivery);
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(SEND_CONCURRENCY, claimed.length) },
        worker,
      ),
    );
  }

  private async deliver(delivery: ClaimedDelivery): Promise<void> {
    // Recheck right before this attempt: it may have waited in the queue.
    const sendMs = this.clock.now();
    const content = this.store.content(
      delivery,
      new Date(sendMs).toISOString(),
    );
    if (!content) {
      this.store.finish(
        delivery,
        { status: 'cancelled' },
        new Date(sendMs).toISOString(),
      );
      return;
    }
    const fireAtMs = Date.parse(delivery.fireAt);
    const language =
      this.store.languageForUser(delivery.recipientUserId) ?? 'en';
    const payload = reminderNotification({
      streamId: content.streamId,
      entryId: delivery.entryId,
      streamName: content.streamName,
      text: stripMarkdown(content.text),
      due: content.due,
      zone: content.subscription.zone,
      timestampMs: fireAtMs,
      language,
    });
    let outcome: RelayOutcome;
    try {
      outcome = await this.sender.send(content.subscription, payload, {
        ttl: pushTtl(sendMs, fireAtMs),
        nowMs: sendMs,
        topicEntryId: delivery.entryId,
      });
    } catch {
      outcome = { outcome: 'unknown' };
    }
    const doneMs = this.clock.now();
    this.store.finish(
      delivery,
      deliveryFinish(outcome, delivery.attempts, doneMs, fireAtMs),
      new Date(doneMs).toISOString(),
    );
  }
}
