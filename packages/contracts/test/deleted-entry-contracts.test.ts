import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  folderApiErrorSchema,
  isDeletedEntriesResponse,
  isRestoreEntryResponse,
  routeContracts,
} from '@dream-stream/contracts';
import { contractExamples } from '@dream-stream/contracts/examples';

const ajv = new Ajv({ allErrors: true, strict: true });
const contract = (id: string) => {
  const found = routeContracts.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`missing route ${id}`);
  return found;
};

const entry = {
  entryId: 'entry-1',
  type: 'item',
  text: 'Milch',
  deletedAt: '2030-01-01T00:00:00.000Z',
  byAgent: false,
  imageCount: 0,
};

describe('ADR-42 deleted entry contracts', () => {
  it('declares the list and restore routes with the folder error envelope', () => {
    expect(contract('deletedEntries.list')).toMatchObject({
      implementationStatus: 'implemented',
      method: 'GET',
      path: '/v1/streams/:streamId/deleted-entries',
    });
    expect(contract('deletedEntries.restore')).toMatchObject({
      implementationStatus: 'implemented',
      method: 'POST',
      path: '/v1/streams/:streamId/deleted-entries/restore',
    });
    for (const id of ['deletedEntries.list', 'deletedEntries.restore'])
      expect(contract(id).errorResponseSchema).toBe(folderApiErrorSchema);
  });

  it('accepts only a strict list of at most 100 entries without token data', () => {
    const list = (entries: unknown[]) => ({ entries, truncated: false });
    expect(isDeletedEntriesResponse(list([]))).toBe(true);
    expect(isDeletedEntriesResponse(list([entry]))).toBe(true);
    expect(
      isDeletedEntriesResponse(list([{ ...entry, type: 'heading' }])),
    ).toBe(true);
    expect(isDeletedEntriesResponse(list(Array(100).fill(entry)))).toBe(true);
    for (const invalid of [
      {},
      { entries: [] },
      list(Array(101).fill(entry)),
      list([{ ...entry, tokenName: 'Hermann' }]),
      list([{ ...entry, type: 'note' }]),
      list([{ ...entry, entryId: '../x' }]),
      list([{ ...entry, imageCount: -1 }]),
      list([{ ...entry, byAgent: undefined }]),
    ])
      expect(isDeletedEntriesResponse(invalid)).toBe(false);
  });

  it('takes the entry ID and its deletion time and nothing else', () => {
    const validate = ajv.compile(
      contract('deletedEntries.restore').requestSchema,
    );
    const request = {
      streamId: 'stream-1',
      entryId: 'entry-1',
      deletedAt: entry.deletedAt,
    };
    expect(validate(request)).toBe(true);
    for (const invalid of [
      { streamId: 'stream-1', entryId: 'entry-1' },
      { streamId: 'stream-1', deletedAt: entry.deletedAt },
      { ...request, deletedAt: '' },
      { ...request, precondition: 'x' },
    ])
      expect(validate(invalid)).toBe(false);
    expect(
      isRestoreEntryResponse({ entryId: 'entry-1', restored: true }),
    ).toBe(true);
    for (const invalid of [
      { entryId: 'entry-1' },
      { entryId: 'entry-1', restored: false },
      { entryId: 'entry-1', restored: true, revision: '1' },
    ])
      expect(isRestoreEntryResponse(invalid)).toBe(false);
  });

  it('ships valid examples', () => {
    for (const id of [
      'deletedEntries.list',
      'deletedEntries.restore',
    ] as const) {
      const route = contract(id);
      const request = ajv.compile(route.requestSchema);
      expect(request(contractExamples[id].validRequest)).toBe(true);
      expect(request(contractExamples[id].invalidRequest)).toBe(false);
      const response = ajv.compile(route.responseSchema);
      expect(response(contractExamples[id].validResponse)).toBe(true);
    }
  });
});
