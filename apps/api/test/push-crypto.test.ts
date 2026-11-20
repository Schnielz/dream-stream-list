import {
  createDecipheriv,
  createECDH,
  createPublicKey,
  hkdfSync,
  verify,
} from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  PUSH_MAX_PLAINTEXT,
  PushKeyError,
  VapidSigner,
  createVapidJwt,
  encryptPushPayload,
  generateVapidKeys,
  isValidP256Point,
  pushTopic,
  pushTopicKey,
} from '../src/push/web-push-crypto.js';

/** #262 / ADR-33 §6: RFC 8291 + RFC 8292 with node:crypto only. */

const unwrap = (value: string) => value.replace(/\s+/gu, '');
const b = (value: string) => Buffer.from(unwrap(value), 'base64url');

// RFC 8291 §5 and Appendix A.
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: unwrap(`BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcx
    aOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4`),
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  ikm: 'S4lYMb_L0FxCeq0WhDx813KgSYqU26kOyzWUdsXYyrg',
  cek: 'oIhVW04MRdy2XN9CiKLxTg',
  nonce: '4h_95klXJ5E_qnoN',
  header: `DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml
    mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8`,
  ciphertext: `8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEs
    bI_0LpXMuGvnzQ`,
  body: `DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml
    mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT
    pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN`,
};

/** Receiver side of RFC 8291 (what the browser does). */
function decrypt(body: Buffer, uaPrivate: Buffer, auth: Buffer): Buffer {
  const salt = body.subarray(0, 16);
  const idlen = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idlen);
  const ua = createECDH('prime256v1');
  ua.setPrivateKey(uaPrivate);
  const secret = ua.computeSecret(asPublic);
  const ikm = Buffer.from(
    hkdfSync(
      'sha256',
      secret,
      auth,
      Buffer.concat([
        Buffer.from('WebPush: info\0'),
        ua.getPublicKey(),
        asPublic,
      ]),
      32,
    ),
  );
  const cek = Buffer.from(
    hkdfSync(
      'sha256',
      ikm,
      salt,
      Buffer.from('Content-Encoding: aes128gcm\0'),
      16,
    ),
  );
  const nonce = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12),
  );
  const record = body.subarray(21 + idlen);
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(record.subarray(record.length - 16));
  const padded = Buffer.concat([
    decipher.update(record.subarray(0, record.length - 16)),
    decipher.final(),
  ]);
  expect(padded[padded.length - 1]).toBe(0x02);
  return padded.subarray(0, padded.length - 1);
}

describe('RFC 8291 encryption', () => {
  it('reproduces the Appendix A example byte for byte', () => {
    const body = encryptPushPayload(
      Buffer.from(RFC.plaintext, 'ascii'),
      RFC.uaPublic,
      RFC.auth,
      { senderPrivateKey: b(RFC.asPrivate), salt: b(RFC.salt) },
    );
    expect(body.subarray(0, 86).toString('base64url')).toBe(unwrap(RFC.header));
    expect(body.subarray(86).toString('base64url')).toBe(
      unwrap(RFC.ciphertext),
    );
    expect(body.toString('base64url')).toBe(unwrap(RFC.body));
    expect(body).toHaveLength(144);
    // Intermediate values the receiver derives match the RFC as well.
    const ua = createECDH('prime256v1');
    ua.setPrivateKey(b(RFC.uaPrivate));
    const secret = ua.computeSecret(body.subarray(21, 86));
    const ikm = Buffer.from(
      hkdfSync(
        'sha256',
        secret,
        b(RFC.auth),
        Buffer.concat([
          Buffer.from('WebPush: info\0'),
          b(RFC.uaPublic),
          body.subarray(21, 86),
        ]),
        32,
      ),
    );
    expect(ikm.toString('base64url')).toBe(RFC.ikm);
    expect(
      Buffer.from(
        hkdfSync(
          'sha256',
          ikm,
          b(RFC.salt),
          Buffer.from('Content-Encoding: aes128gcm\0'),
          16,
        ),
      ).toString('base64url'),
    ).toBe(RFC.cek);
    expect(
      Buffer.from(
        hkdfSync(
          'sha256',
          ikm,
          b(RFC.salt),
          Buffer.from('Content-Encoding: nonce\0'),
          12,
        ),
      ).toString('base64url'),
    ).toBe(RFC.nonce);
    expect(decrypt(body, b(RFC.uaPrivate), b(RFC.auth)).toString()).toBe(
      RFC.plaintext,
    );
  });

  it('uses a fresh key and salt per message and round-trips', () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const auth = Buffer.alloc(16, 7);
    const p256dh = ua.getPublicKey().toString('base64url');
    const first = encryptPushPayload(
      Buffer.from('Hallo'),
      p256dh,
      auth.toString('base64url'),
    );
    const second = encryptPushPayload(
      Buffer.from('Hallo'),
      p256dh,
      auth.toString('base64url'),
    );
    expect(first.subarray(0, 16)).not.toEqual(second.subarray(0, 16));
    expect(first.subarray(21, 86)).not.toEqual(second.subarray(21, 86));
    expect(decrypt(first, ua.getPrivateKey(), auth).toString()).toBe('Hallo');
    expect(decrypt(second, ua.getPrivateKey(), auth).toString()).toBe('Hallo');
  });

  it('bounds the record to 4096 bytes and rejects off-curve keys', () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const p256dh = ua.getPublicKey().toString('base64url');
    const auth = Buffer.alloc(16, 1).toString('base64url');
    expect(
      encryptPushPayload(Buffer.alloc(PUSH_MAX_PLAINTEXT, 0x61), p256dh, auth),
    ).toHaveLength(4096);
    expect(() =>
      encryptPushPayload(Buffer.alloc(PUSH_MAX_PLAINTEXT + 1), p256dh, auth),
    ).toThrow(RangeError);
    const offCurve = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]);
    expect(isValidP256Point(offCurve.toString('base64url'))).toBe(false);
    expect(isValidP256Point(p256dh)).toBe(true);
    expect(() =>
      encryptPushPayload(
        Buffer.from('x'),
        offCurve.toString('base64url'),
        auth,
      ),
    ).toThrow(PushKeyError);
  });
});

