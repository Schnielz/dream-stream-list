import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  folderApiErrorSchema,
  isHiddenOpenCountsResponse,
  routeContracts,
} from '@dream-stream/contracts';
import { contractExamples } from '@dream-stream/contracts/examples';

const ajv = new Ajv({ allErrors: true, strict: true });
const contract = (id: string) => {
  const found = routeContracts.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`missing route ${id}`);
  return found;
};
const IDS = ['hiddenOpenCounts.list', 'hiddenOpenCounts.put'] as const;

describe('ADR-46 hidden open count contracts', () => {
  it('declares the list and put routes with the folder error envelope', () => {
    expect(contract('hiddenOpenCounts.list')).toMatchObject({
      implementationStatus: 'implemented',
      method: 'GET',
      path: '/v1/hidden-open-counts',
    });
    expect(contract('hiddenOpenCounts.put')).toMatchObject({
      implementationStatus: 'implemented',
      method: 'PUT',
      path: '/v1/hidden-open-counts/:streamId',
    });
    for (const id of IDS)
      expect(contract(id).errorResponseSchema).toBe(folderApiErrorSchema);
  });

  it('accepts only a strict list of unique stream IDs', () => {
    expect(isHiddenOpenCountsResponse({ streamIds: [] })).toBe(true);
    expect(isHiddenOpenCountsResponse({ streamIds: ['stream-1'] })).toBe(true);
    for (const invalid of [
      {},
      { streamIds: ['stream-1', 'stream-1'] },
      { streamIds: ['../x'] },
      { streamIds: [1] },
      { streamIds: [], revision: '1' },
    ])
      expect(isHiddenOpenCountsResponse(invalid)).toBe(false);
  });

  it('takes a boolean target state and nothing else', () => {
    const validate = ajv.compile(
      contract('hiddenOpenCounts.put').requestSchema,
    );
    for (const hidden of [true, false])
      expect(validate({ streamId: 'stream-1', hidden })).toBe(true);
    for (const invalid of [
      { streamId: 'stream-1' },
      { streamId: 'stream-1', hidden: 'true' },
      { streamId: 'stream-1', hidden: true, revision: '1' },
    ])
      expect(validate(invalid)).toBe(false);
  });

  it('ships valid examples', () => {
    for (const id of IDS) {
      const route = contract(id);
      const request = ajv.compile(route.requestSchema);
      expect(request(contractExamples[id].validRequest)).toBe(true);
      expect(request(contractExamples[id].invalidRequest)).toBe(false);
      const response = ajv.compile(route.responseSchema);
      expect(response(contractExamples[id].validResponse)).toBe(true);
    }
  });
});
