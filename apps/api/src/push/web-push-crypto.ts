import {
  createCipheriv,
  createECDH,
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
  type ECDH,
} from 'node:crypto';

/**
 * Web Push message encryption (RFC 8291, `aes128gcm` per RFC 8188) and
 * VAPID (RFC 8292) with `node:crypto` only (ADR-33 §6). One record of at
 * most 4096 bytes; a fresh ephemeral key and salt for every message, so
 * every send attempt encrypts anew.
 */

export const PUSH_RECORD_SIZE = 4096;
/** salt (16) + rs (4) + idlen (1) + keyid (65). */
const HEADER_LENGTH = 86;
/** Padding delimiter (1) + GCM tag (16). */
const RECORD_OVERHEAD = 17;
export const PUSH_MAX_PLAINTEXT =
  PUSH_RECORD_SIZE - HEADER_LENGTH - RECORD_OVERHEAD;

export class PushKeyError extends Error {}

const b64 = (value: Buffer): string => value.toString('base64url');
const fromB64 = (value: string): Buffer => Buffer.from(value, 'base64url');

/**
 * A subscription's `p256dh`: 65-byte uncompressed point on P-256. Importing
 * it as a key proves the point lies on the curve.
 */
export function isValidP256Point(p256dh: string): boolean {
  if (!/^[A-Za-z0-9_-]{87}$/u.test(p256dh)) return false;
  const point = fromB64(p256dh);
  if (point.length !== 65 || point[0] !== 0x04) return false;
  try {
    createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: b64(point.subarray(1, 33)),
        y: b64(point.subarray(33, 65)),
      },
      format: 'jwk',
    });
    return true;
  } catch {
    return false;
  }
}

export function isValidAuthSecret(auth: string): boolean {
  return /^[A-Za-z0-9_-]{22}$/u.test(auth) && fromB64(auth).length === 16;
}

export interface EncryptOptions {
  /** Test vectors only: fixed sender key pair and salt. */
  readonly senderPrivateKey?: Buffer;
  readonly salt?: Buffer;
}

/** RFC 8291 §3.4 + RFC 8188: the complete `aes128gcm` request body. */
export function encryptPushPayload(
  plaintext: Buffer,
  p256dh: string,
  auth: string,
  options: EncryptOptions = {},
): Buffer {
  if (plaintext.length > PUSH_MAX_PLAINTEXT)
    throw new RangeError('Push payload too large.');
  if (!isValidP256Point(p256dh) || !isValidAuthSecret(auth))
    throw new PushKeyError('Invalid subscription keys.');
  const uaPublic = fromB64(p256dh);
  const authSecret = fromB64(auth);
  const sender: ECDH = createECDH('prime256v1');
  if (options.senderPrivateKey) sender.setPrivateKey(options.senderPrivateKey);
  else sender.generateKeys();
  const asPublic = sender.getPublicKey();
  let ecdhSecret: Buffer;
  try {
    ecdhSecret = sender.computeSecret(uaPublic);
  } catch {
    throw new PushKeyError('Invalid subscription keys.');
  }
  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0', 'ascii'),
    uaPublic,
    asPublic,
  ]);
  const ikm = Buffer.from(
    hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, 32),
  );
  const salt = options.salt ?? randomBytes(16);
  const cek = Buffer.from(
    hkdfSync(
      'sha256',
      ikm,
      salt,
      Buffer.from('Content-Encoding: aes128gcm\0', 'ascii'),
      16,
    ),
  );
  const nonce = Buffer.from(
    hkdfSync(
      'sha256',
      ikm,
      salt,
      Buffer.from('Content-Encoding: nonce\0', 'ascii'),
      12,
    ),
  );
  const header = Buffer.alloc(HEADER_LENGTH);
  salt.copy(header, 0);
  header.writeUInt32BE(PUSH_RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  asPublic.copy(header, 21);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.concat([plaintext, Buffer.from([0x02])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return Buffer.concat([header, ciphertext]);
}

// --- VAPID (RFC 8292) -------------------------------------------------------

export interface VapidKeys {
  /** Uncompressed public point, base64url (87 characters). */
  readonly publicKey: string;
  /** Private scalar `d`, base64url (43 characters). */
  readonly privateKey: string;
}

export function generateVapidKeys(): VapidKeys {
  const { privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const jwk = privateKey.export({ format: 'jwk' });
  if (!jwk.x || !jwk.y || !jwk.d) throw new Error('Key export failed.');
  return {
    publicKey: b64(
      Buffer.concat([Buffer.from([0x04]), fromB64(jwk.x), fromB64(jwk.y)]),
    ),
    privateKey: jwk.d,
  };
}

function vapidSigningKey(keys: VapidKeys) {
  const point = fromB64(keys.publicKey);
  return createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: b64(point.subarray(1, 33)),
      y: b64(point.subarray(33, 65)),
      d: keys.privateKey,
    },
    format: 'jwk',
  });
}

