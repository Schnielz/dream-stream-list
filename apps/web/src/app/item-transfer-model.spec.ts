import { describe, expect, it } from 'vitest';
import type { Entry, ItemTransferTarget } from '@dream-stream/contracts';
import {
  envelopeTooLarge,
  filterTargets,
  targetLabel,
  transferBlockReason,
  transferEnvelope,
  transferSelection,
  transferSummary,
  type TransferGateInput,
} from './item-transfer-model';

/** #273 (ADR-34 §6): the pure rules behind „Verschieben“. */
const target = (
  streamId: string,
  name: string,
  shared = false,
): ItemTransferTarget => ({
  streamId,
  name,
  role: 'owner',
  shared,
  precondition: `token-${streamId}`,
});
const item = (entryId: string, text = entryId): Entry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2026-11-21T10:00:00.000Z',
  content: { text, checked: false },
});
const heading = (entryId: string): Entry => ({
  entryId,
  streamId: 's',
  type: 'heading',
  createdAt: '2026-11-21T10:00:00.000Z',
  content: { text: 'Rubrik' },
});
const gate = (change: Partial<TransferGateInput> = {}): TransferGateInput => ({
  selectedCount: 2,
  hasHeading: false,
  online: true,
  editorBusy: false,
  queued: false,
  undoActive: false,
  dragging: false,
  transferOpen: false,
  ...change,
});

describe('transfer selection', () => {
  it('takes the shown items in source order, never hidden ones', () => {
    const shown = [item('a'), item('b'), item('c')];
    // `x` is selected but hidden by the view filter: never transferred.
    const picked = transferSelection(shown, new Set(['c', 'x', 'a']));
    expect(picked).toEqual({ entryIds: ['a', 'c'], hasHeading: false });
  });

  it('flags headings instead of taking a section implicitly', () => {
    const picked = transferSelection(
      [heading('h'), item('a')],
      new Set(['h', 'a']),
    );
    expect(picked).toEqual({ entryIds: ['a'], hasHeading: true });
  });
});

describe('transfer gate', () => {
  it('names every blocking state, headings first', () => {
    expect(transferBlockReason(gate())).toBeNull();
    expect(transferBlockReason(gate({ selectedCount: 0 }))).toBeNull();
    expect(transferBlockReason(gate({ hasHeading: true, online: false }))).toBe(
      'Nur Listeneinträge auswählen',
    );
    expect(transferBlockReason(gate({ online: false }))).toBe(
      'Offline: Verschieben braucht eine Verbindung',
    );
    expect(transferBlockReason(gate({ transferOpen: true }))).toBe(
      'Erst das laufende Verschieben abschließen',
    );
    expect(transferBlockReason(gate({ dragging: true }))).toBe(
      'Erst das Ziehen beenden',
    );
    expect(transferBlockReason(gate({ editorBusy: true }))).toBe(
      'Erst die offene Änderung abschließen',
    );
    expect(transferBlockReason(gate({ queued: true }))).toBe(
      'Erst die Warteschlange senden lassen',
    );
    expect(transferBlockReason(gate({ undoActive: true }))).toBe(
      'Erst die Rückgängig-Frist abwarten',
    );
  });
});

describe('target filter', () => {
  const all = [
    target('s-1', 'Äpfel & Birnen'),
    target('s-2', 'Einkauf'),
    target('s-3', 'GROSSEINKAUF'),
    target('s-4', 'Einkauf', true),
  ];

  it('matches names case-insensitively with German rules', () => {
    expect(filterTargets(all, 'äPF').map((t) => t.streamId)).toEqual(['s-1']);
    expect(filterTargets(all, 'ÄPFEL').map((t) => t.streamId)).toEqual(['s-1']);
    expect(filterTargets(all, ' einkauf ').map((t) => t.streamId)).toEqual([
      's-2',
      's-3',
      's-4',
    ]);
    expect(filterTargets(all, '').length).toBe(4);
    expect(filterTargets(all, 'nichts')).toEqual([]);
  });

  it('keeps identical names apart by ID', () => {
    expect(targetLabel(all[1]!, all)).toBe('Einkauf · s-2');
    expect(targetLabel(all[3]!, all)).toBe('Einkauf · s-4');
    expect(targetLabel(all[0]!, all)).toBe('Äpfel & Birnen');
  });
});

describe('transfer envelope', () => {
  const tokens = { a: '1-a', b: '2-b', c: '3-c' };

  it('sends the source as flag, other targets with their token', () => {
    const request = transferEnvelope({
      operationId: 'op',
      sourceStreamId: 'src',
      entryIds: ['a', 'b'],
      orderPrecondition: '4-order',
      entryPreconditions: tokens,
      targets: [target('src', 'Quelle'), target('t', 'Ziel')],
    });
    expect(request).toEqual({
      operationId: 'op',
      entryIds: ['a', 'b'],
      sourceOrderPrecondition: '4-order',
      entryPreconditions: { a: '1-a', b: '2-b' },
      includeSource: true,
      targets: [{ streamId: 't', precondition: 'token-t' }],
    });
    expect(envelopeTooLarge(request!)).toBe(false);
  });

  it('refuses an entry without a token and flags oversized requests', () => {
    expect(
      transferEnvelope({
        operationId: 'op',
        sourceStreamId: 'src',
        entryIds: ['missing'],
        orderPrecondition: '4-order',
        entryPreconditions: tokens,
        targets: [target('t', 'Ziel')],
      }),
    ).toBeNull();
    const many = Array.from({ length: 300 }, (_, index) =>
      target(`stream-${crypto.randomUUID()}-${index}`, `Ziel ${index}`),
    );
    const big = transferEnvelope({
      operationId: 'op',
      sourceStreamId: 'src',
      entryIds: ['a'],
      orderPrecondition: '4-order',
      entryPreconditions: tokens,
      targets: many,
    });
    expect(envelopeTooLarge(big!)).toBe(true);
  });
});

describe('confirmation summary', () => {
  it('says what happens to the originals, copies, quota and reminders', () => {
    expect(
      transferSummary({
        sourceName: 'Einkauf',
        entryCount: 2,
        targets: [{ name: 'Haus', source: false }],
        withDue: true,
        withImages: true,
      }),
    ).toEqual([
      '2 Einträge verschwinden aus „Einkauf“, sobald alles übertragen ist.',
      'Jeder weitere Stream bekommt eigene Kopien am Ende: „Haus“.',
      'Bildkopien zählen zu deinem Bildkontingent.',
    ]);
    const multi = transferSummary({
      sourceName: 'Einkauf',
      entryCount: 1,
      targets: [
        { name: 'Einkauf', source: true },
        { name: 'Haus', source: false },
      ],
      withDue: true,
      withImages: false,
    });
    expect(multi[0]).toBe('1 Eintrag wandert in „Einkauf“ ans Ende.');
    expect(multi.at(-1)).toContain('mehrere Benachrichtigungen');
    // Only the source: a reorder, no copies, no image or push hint.
    expect(
      transferSummary({
        sourceName: 'Einkauf',
        entryCount: 3,
        targets: [{ name: 'Einkauf', source: true }],
        withDue: true,
        withImages: true,
      }),
    ).toEqual(['3 Einträge wandern in „Einkauf“ ans Ende.']);
  });
});
