import { Ajv } from 'ajv';
import { expect, it } from 'vitest';
import {
  isOnlineResult,
  isStreamCreateResponse,
  isStreamDeleteResponse,
  isStreamEntriesResponse,
  isStreamRenameResponse,
  isValidStreamName,
  onlineCommandSchema,
  type OnlineCommand,
} from '@dream-stream/contracts';
import { contractExamples } from '@dream-stream/contracts/examples';

it('keeps every online command distinct, complete and free of extra fields', () => {
  const validate = new Ajv({ strict: true }).compile(onlineCommandSchema);
  const commands: OnlineCommand[] = [
    {
      kind: 'create',
      type: 'item',
      content: { text: 'Example', checked: false },
    },
    { kind: 'create', type: 'heading', content: { text: 'Heading' } },
    {
      kind: 'edit',
      entryId: 'e',
      type: 'item',
      content: { text: 'Edit', checked: true },
    },
    {
      kind: 'edit',
      entryId: 'h',
      type: 'heading',
      content: { text: 'Edit heading' },
    },
    { kind: 'delete', entryId: 'e' },
    { kind: 'undo', deleteOperationId: 'delete-op' },
  ];
  for (const command of commands) {
    expect(validate(command)).toBe(true);
    expect(validate({ ...command, order: [] })).toBe(false);
  }
  for (const invalid of [
    {
      kind: 'edit',
      entryId: 'e',
      type: 'item',
      content: { text: 'Missing checkbox' },
    },
    {
      kind: 'create',
      type: 'item',
      content: { text: 'Example', checked: 'true' },
    },
    { kind: 'create', type: 'heading', content: { text: 'A\nB' } },
    { kind: 'create', type: 'heading', content: { text: 'h'.repeat(201) } },
    {
      kind: 'edit',
      entryId: 'e',
      type: 'item',
      content: { text: ' ', checked: false },
    },
    { kind: 'undo', entries: [] },
  ])
    expect(validate(invalid)).toBe(false);
});
it('accepts explicit order and batch deletion but rejects ambiguous ID sets', () => {
  const validate = new Ajv({ strict: true }).compile(onlineCommandSchema);
  expect(validate({ kind: 'reorder', order: ['b', 'a'] })).toBe(true);
  expect(validate({ kind: 'deleteMany', entryIds: ['a', 'b'] })).toBe(true);
  for (const command of [
    { kind: 'reorder', order: ['a', 'a'] },
    { kind: 'reorder', order: [''] },
    { kind: 'reorder', order: ['a'], entries: [] },
    { kind: 'deleteMany', entryIds: [] },
    { kind: 'deleteMany', entryIds: ['a', 'a'] },
  ])
    expect(validate(command)).toBe(false);
});
it('uses the wire schema itself for browser runtime guards', () => {
  expect(isOnlineResult(contractExamples['streams.mutate'].validResponse)).toBe(
    true,
  );
  expect(
    isOnlineResult(contractExamples['streams.resolve'].validResponse),
  ).toBe(true);
  expect(isOnlineResult({ operationId: 'x', outcome: 'applied' })).toBe(false);
  expect(
    isOnlineResult({
      ...contractExamples['streams.mutate'].validResponse,
      extra: true,
    }),
  ).toBe(false);
  expect(
    isStreamEntriesResponse(contractExamples['streams.entries'].validResponse),
  ).toBe(true);
  expect(
    isStreamEntriesResponse({
      revision: '0',
      orderRevision: '0',
      order: [],
      entries: [],
    }),
  ).toBe(false);
});

it('validates stream management responses and names for clients', () => {
  const stream = {
    streamId: 's1',
    name: 'Filme',
    createdAt: '2030-01-01T00:00:00Z',
    lastActivityAt: '2030-01-01T00:00:00.000Z',
    role: 'owner',
    revision: '0',
    orderRevision: '0',
  };
  expect(isStreamCreateResponse({ stream })).toBe(true);
  expect(isStreamCreateResponse({ stream: { ...stream, name: '' } })).toBe(
    false,
  );
  expect(isStreamRenameResponse({ stream })).toBe(true);
  expect(isStreamDeleteResponse({ deleted: true, streamId: 's1' })).toBe(true);
  expect(isStreamDeleteResponse({ deleted: false, streamId: 's1' })).toBe(
    false,
  );
  expect(isValidStreamName('Filme & Serien')).toBe(true);
  expect(isValidStreamName(' Filme')).toBe(false);
  expect(isValidStreamName('a\nb')).toBe(false);
  expect(isValidStreamName('x'.repeat(81))).toBe(false);
});
