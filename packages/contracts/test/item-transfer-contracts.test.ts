import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  ITEM_TRANSFER_ERROR_CODES,
  ITEM_TRANSFER_LIMITS,
  apiErrorSchema,
  isItemTransferApiError,
  isItemTransferPrepareResponse,
  isItemTransferResult,
  isItemTransferTargetsResponse,
  isOnlineResult,
  itemTransferApiErrorSchema,
  itemTransferPrepareFits,
  itemTransferPrepareRequestSchema,
  itemTransferPrepareResponseSchema,
  itemTransferResultSchema,
  itemTransferTargetsResponseSchema,
  routeContracts,
  type ItemTransferPrepareRequest,
} from '@dream-stream/contracts';
import { contractExamples } from '@dream-stream/contracts/examples';

/**
 * #273 (ADR-34 §3): the transfer lives on five opt-in cookie routes with
 * their own schemas and error envelope; older answers stay byte-identical
 * (pinned in `sharing-contracts.test.ts`).
 */
const ajv = new Ajv({ allErrors: true, strict: true });
const route = (id: string) => {
  const found = routeContracts.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`missing route ${id}`);
  return found;
};
const source = 'stream-00000000-0000-4000-8000-000000000001';
const other = 'stream-00000000-0000-4000-8000-000000000002';
const request = (
  change: Partial<ItemTransferPrepareRequest> = {},
): ItemTransferPrepareRequest => ({
  operationId: 'op-1',
  entryIds: ['a', 'b'],
  sourceOrderPrecondition: '1-order',
  entryPreconditions: { a: '1-a', b: '2-b' },
  includeSource: false,
  targets: [{ streamId: other, precondition: 'version-1' }],
  ...change,
});

