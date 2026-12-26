import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  folderApiErrorSchema,
  isArchivedStreamsResponse,
  routeContracts,
  searchRequestSchema,
} from '@dream-stream/contracts';
import { contractExamples } from '@dream-stream/contracts/examples';

const ajv = new Ajv({ allErrors: true, strict: true });
const contract = (id: string) => {
  const found = routeContracts.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`missing route ${id}`);
  return found;
};

describe('ADR-40 stream archive contracts', () => {
  it('declares the list and put routes with the folder error envelope', () => {
    expect(contract('archivedStreams.list')).toMatchObject({
      implementationStatus: 'implemented',
      method: 'GET',
      path: '/v1/archived-streams',
    });
    expect(contract('archivedStreams.put')).toMatchObject({
      implementationStatus: 'implemented',
      method: 'PUT',
      path: '/v1/archived-streams/:streamId',
    });
    for (const id of ['archivedStreams.list', 'archivedStreams.put'])
      expect(contract(id).errorResponseSchema).toBe(folderApiErrorSchema);
  });

  it('accepts only a strict list of unique stream IDs', () => {
    expect(isArchivedStreamsResponse({ streamIds: [] })).toBe(true);
    expect(isArchivedStreamsResponse({ streamIds: ['stream-1'] })).toBe(true);
    for (const invalid of [
      {},
      { streamIds: ['stream-1', 'stream-1'] },
      { streamIds: ['../x'] },
      { streamIds: [1] },
      { streamIds: [], revision: '1' },
    ])
      expect(isArchivedStreamsResponse(invalid)).toBe(false);
  });

  it('takes a boolean target state and nothing else', () => {
    const validate = ajv.compile(contract('archivedStreams.put').requestSchema);
    for (const archived of [true, false])
      expect(validate({ streamId: 'stream-1', archived })).toBe(true);
    for (const invalid of [
      { streamId: 'stream-1' },
      { streamId: 'stream-1', archived: 'true' },
      { streamId: 'stream-1', archived: true, revision: '1' },
    ])
      expect(validate(invalid)).toBe(false);
  });

  it('adds the optional archive mode to the app search only', () => {
    const app = ajv.compile(contract('search.entries').requestSchema);
    expect(app({ q: 'a' })).toBe(true);
    expect(app({ q: 'a', archive: 'exclude' })).toBe(true);
    expect(app({ q: 'a', archive: 'only' })).toBe(true);
    for (const archive of ['all', '', true])
      expect(app({ q: 'a', archive })).toBe(false);
    expect(app({ archive: 'only' })).toBe(false);

    expect(contract('agent.search').requestSchema).toBe(searchRequestSchema);
    const agent = ajv.compile(contract('agent.search').requestSchema);
    expect(agent({ q: 'a', archive: 'only' })).toBe(false);
  });

  it('ships valid examples', () => {
    for (const id of ['archivedStreams.list', 'archivedStreams.put'] as const) {
      const route = contract(id);
      const request = ajv.compile(route.requestSchema);
      expect(request(contractExamples[id].validRequest)).toBe(true);
      expect(request(contractExamples[id].invalidRequest)).toBe(false);
      const response = ajv.compile(route.responseSchema);
      expect(response(contractExamples[id].validResponse)).toBe(true);
    }
  });
});
