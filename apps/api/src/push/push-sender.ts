import { pushEndpointHost } from '@dream-stream/contracts';
import type { PushRelay } from './relay-client.js';
import type { PushUrgency, RelayOutcome } from './relay-contract.js';
import {
  PushKeyError,
  VapidSigner,
  encryptPushPayload,
  pushTopic,
  pushTopicKey,
  type VapidKeys,
} from './web-push-crypto.js';

export interface PushTarget {
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
}

export interface PushLogEvent {
  readonly outcome: RelayOutcome['outcome'];
  readonly status: number | null;
  /** Host only – never path, token, header or payload. */
  readonly host: string;
  readonly durationMs: number;
}

/**
 * Encrypts a payload for one device (fresh key and salt per call, i.e. per
 * attempt), signs VAPID (cached per push service) and hands it to the
 * relay. No database access, no shared state besides the JWT cache.
 */
export class PushSender {
  private readonly signer: VapidSigner;
  private readonly topicKey: Buffer;

  constructor(
    private readonly relay: PushRelay,
    keys: VapidKeys,
    subject: string,
    private readonly log: (event: PushLogEvent) => void = () => undefined,
  ) {
    this.signer = new VapidSigner(keys, subject);
    this.topicKey = pushTopicKey(keys);
  }

  get publicKey(): string {
    return this.signer.publicKey;
  }

  async send(
    target: PushTarget,
    payload: unknown,
    options: {
      readonly ttl: number;
      readonly nowMs: number;
      readonly topicEntryId?: string;
      readonly urgency?: PushUrgency;
    },
  ): Promise<RelayOutcome> {
    let body: Buffer;
    try {
      body = encryptPushPayload(
        Buffer.from(JSON.stringify(payload), 'utf8'),
        target.p256dh,
        target.auth,
      );
    } catch (error) {
      if (error instanceof PushKeyError || error instanceof RangeError)
        return { outcome: 'rejected' };
      throw error;
    }
    const started = Date.now();
    const outcome = await this.relay.send({
      endpoint: target.endpoint,
      ttl: options.ttl,
      urgency: options.urgency ?? 'high',
      ...(options.topicEntryId === undefined
        ? {}
        : { topic: pushTopic(this.topicKey, options.topicEntryId) }),
      authorization: this.signer.authorization(target.endpoint, options.nowMs),
      body: body.toString('base64url'),
    });
    this.log({
      outcome: outcome.outcome,
      status: 'status' in outcome ? (outcome.status ?? null) : null,
      host: pushEndpointHost(target.endpoint),
      durationMs: Date.now() - started,
    });
    return outcome;
  }
}
