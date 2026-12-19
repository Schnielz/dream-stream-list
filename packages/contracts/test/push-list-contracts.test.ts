import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import { routeContracts } from '@dream-stream/contracts';
import { contractExamples } from '@dream-stream/contracts/examples';

/**
 * #358 (ADR-33 §5): session-scoped GET of this session's registered push
 * endpoints, so the device can recognise a dead (410/404-evicted) endpoint
 * and re-subscribe without a tombstone or migration.
 */
describe('push.list route contract (#358)', () => {
  const ajv = new Ajv({ allErrors: true, strict: true });

  it('contracts a session-scoped GET of registered push endpoints', () => {
    const list = routeContracts.find((route) => route.id === 'push.list');
    expect(list?.implementationStatus).toBe('implemented');
    expect(list?.method).toBe('GET');
    expect(list?.path).toBe('/v1/account/push-subscriptions');
    const validateResponse = ajv.compile(list!.responseSchema);
    expect(validateResponse({ endpoints: [] })).toBe(true);
    expect(
      validateResponse({
        endpoints: ['https://fcm.googleapis.com/fcm/send/example-token'],
      }),
    ).toBe(true);
    // Missing required field.
    expect(validateResponse({})).toBe(false);
    // Extra field (additionalProperties: false).
    expect(validateResponse({ endpoints: [], extra: true })).toBe(false);
    // An endpoint must still satisfy the push endpoint shape.
    expect(validateResponse({ endpoints: ['not-a-url'] })).toBe(false);
  });

  it('accepts the executable example and rejects its invalid variant', () => {
    const list = routeContracts.find((route) => route.id === 'push.list');
    const validateRequest = ajv.compile(list!.requestSchema);
    const validateResponse = ajv.compile(list!.responseSchema);
    const example = contractExamples['push.list'];
    expect(validateRequest(example.validRequest)).toBe(true);
    expect(validateRequest(example.invalidRequest)).toBe(false);
    expect(validateResponse(example.validResponse)).toBe(true);
  });
});
