import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  PINNED_STREAM_LIMITS,
  isPinnedStreamsResponse,
  pinnedStreamApiErrorSchema,
  routeContracts,
} from '@dream-stream/contracts';
import { contractExamples } from '@dream-stream/contracts/examples';

const ajv = new Ajv({ allErrors: true, strict: true });
const contract = (id: string) => {
  const found = routeContracts.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`missing route ${id}`);
  return found;
};

describe('ADR-44 stream pin contracts', () => {
  it('declares the list and put routes with the pin error envelope', () => {
    expect(contract('pinnedStreams.list')).toMatchObject({
      implementationStatus: 'implemented',
      method: 'GET',
      path: '/v1/pinned-streams',
    });
    expect(contract('pinnedStreams.put')).toMatchObject({
      implementationStatus: 'implemented',
      method: 'PUT',
      path: '/v1/pinned-streams/:streamId',
    });
    for (const id of ['pinnedStreams.list', 'pinnedStreams.put'])
      expect(contract(id).errorResponseSchema).toBe(pinnedStreamApiErrorSchema);
    expect(PINNED_STREAM_LIMITS.maxPerLevel).toBe(5);
  });

  it('names the limit with its own error code', () => {
    const validate = ajv.compile(pinnedStreamApiErrorSchema);
    for (const code of ['PIN_LIMIT', 'NOT_FOUND', 'CONFLICT'])
      expect(validate({ error: { code, message: 'x' } })).toBe(true);
    expect(validate({ error: { code: 'OTHER', message: 'x' } })).toBe(false);
  });

  it('accepts only a strict list of unique stream IDs', () => {
    expect(isPinnedStreamsResponse({ streamIds: [] })).toBe(true);
    expect(isPinnedStreamsResponse({ streamIds: ['stream-1'] })).toBe(true);
    for (const invalid of [
      {},
      { streamIds: ['stream-1', 'stream-1'] },
      { streamIds: ['../x'] },
      { streamIds: [1] },
      { streamIds: [], revision: '1' },
    ])
      expect(isPinnedStreamsResponse(invalid)).toBe(false);
  });

  it('takes a boolean target state and nothing else', () => {
    const validate = ajv.compile(contract('pinnedStreams.put').requestSchema);
    for (const pinned of [true, false])
      expect(validate({ streamId: 'stream-1', pinned })).toBe(true);
    for (const invalid of [
      { streamId: 'stream-1' },
      { streamId: 'stream-1', pinned: 'true' },
      { streamId: 'stream-1', pinned: true, revision: '1' },
    ])
      expect(validate(invalid)).toBe(false);
  });

  it('ships valid examples', () => {
    for (const id of ['pinnedStreams.list', 'pinnedStreams.put'] as const) {
      const route = contract(id);
      const request = ajv.compile(route.requestSchema);
      expect(request(contractExamples[id].validRequest)).toBe(true);
      expect(request(contractExamples[id].invalidRequest)).toBe(false);
      const response = ajv.compile(route.responseSchema);
      expect(response(contractExamples[id].validResponse)).toBe(true);
    }
  });
});