/** VAPID JWTs stay valid at most 12 h; reused until 1 h before expiry. */
export const VAPID_TOKEN_SECONDS = 12 * 60 * 60;
const VAPID_REUSE_MARGIN_MS = 60 * 60 * 1000;

/** ES256 JWT for one push service origin (`aud`). */
export function createVapidJwt(
  keys: VapidKeys,
  audience: string,
  subject: string,
  nowMs: number,
): { readonly jwt: string; readonly expiresAtMs: number } {
  const exp = Math.floor(nowMs / 1000) + VAPID_TOKEN_SECONDS;
  const header = b64(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = b64(
    Buffer.from(JSON.stringify({ aud: audience, exp, sub: subject })),
  );
  const signature = sign(
    'sha256',
    Buffer.from(`${header}.${payload}`, 'ascii'),
    { key: vapidSigningKey(keys), dsaEncoding: 'ieee-p1363' },
  );
  return {
    jwt: `${header}.${payload}.${b64(signature)}`,
    expiresAtMs: exp * 1000,
  };
}

/** RFC 8292 §3: `vapid t=<JWT>, k=<public key>`. */
export function vapidAuthorizationHeader(
  jwt: string,
  publicKey: string,
): string {
  return `vapid t=${jwt}, k=${publicKey}`;
}

/** Caches one JWT per audience until 1 h before it expires. */
export class VapidSigner {
  private readonly cache = new Map<
    string,
    { readonly header: string; readonly expiresAtMs: number }
  >();

  constructor(
    private readonly keys: VapidKeys,
    private readonly subject: string,
  ) {}

  get publicKey(): string {
    return this.keys.publicKey;
  }

  authorization(endpoint: string, nowMs: number): string {
    const audience = new URL(endpoint).origin;
    const cached = this.cache.get(audience);
    if (cached && cached.expiresAtMs - VAPID_REUSE_MARGIN_MS > nowMs)
      return cached.header;
    const { jwt, expiresAtMs } = createVapidJwt(
      this.keys,
      audience,
      this.subject,
      nowMs,
    );
    const header = vapidAuthorizationHeader(jwt, this.keys.publicKey);
    // At most one per push service origin (a handful of hosts).
    this.cache.set(audience, { header, expiresAtMs });
    return header;
  }
}

/**
 * RFC 8030 §5.4 `Topic`: HMAC-SHA-256 of the entry ID under a key derived
 * from the private VAPID key (`info = "dsl push topic v1"`), base64url, cut
 * to 32 characters. Not recomputable from a known entry ID.
 */
export function pushTopicKey(keys: VapidKeys): Buffer {
  return Buffer.from(
    hkdfSync(
      'sha256',
      fromB64(keys.privateKey),
      Buffer.alloc(0),
      Buffer.from('dsl push topic v1', 'ascii'),
      32,
    ),
  );
}

export function pushTopic(topicKey: Buffer, entryId: string): string {
  return createHmac('sha256', topicKey)
    .update(entryId, 'utf8')
    .digest('base64url')
    .slice(0, 32);
}
