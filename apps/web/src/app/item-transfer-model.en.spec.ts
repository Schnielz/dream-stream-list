import { expect, it } from 'vitest';
import { transferBlockReason, transferSummary } from './item-transfer-model';

/**
 * #352 (ADR-39 §4, leaf B): English assertions for the pure item-transfer
 * helpers (no DI needed — `language` is a plain parameter). German is
 * asserted in `item-transfer-model.spec.ts`.
 */
it('gives English block reasons and summary lines', () => {
  expect(
    transferBlockReason(
      {
        selectedCount: 2,
        hasHeading: true,
        online: true,
        editorBusy: false,
        queued: false,
        undoActive: false,
        dragging: false,
        transferOpen: false,
      },
      'en',
    ),
  ).toBe('Select list items only');

  const lines = transferSummary(
    {
      sourceName: 'Shopping',
      entryCount: 2,
      targets: [{ name: 'Garden', source: false }],
      withDue: false,
      withImages: false,
    },
    'en',
  );
  expect(lines[0]).toContain('2 entries');
  expect(lines[0]).toContain('Shopping');
  expect(lines[0]).not.toContain('wandern');
});
