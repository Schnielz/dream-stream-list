import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  isScopedOnlineMutationRequest,
  isScopedStreamEntriesResponse,
  isStreamEntriesResponse,
  routeContracts,
  scopedOnlineMutationRequestSchema,
  scopedPreconditionFitsCommand,
  scopedStreamEntriesResponseSchema,
  onlineResultSchema,
  apiErrorSchema,
} from '@dream-stream/contracts';
import { contractExamples } from '@dream-stream/contracts/examples';

/** ADR-30 §4 Phase 2 (#223): opt-in routes with a narrower conflict scope. */
const ajv = new Ajv({ allErrors: true, strict: true });
const validRequest = ajv.compile(scopedOnlineMutationRequestSchema);
const validPage = ajv.compile(scopedStreamEntriesResponseSchema);

const epoch = { scope: 'epoch', epoch: 'epoch-1' } as const;
const entries = (ids: string[]) =>
  ({
    scope: 'entries',
    entries: Object.fromEntries(ids.map((id) => [id, `token-${id}`])),
  }) as const;
const order = { scope: 'order', order: 'order-token-1' } as const;
const item = { text: 'Milch', checked: false };

const commands = {
  createItem: { kind: 'create', type: 'item', content: item },
  createHeading: { kind: 'create', type: 'heading', content: { text: 'H' } },
  undo: { kind: 'undo', deleteOperationId: 'op-delete' },
  editItem: { kind: 'edit', entryId: 'a', type: 'item', content: item },
  editHeading: {
    kind: 'edit',
    entryId: 'a',
    type: 'heading',
    content: { text: 'H' },
  },
  delete: { kind: 'delete', entryId: 'a' },
  deleteMany: { kind: 'deleteMany', entryIds: ['a', 'b'] },
  reorder: { kind: 'reorder', order: ['b', 'a'] },
} as const;
/** Precondition that fits each command per the ADR request table. */
const fitting = {
  createItem: epoch,
  createHeading: epoch,
  undo: epoch,
  editItem: entries(['a']),
  editHeading: entries(['a']),
  delete: entries(['a']),
  deleteMany: entries(['a', 'b']),
  reorder: order,
} as const;

describe('scoped mutation request', () => {
  it('accepts exactly the precondition scope of the ADR request table for every command', () => {
    for (const [name, command] of Object.entries(commands)) {
      const own = fitting[name as keyof typeof fitting];
      const request = { operationId: 'op-1', precondition: own, command };
      expect(validRequest(request), name).toBe(true);
      expect(isScopedOnlineMutationRequest(request), name).toBe(true);
      for (const other of [epoch, entries(['a']), order]) {
        if (other.scope === own.scope) continue;
        const wrong = { operationId: 'op-1', precondition: other, command };
        expect(validRequest(wrong), `${name}/${other.scope}`).toBe(false);
        expect(isScopedOnlineMutationRequest(wrong)).toBe(false);
      }
    }
  });

  it('requires the entry tokens of exactly the affected IDs', () => {
    const fits = (precondition: unknown, command: unknown) =>
      isScopedOnlineMutationRequest({
        operationId: 'op-1',
        precondition,
        command,
      });
    expect(fits(entries(['a']), commands.editItem)).toBe(true);
    expect(fits(entries(['b']), commands.editItem)).toBe(false);
    expect(fits(entries(['a', 'b']), commands.delete)).toBe(false);
    expect(fits(entries(['a', 'b']), commands.deleteMany)).toBe(true);
    expect(fits(entries(['b', 'a']), commands.deleteMany)).toBe(true);
    expect(fits(entries(['a']), commands.deleteMany)).toBe(false);
    expect(fits(entries(['a', 'b', 'c']), commands.deleteMany)).toBe(false);
    expect(fits({ scope: 'entries', entries: {} }, commands.delete)).toBe(
      false,
    );
    // Inherited keys never count as tokens.
    expect(
      scopedPreconditionFitsCommand({
        operationId: 'op-1',
        precondition: { scope: 'entries', entries: {} },
        command: { kind: 'delete', entryId: 'toString' },
      }),
    ).toBe(false);
  });

  it('rejects extra fields, a classic string precondition and malformed tokens', () => {
    const base = {
      operationId: 'op-1',
      precondition: epoch,
      command: commands.createItem,
    };
    expect(validRequest(base)).toBe(true);
    for (const invalid of [
      { ...base, extra: true },
      { ...base, precondition: 'classic-token' },
      { ...base, precondition: { ...epoch, extra: 1 } },
      { ...base, precondition: { scope: 'epoch' } },
      { ...base, precondition: { scope: 'epoch', epoch: '' } },
      { ...base, precondition: { scope: 'epoch', epoch: 'a b' } },
      { ...base, command: { ...commands.createItem, entryId: 'a' } },
      {
        ...base,
        precondition: { scope: 'entries', entries: { 'a b': 't' } },
        command: commands.delete,
      },
      {
        ...base,
        precondition: { ...order, entries: {} },
        command: commands.reorder,
      },
      { operationId: 'op-1', command: commands.createItem },
    ])
      expect(validRequest(invalid), JSON.stringify(invalid)).toBe(false);
  });
});

describe('scoped entries response', () => {
  const page = contractExamples['streams.scopedEntries'].validResponse;

  it('carries every classic field plus epoch and the order and entry tokens', () => {
    expect(validPage(page)).toBe(true);
    expect(isScopedStreamEntriesResponse(page)).toBe(true);
    // The classic page is a strict subset; it is not a scoped page.
    const {
      epoch: _epoch,
      orderPrecondition: _order,
      entryPreconditions: _entries,
      ...classic
    } = page;
    void [_epoch, _order, _entries];
    expect(isStreamEntriesResponse(classic)).toBe(true);
    expect(isStreamEntriesResponse(page)).toBe(false);
    expect(isScopedStreamEntriesResponse(classic)).toBe(false);
  });

  it('demands entry tokens for exactly the IDs of the order', () => {
    expect(
      isScopedStreamEntriesResponse({ ...page, entryPreconditions: {} }),
    ).toBe(false);
    expect(
      isScopedStreamEntriesResponse({
        ...page,
        entryPreconditions: { ...page.entryPreconditions, other: 't' },
      }),
    ).toBe(false);
    expect(validPage({ ...page, extra: true })).toBe(false);
    expect(validPage({ ...page, epoch: '' })).toBe(false);
  });

  it('registers both routes as implemented cookie routes with unchanged result and error schemas', () => {
    const read = routeContracts.find((r) => r.id === 'streams.scopedEntries');
    const write = routeContracts.find((r) => r.id === 'streams.scopedMutate');
    expect(read).toMatchObject({
      method: 'GET',
      path: '/v1/streams/:streamId/scoped-entries',
      implementationStatus: 'implemented',
    });
    expect(write).toMatchObject({
      method: 'POST',
      path: '/v1/streams/:streamId/scoped-mutations',
      implementationStatus: 'implemented',
    });
    expect(write?.responseSchema).toBe(onlineResultSchema);
    expect(write?.errorResponseSchema).toBe(apiErrorSchema);
    expect(read?.errorResponseSchema).toBe(apiErrorSchema);
  });
});