describe('#273 item transfer contracts', () => {
  it('declares the five cookie routes below the source stream', () => {
    const expected = [
      ['itemTransfers.targets', 'GET', 'targets'],
      ['itemTransfers.prepare', 'POST', 'prepare'],
      ['itemTransfers.commit', 'POST', 'commit'],
      ['itemTransfers.resolve', 'POST', 'resolve'],
      ['itemTransfers.abort', 'POST', 'abort'],
    ] as const;
    for (const [id, method, suffix] of expected) {
      const contract = route(id);
      expect(contract.method, id).toBe(method);
      expect(contract.path, id).toBe(
        `/v1/streams/:sourceStreamId/item-transfers/${suffix}`,
      );
      expect(contract.implementationStatus, id).toBe('implemented');
      expect(contract.errorResponseSchema, id).toBe(itemTransferApiErrorSchema);
    }
    // No agent/MCP transfer route in this block (ADR-34 non-goal).
    expect(
      routeContracts.filter((candidate) => candidate.path.includes('transfer')),
    ).toHaveLength(5);
  });

  it('bounds requests by the 16 KiB body, not by a product limit', () => {
    expect(ITEM_TRANSFER_LIMITS.requestBytes).toBe(16 * 1024);
    // The sanity bounds are far above what fits into one request.
    const minimalEntryBytes = '"aa":"0-0000000000000000000000",'.length;
    expect(ITEM_TRANSFER_LIMITS.maxEntries * minimalEntryBytes).toBeGreaterThan(
      ITEM_TRANSFER_LIMITS.requestBytes,
    );
  });

  it('accepts the documented prepare envelope and refuses malformed ones', () => {
    const valid = ajv.compile(itemTransferPrepareRequestSchema);
    expect(valid(request())).toBe(true);
    expect(valid(request({ includeSource: true, targets: [] }))).toBe(true);
    for (const invalid of [
      request({ entryIds: [] }),
      request({ entryIds: ['a', 'a'] }),
      { ...request(), extra: 1 },
      request({ targets: [{ streamId: other } as never] }),
      request({
        targets: [{ streamId: other, precondition: 'x', extra: 1 } as never],
      }),
      request({ includeSource: 'yes' as never }),
      request({ entryPreconditions: {} }),
      request({ sourceOrderPrecondition: '' }),
    ])
      expect(valid(invalid), JSON.stringify(invalid)).toBe(false);
  });

  it('checks what JSON Schema cannot: keys, targets, uniqueness, source', () => {
    expect(itemTransferPrepareFits(request(), source)).toBe(true);
    expect(
      itemTransferPrepareFits(
        request({ includeSource: true, targets: [] }),
        source,
      ),
    ).toBe(true);
    // Neither source nor another target.
    expect(itemTransferPrepareFits(request({ targets: [] }), source)).toBe(
      false,
    );
    // Token keys must be exactly the entry IDs.
    expect(
      itemTransferPrepareFits(
        request({ entryPreconditions: { a: '1-a' } }),
        source,
      ),
    ).toBe(false);
    expect(
      itemTransferPrepareFits(
        request({ entryPreconditions: { a: '1-a', c: '2-c' } }),
        source,
      ),
    ).toBe(false);
    // A target stream twice.
    expect(
      itemTransferPrepareFits(
        request({
          targets: [
            { streamId: other, precondition: 'v1' },
            { streamId: other, precondition: 'v2' },
          ],
        }),
        source,
      ),
    ).toBe(false);
    // The source never comes with a second token.
    expect(
      itemTransferPrepareFits(
        request({ targets: [{ streamId: source, precondition: 'v1' }] }),
        source,
      ),
    ).toBe(false);
  });

  it('keeps prepared apart from a final outcome', () => {
    const valid = ajv.compile(itemTransferPrepareResponseSchema);
    const prepared = {
      operationId: 'op-1',
      outcome: 'prepared',
      prepareToken: 'token',
      expiresAt: '2026-11-21T10:15:00.000Z',
      imageCopies: 0,
    };
    expect(valid(prepared)).toBe(true);
    expect(isItemTransferPrepareResponse(prepared)).toBe(true);
    expect(valid({ operationId: 'op-1', outcome: 'applied' })).toBe(true);
    // A final outcome never carries a token, `prepared` always does.
    expect(valid({ ...prepared, outcome: 'applied' })).toBe(false);
    expect(valid({ operationId: 'op-1', outcome: 'prepared' })).toBe(false);
    expect(valid({ ...prepared, imageCopies: -1 })).toBe(false);
    const result = ajv.compile(itemTransferResultSchema);
    expect(result({ operationId: 'op-1', outcome: 'cancelled' })).toBe(true);
    expect(
      isItemTransferResult({ operationId: 'op-1', outcome: 'prepared' }),
    ).toBe(false);
    // Not an OnlineResult: older clients never receive this answer.
    expect(isOnlineResult({ operationId: 'op-1', outcome: 'applied' })).toBe(
      false,
    );
  });

  it('lists only writable streams with an opaque token each', () => {
    const valid = ajv.compile(itemTransferTargetsResponseSchema);
    const body = contractExamples['itemTransfers.targets'].validResponse;
    expect(valid(body)).toBe(true);
    expect(isItemTransferTargetsResponse(body)).toBe(true);
    const viewer = {
      ...body,
      targets: [{ ...body.targets[0], role: 'viewer' }],
    };
    expect(valid(viewer)).toBe(false);
  });

  it('extends the common error codes by the image copy failures only', () => {
    expect(ITEM_TRANSFER_ERROR_CODES).toEqual([
      'QUOTA_EXCEEDED',
      'IMAGE_STORAGE_UNAVAILABLE',
    ]);
    const valid = ajv.compile(itemTransferApiErrorSchema);
    const common = ajv.compile(apiErrorSchema);
    const quota = {
      error: { code: 'QUOTA_EXCEEDED', message: 'Image quota exceeded.' },
    };
    expect(valid(quota)).toBe(true);
    expect(isItemTransferApiError(quota)).toBe(true);
    expect(common(quota)).toBe(false);
    expect(
      valid({ error: { code: 'CONFLICT', message: 'Reload required.' } }),
    ).toBe(true);
    expect(valid({ error: { code: 'IMAGE_ID_CONFLICT', message: 'x' } })).toBe(
      false,
    );
  });

  it('documents a positive and a negative example per route', () => {
    for (const id of [
      'itemTransfers.targets',
      'itemTransfers.prepare',
      'itemTransfers.commit',
      'itemTransfers.resolve',
      'itemTransfers.abort',
    ] as const) {
      const contract = route(id);
      const example = contractExamples[id];
      expect(
        ajv.validate(contract.requestSchema, example.validRequest),
        id,
      ).toBe(true);
      expect(
        ajv.validate(contract.requestSchema, example.invalidRequest),
        id,
      ).toBe(false);
      expect(
        ajv.validate(contract.responseSchema, example.validResponse),
        id,
      ).toBe(true);
    }
    const prepare = contractExamples['itemTransfers.prepare'];
    expect(itemTransferPrepareFits(prepare.validRequest, source)).toBe(true);
  });
});