describe('RFC 8292 VAPID', () => {
  it('signs an ES256 JWT that verifies with the stored public point', () => {
    const keys = generateVapidKeys();
    expect(keys.publicKey).toMatch(/^[A-Za-z0-9_-]{87}$/u);
    expect(keys.privateKey).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    const now = Date.parse('2026-11-20T10:00:00Z');
    const { jwt, expiresAtMs } = createVapidJwt(
      keys,
      'https://fcm.googleapis.com',
      'mailto:push@example.invalid',
      now,
    );
    const [header, payload, signature] = jwt.split('.') as [
      string,
      string,
      string,
    ];
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({
      typ: 'JWT',
      alg: 'ES256',
    });
    const claims: unknown = JSON.parse(
      Buffer.from(payload, 'base64url').toString(),
    );
    expect(claims).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: now / 1000 + 12 * 3600,
      sub: 'mailto:push@example.invalid',
    });
    expect(expiresAtMs - now).toBeLessThanOrEqual(12 * 3600 * 1000);
    const raw = Buffer.from(signature, 'base64url');
    expect(raw).toHaveLength(64);
    const point = Buffer.from(keys.publicKey, 'base64url');
    const publicKey = createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: point.subarray(1, 33).toString('base64url'),
        y: point.subarray(33).toString('base64url'),
      },
      format: 'jwk',
    });
    expect(
      verify(
        'sha256',
        Buffer.from(`${header}.${payload}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        raw,
      ),
    ).toBe(true);
  });

  it('builds the exact header the relay accepts and caches per audience', () => {
    const keys = generateVapidKeys();
    const signer = new VapidSigner(keys, 'https://dsl.example.invalid');
    const now = Date.parse('2026-11-20T10:00:00Z');
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc';
    const header = signer.authorization(endpoint, now);
    expect(header).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/u);
    expect(header.endsWith(`k=${keys.publicKey}`)).toBe(true);
    expect(signer.authorization(`${endpoint}x`, now + 10 * 3600 * 1000)).toBe(
      header,
    );
    expect(signer.authorization(endpoint, now + 11 * 3600 * 1000 + 1)).not.toBe(
      header,
    );
    expect(
      signer.authorization(
        'https://updates.push.services.mozilla.com/wpush/v2/x',
        now,
      ),
    ).not.toBe(header);
  });

  it('derives a 32-character keyed topic per entry', () => {
    const keys = generateVapidKeys();
    const key = pushTopicKey(keys);
    const topic = pushTopic(key, 'entry-1');
    expect(topic).toMatch(/^[A-Za-z0-9_-]{32}$/u);
    expect(pushTopic(key, 'entry-1')).toBe(topic);
    expect(pushTopic(key, 'entry-2')).not.toBe(topic);
    expect(pushTopic(pushTopicKey(generateVapidKeys()), 'entry-1')).not.toBe(
      topic,
    );
  });
});
