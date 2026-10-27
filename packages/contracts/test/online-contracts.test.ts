import { Ajv } from 'ajv';
import { expect, it } from 'vitest';
import {
  contractExamples,
  isOnlineResult,
  isStreamEntriesResponse,
  onlineCommandSchema,
  type OnlineCommand,
} from '@dream-stream/contracts';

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
