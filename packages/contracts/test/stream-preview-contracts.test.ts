import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  folderApiErrorSchema,
  isStreamPreviewsResponse,
  routeContracts,
} from '@dream-stream/contracts';
import { contractExamples } from '@dream-stream/contracts/examples';

const ajv = new Ajv({ allErrors: true, strict: true });
const contract = () => {
  const found = routeContracts.find(
    (candidate) => candidate.id === 'streamPreviews.list',
  );
  if (!found) throw new Error('missing route');
  return found;
};
const preview = (last: unknown, openCount: unknown = 0) => ({
  previews: [{ streamId: 'stream-1', openCount, last }],
});

describe('ADR-45 stream preview contracts', () => {
  it('declares the list route', () => {
    expect(contract()).toMatchObject({
      implementationStatus: 'implemented',
      method: 'GET',
      path: '/v1/stream-previews',
    });
    expect(contract().errorResponseSchema).toBe(folderApiErrorSchema);
  });

  it('accepts previews with and without a last item', () => {
    for (const valid of [
      { previews: [] },
      preview(null),
      preview({ text: 'Milk', by: null }, 3),
      preview({ text: '', by: 'anna' }),
      // 160 code points outside the BMP are 320 UTF-16 code units.
      preview({ text: '\u{1F600}'.repeat(160), by: null }),
    ])
      expect(isStreamPreviewsResponse(valid)).toBe(true);
  });

  it('refuses anything else', () => {
    for (const invalid of [
      {},
      preview(null, -1),
      preview(null, 1.5),
      preview({ text: 'Milk' }),
      preview({ text: 'x'.repeat(321), by: null }),
      preview({ text: 'Milk', by: null, accountId: 'account-1' }),
      { previews: [{ streamId: 'stream-1', openCount: 0 }] },
      { previews: [], accountId: 'account-1' },
    ])
      expect(isStreamPreviewsResponse(invalid)).toBe(false);
  });

  it('ships a valid example', () => {
    const route = contract();
    const example = contractExamples['streamPreviews.list'];
    const request = ajv.compile(route.requestSchema);
    expect(request(example.validRequest)).toBe(true);
    expect(request(example.invalidRequest)).toBe(false);
    expect(ajv.compile(route.responseSchema)(example.validResponse)).toBe(true);
  });
});
