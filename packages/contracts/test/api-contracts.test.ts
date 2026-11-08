import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  API_SCHEMA_DIALECT,
  API_VERSION,
  CONTRACT_LIMITS,
  apiErrorSchema,
  contractExamples,
  errorExamples,
  routeContracts,
  syncCommandExamples,
  syncCommandSchema,
  syncEnvelopeSchema,
} from '@dream-stream/contracts';

describe('versioned API contract schemas', () => {
  const ajv = new Ajv({ allErrors: true, strict: true });

  it('contracts owner-only stream creation with bounded one-line names', () => {
    const create = routeContracts.find(
      (route) => route.id === 'streams.create',
    );
    expect(create?.implementationStatus).toBe('implemented');
    expect(create?.method).toBe('POST');
    expect(create?.path).toBe('/v1/streams');
    const validate = ajv.compile(create!.requestSchema);
    expect(validate({ name: 'Filme & Serien' })).toBe(true);
    expect(validate({ name: 'a\u00a0b' })).toBe(true);
    expect(
      validate({ name: 'x'.repeat(CONTRACT_LIMITS.streamName.maxLength) }),
    ).toBe(true);
    for (const name of [
      '',
      '  ',
      ' leading',
      'trailing ',
      'a\nb',
      'a\rb',
      'a\u2028b',
      'a\u2029b',
      'a\u0000b',
      'a\u007fb',
      'a\u0080b',
      'a\u009fb',
      'a\u0080',
      '\u009f',
      'x'.repeat(81),
    ]) {
      expect(validate({ name })).toBe(false);
    }
    expect(validate({ name: 'Privat', ownerUserId: 'another' })).toBe(false);
    expect(
      ajv.compile(create!.responseSchema)(
        contractExamples['streams.create'].validResponse,
      ),
    ).toBe(true);
  });

  it('uses the chosen JSON Schema dialect and accepts only the documented valid route examples', () => {
    expect(API_SCHEMA_DIALECT).toBe('http://json-schema.org/draft-07/schema#');
    expect(API_VERSION).toBe('1');

    for (const route of routeContracts) {
      const validateRequest = ajv.compile(route.requestSchema);
      expect(validateRequest(contractExamples[route.id].validRequest)).toBe(
        true,
      );

      const validateResponse = ajv.compile(route.responseSchema);
      expect(validateResponse(contractExamples[route.id].validResponse)).toBe(
        true,
      );
    }
  });

  it('rejects documented invalid route examples without accepting extra fields', () => {
    for (const route of routeContracts) {
      const validateRequest = ajv.compile(route.requestSchema);
      expect(validateRequest(contractExamples[route.id].invalidRequest)).toBe(
        false,
      );
    }
  });

  it('preserves password whitespace and enforces the confirmed boundaries', () => {
    const register = routeContracts.find(
      (route) => route.id === 'auth.register',
    );
    expect(register).toBeDefined();

    const validate = ajv.compile(register!.requestSchema);
    const passwordWithSpaces = ' ';
    expect(validate({ username: 'abc', password: passwordWithSpaces })).toBe(
      true,
    );
    expect(validate({ username: 'abc', password: '' })).toBe(false);
    expect(validate({ username: 'abc', password: 'x'.repeat(129) })).toBe(
      false,
    );
    expect(validate({ username: 'a b', password: passwordWithSpaces })).toBe(
      false,
    );
  });

  it('declares registration as a sessionless account bootstrap route', () => {
    const register = routeContracts.find(
      (route) => route.id === 'auth.register',
    );
    expect(register).toBeDefined();
    expect(register!.implementationStatus).toBe('implemented');

    const validateResponse = ajv.compile(register!.responseSchema);
    expect(
      validateResponse({
        accountId: 'account-1',
        defaultStreamId: 'stream-1',
        authenticationGeneration: '1',
      }),
    ).toBe(true);
    expect(
      validateResponse({
        accountId: 'account-1',
        defaultStreamId: 'stream-1',
        authenticationGeneration: '1',
        sessionExpiresAt: '2030-01-01T00:00:00Z',
      }),
    ).toBe(false);
  });

  it('declares login and logout as cookie-only session routes', () => {
    const login = routeContracts.find((route) => route.id === 'auth.login');
    const logout = routeContracts.find((route) => route.id === 'auth.logout');
    expect(login?.implementationStatus).toBe('implemented');
    expect(logout?.implementationStatus).toBe('implemented');

    const validateResponse = ajv.compile(login!.responseSchema);
    expect(
      validateResponse({
        accountId: 'account-1',
        defaultStreamId: 'stream-1',
        authenticationGeneration: '1',
        sessionExpiresAt: '2030-01-01T00:00:00Z',
      }),
    ).toBe(true);
    expect(
      validateResponse({
        accountId: 'account-1',
        defaultStreamId: 'stream-1',
        authenticationGeneration: '1',
        sessionExpiresAt: '2030-01-01T00:00:00Z',
        sessionToken: 'must-not-appear-in-json',
      }),
    ).toBe(false);
  });

  it('validates a snapshot entry without weakening additional-property checks', () => {
    const pull = routeContracts.find((route) => route.id === 'sync.pull');
    expect(pull).toBeDefined();

    const validate = ajv.compile(pull!.responseSchema);
    expect(
      validate({
        kind: 'SNAPSHOT',
        cursor: { epoch: 'epoch-1', revision: '2' },
        entries: [
          {
            entryId: 'entry-1',
            streamId: 'stream-1',
            type: 'item',
            createdAt: '2030-01-01T00:00:00Z',
            content: { text: 'example', checked: false },
            changedRevision: '2',
          },
        ],
        order: ['entry-1'],
      }),
    ).toBe(true);
  });

  it('models content as complete replacement and keeps sync command semantics distinct', () => {
    const validateCommand = ajv.compile(syncCommandSchema);
    const validateEnvelope = ajv.compile(syncEnvelopeSchema);

    expect(
      validateCommand({
        kind: 'PUT_CONTENT',
        entryId: 'entry-1',
        entryType: 'item',
        content: { text: 'replacement', checked: false },
      }),
    ).toBe(true);
    expect(
      validateCommand({
        kind: 'PUT_CONTENT',
        entryId: 'entry-1',
        content: { text: 'replacement' },
      }),
    ).toBe(false);
    expect(
      validateCommand({
        kind: 'PUT_CONTENT',
        entryId: 'entry-1',
        entryType: 'item',
        content: { text: 'replacement', checked: false },
        order: ['entry-1'],
      }),
    ).toBe(false);
    expect(
      validateCommand({
        kind: 'SET_MANUAL_ORDER',
        order: ['entry-1'],
      }),
    ).toBe(true);
    expect(
      validateCommand({
        kind: 'DELETE_BATCH',
        entryIds: ['entry-1'],
      }),
    ).toBe(true);
    expect(
      validateCommand({
        kind: 'RESTORE_BATCH',
        entries: [],
        placement: { referenceOrder: [] },
      }),
    ).toBe(false);

    expect(
      validateEnvelope({
        protocolVersion: '1',
        serverEpoch: 'epoch-1',
        streamId: 'stream-1',
        writerOrigin: 'writer-1',
        envelopeNumber: '9007199254740992',
        commands: [
          {
            kind: 'PUT_CONTENT',
            entryId: 'entry-1',
            entryType: 'item',
            content: { text: 'replacement', checked: false },
          },
        ],
      }),
    ).toBe(true);
    expect(
      validateEnvelope({
        protocolVersion: '1',
        serverEpoch: 'epoch-1',
        streamId: 'stream-1',
        writerOrigin: 'writer-1',
        envelopeNumber: 1,
        commands: [],
      }),
    ).toBe(false);
  });

  it('accepts executable examples and rejects invalid examples for every sync command variant', () => {
    const validateCommand = ajv.compile(syncCommandSchema);

    for (const example of Object.values(syncCommandExamples)) {
      expect(validateCommand(example.valid)).toBe(true);
      expect(validateCommand(example.invalid)).toBe(false);
    }
  });

  it('accepts one-line headings at the maximum length and rejects multiline or oversized headings', () => {
    const validateCommand = ajv.compile(syncCommandSchema);
    const validHeading = {
      kind: 'PUT_CONTENT',
      entryId: 'heading-1',
      entryType: 'heading',
      content: { text: 'h'.repeat(200) },
    };

    expect(validateCommand(validHeading)).toBe(true);
    expect(
      validateCommand({
        ...validHeading,
        content: { text: 'h'.repeat(201) },
      }),
    ).toBe(false);
    expect(
      validateCommand({
        ...validHeading,
        content: { text: 'first line\nsecond line' },
      }),
    ).toBe(false);
    expect(
      validateCommand({
        ...validHeading,
        content: { text: 'first line\rsecond line' },
      }),
    ).toBe(false);
  });

  it('accepts every declared error example and rejects invalid error envelopes', () => {
    const validateError = ajv.compile(apiErrorSchema);

    for (const example of Object.values(errorExamples.valid)) {
      expect(validateError(example)).toBe(true);
    }
    for (const example of Object.values(errorExamples.invalid)) {
      expect(validateError(example)).toBe(false);
    }
  });
});
