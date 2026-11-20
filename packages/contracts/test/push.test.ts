import { describe, expect, it } from 'vitest';
import {
  isAllowedPushEndpoint,
  normalizePushEndpoint,
  pushEndpointHost,
} from '@dream-stream/contracts';

/** #262 / ADR-33 §5: exact push hosts plus path shape (SSRF guard). */

const TOKEN = 'dGVzdC10b2tlbi1yZWRhY3RlZA:APA91bRedacted_example-1';

describe('isAllowedPushEndpoint', () => {
  it('accepts the documented hosts with their path shapes', () => {
    for (const endpoint of [
      `https://fcm.googleapis.com/fcm/send/${TOKEN}`,
      `https://fcm.googleapis.com/wp/${TOKEN}`,
      'https://updates.push.services.mozilla.com/wpush/v2/gAAAAABredacted_example=',
      'https://updates.push.services.mozilla.com/wpush/v1/gAAAAABredacted',
      'https://web.push.apple.com/QGuQyavXutnMH_redacted=',
      'https://db5p.notify.windows.com/w/?token=BQYAAAB%2Bredacted.example=',
    ])
      expect(isAllowedPushEndpoint(endpoint), endpoint).toBe(true);
  });

  it('rejects foreign hosts, wrong shapes and unsafe URL parts', () => {
    for (const endpoint of [
      `https://foo.fcm.googleapis.com/fcm/send/${TOKEN}`,
      'https://push.services.mozilla.com/wpush/v2/abc',
      'https://x.web.push.apple.com/abc',
      'https://a.b.notify.windows.com/w/?token=abc',
      'https://notify.windows.com/w/?token=abc',
      `https://fcm.googleapis.com.evil.example/fcm/send/${TOKEN}`,
      `https://evilfcm.googleapis.com/fcm/send/${TOKEN}`,
      `https://fcm.googleapis.com/fcm/other/${TOKEN}`,
      'https://fcm.googleapis.com/fcm/send/',
      `https://fcm.googleapis.com/fcm/send/${TOKEN}?x=1`,
      `https://fcm.googleapis.com/fcm/send/${TOKEN}?`,
      `https://fcm.googleapis.com:8443/fcm/send/${TOKEN}`,
      `http://fcm.googleapis.com/fcm/send/${TOKEN}`,
      `https://user:pw@fcm.googleapis.com/fcm/send/${TOKEN}`,
      `https://fcm.googleapis.com/fcm/send/${TOKEN}#x`,
      `https://fcm.googleapis.com./fcm/send/${TOKEN}`,
      'https://142.250.0.1/fcm/send/abc',
      'https://[2001:4860::1]/fcm/send/abc',
      'https://fcm.googleapis.com.xn--80ak6aa92e.com/fcm/send/abc',
      'https://fçm.googleapis.com/fcm/send/abc',
      'https://db5p.notify.windows.com/w/',
      'https://db5p.notify.windows.com/w/?token=abc&x=1',
      'https://db5p.notify.windows.com/x/?token=abc',
      `https://fcm.googleapis.com/fcm/send/${'a'.repeat(1_000)}`,
      `https://fcm.googleapis.com/fcm/send/ ${TOKEN}`,
      'ftp://fcm.googleapis.com/fcm/send/abc',
      '',
      42,
      null,
    ])
      expect(isAllowedPushEndpoint(endpoint), String(endpoint)).toBe(false);
  });

  it('normalises case and the default port, nothing else', () => {
    expect(
      normalizePushEndpoint(`https://FCM.googleapis.com:443/fcm/send/${TOKEN}`),
    ).toBe(`https://fcm.googleapis.com/fcm/send/${TOKEN}`);
    expect(
      normalizePushEndpoint(`https://fcm.googleapis.com/fcm/send/${TOKEN}`),
    ).toBe(`https://fcm.googleapis.com/fcm/send/${TOKEN}`);
  });

  it('exposes only the host for logs', () => {
    expect(
      pushEndpointHost(`https://fcm.googleapis.com/fcm/send/${TOKEN}`),
    ).toBe('fcm.googleapis.com');
    expect(pushEndpointHost('not a url')).toBe('invalid');
  });
});
