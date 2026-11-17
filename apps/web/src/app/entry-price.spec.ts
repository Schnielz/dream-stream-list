import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {
  Entry,
  OnlineCommand,
  OnlineMutationRequest,
  Price,
  StreamEntriesResponse,
} from '@dream-stream/contracts';
import { ApiFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';

/**
 * #202: price at save time (composer and queue only; #250: never in the
 * editor), the editor's price field, checkmark and queue.
 */

const eur = (amountMinor: number): Price => ({ amountMinor, currency: 'EUR' });
const item = (
  entryId: string,
  text: string,
  price?: Price,
  checked = false,
): Entry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2026-01-01',
  content: { text, checked, ...(price ? { price } : {}) },
});
const pageOf = (...entries: Entry[]): StreamEntriesResponse => ({
  precondition: 'p1',
  revision: '1',
  orderRevision: '1',
  order: entries.map((entry) => entry.entryId),
  entries,
});

function setup(page: StreamEntriesResponse, mutateImpl?: () => Promise<never>) {
  const mutate = vi.fn(
    mutateImpl ??
      ((_stream: string, input: OnlineMutationRequest) =>
        Promise.resolve({
          operationId: input.operationId,
          outcome: 'applied',
          precondition: 'p2',
          undo: null,
        })),
  );
  const entries = vi.fn().mockResolvedValue(page);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: { entries, mutate },
      },
    ],
  });
  const state = TestBed.inject(SessionState);
  state.account.set({
    accountId: 'a',
    defaultStreamId: 's',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  const sent = (): OnlineCommand => mutate.mock.calls[0]![1].command;
  return { state, mutate, sent, entries };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: {
      request: (_name: string, callback: () => Promise<unknown>) => callback(),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

// --- Composer: detection at add time only (AC 9) ---------------------------

it('lifts a price out of the text when the composer entry is added, not while typing', async () => {
  const { state, sent } = setup(pageOf());
  await state.select('s');
  state.beginCreate('item');
  state.setDraftText('Milch 1,99 €');
  // Typing or pasting never rewrites the draft.
  expect(state.draft()?.content.text).toBe('Milch 1,99 €');
  await state.saveDraft();
  expect(sent()).toEqual({
    kind: 'create',
    type: 'item',
    content: { text: 'Milch', checked: false, price: eur(199) },
  });
});

it('lifts a whole amount with a currency behind it (#211)', async () => {
  for (const [text, price] of [
    ['Kaffee 5 €', eur(500)],
    ['Kaffee 5€', eur(500)],
    ['Kaffee 5 EUR', eur(500)],
  ] as const) {
    const { state, sent } = setup(pageOf());
    await state.select('s');
    state.beginCreate('item');
    state.setDraftText(text);
    await state.saveDraft();
    expect(sent()).toEqual({
      kind: 'create',
      type: 'item',
      content: { text: 'Kaffee', checked: false, price },
    });
  }
});

it('keeps text unchanged without a clear single price, with several amounts or when only the price is typed', async () => {
  for (const text of [
    'Milch',
    '5 Äpfel',
    'Milch 1,99 € oder 2,49 €',
    '12,99 €',
    'Version 1.2.3',
  ]) {
    const { state, sent } = setup(pageOf());
    await state.select('s');
    state.beginCreate('item');
    state.setDraftText(text);
    await state.saveDraft();
    expect(sent()).toEqual({
      kind: 'create',
      type: 'item',
      content: { text, checked: false },
    });
  }
});

it('never reads a date as a price (#247: it becomes the due instead)', async () => {
  const { state, sent } = setup(pageOf());
  await state.select('s');
  state.beginCreate('item');
  state.setDraftText('Treffen 13.11.2026');
  await state.saveDraft();
  expect(sent()).toEqual({
    kind: 'create',
    type: 'item',
    content: { text: 'Treffen', checked: false, due: { date: '2026-11-13' } },
  });
});

it('never detects a price in a heading', async () => {
  const { state, sent } = setup(pageOf());
  await state.select('s');
  state.beginCreate('heading');
  state.setDraftText('Angebote 1,99 €');
  await state.saveDraft();
  expect(sent()).toEqual({
    kind: 'create',
    type: 'heading',
    content: { text: 'Angebote 1,99 €' },
  });
});

it('keeps the typed text in the draft when the save is rejected (no silent rewrite)', async () => {
  const { state } = setup(pageOf(), () => Promise.reject(new ApiFailure(409)));
  await state.select('s');
  state.beginCreate('item');
  state.setDraftText('Milch 1,99 €');
  await state.saveDraft();
  expect(state.needsReview()).toBe(true);
  expect(state.draft()?.content).toEqual({
    text: 'Milch 1,99 €',
    checked: false,
  });
});

it('keeps the price while the composer text and checkbox type change', async () => {
  const { state } = setup(pageOf());
  await state.select('s');
  state.beginCreate('item');
  state.setDraftText('Milch');
  state.switchCreateType();
  state.switchCreateType();
  expect(state.draft()?.content).toEqual({ text: 'Milch', checked: false });
});

// --- Editing (AC 9, 12, 13) ------------------------------------------------

it('keeps a typed amount as text when editing an entry without price (#250: no detection in the editor)', async () => {
  const { state, sent } = setup(pageOf(item('i', 'Milch')));
  await state.select('s');
  state.beginEdit(state.entries()[0]!);
  state.setDraftText('Milch 1,99 €');
  await state.saveDraft();
  expect(sent()).toEqual({
    kind: 'edit',
    entryId: 'i',
    type: 'item',
    content: { text: 'Milch 1,99 €', checked: false },
  });
});

it('keeps „Treffen 20 €“ as text and the existing price field unchanged (#250)', async () => {
  const { state, sent } = setup(pageOf(item('i', 'Treffen', eur(1500))));
  await state.select('s');
  state.beginEdit(state.entries()[0]!);
  state.setDraftText('Treffen 20 €');
  await state.saveDraft();
  expect(sent()).toEqual({
    kind: 'edit',
    entryId: 'i',
    type: 'item',
    content: { text: 'Treffen 20 €', checked: false, price: eur(1500) },
  });
});

it('sets a price only via the price field in the editor (#250)', async () => {
  const { state, sent } = setup(pageOf(item('i', 'Treffen 20 €')));
  await state.select('s');
  state.beginEdit(state.entries()[0]!);
  state.setPriceText('20');
  await state.saveDraft();
  expect(sent()).toEqual({
    kind: 'edit',
    entryId: 'i',
    type: 'item',
    content: { text: 'Treffen 20 €', checked: false, price: eur(2000) },
  });
});

it('never overwrites a set price: the text keeps the amount', async () => {
  const { state, sent } = setup(pageOf(item('i', 'Milch', eur(299))));
  await state.select('s');
  state.beginEdit(state.entries()[0]!);
  state.setDraftText('Milch 1,99 € (Angebot)');
  await state.saveDraft();
  expect(sent()).toEqual({
    kind: 'edit',
    entryId: 'i',
    type: 'item',
    content: {
      text: 'Milch 1,99 € (Angebot)',
      checked: false,
      price: eur(299),
    },
  });
});

it('does not detect again after the person emptied the price field of an entry that had one', async () => {
  const { state, sent } = setup(
    pageOf(item('i', 'Milch 2,00 € Rabatt', eur(299))),
  );
  await state.select('s');
  state.beginEdit(state.entries()[0]!);
  state.setPriceText('');
  await state.saveDraft();
  expect(sent()).toEqual({
    kind: 'edit',
    entryId: 'i',
    type: 'item',
    content: { text: 'Milch 2,00 € Rabatt', checked: false },
  });
});

it.each(['reload', 'conflict'] as const)(
  'preserves an explicit price removal through %s and review after concurrent removal',
  async (path) => {
    const text = 'Milch 2,00 € Rabatt';
    const { state, mutate, entries } = setup(pageOf(item('i', text, eur(299))));
    await state.select('s');
    state.beginEdit(state.entries()[0]!);
    state.setPriceText('');
    entries.mockResolvedValue({
      ...pageOf(item('i', text)),
      precondition: 'p-new',
    });
    if (path === 'conflict') {
      mutate.mockRejectedValueOnce(new ApiFailure(409));
      await state.saveDraft();
    } else await state.reloadEntries();
    expect(state.needsReview()).toBe(true);
    expect(state.priceField().text).toBe('');
    expect(state.draft()?.content).toEqual({ text, checked: false });
    const callsBeforeReview = mutate.mock.calls.length;
    await state.saveDraft();
    expect(mutate).toHaveBeenCalledTimes(callsBeforeReview);
    state.reviewDraft();
    await state.saveDraft();
    expect(mutate.mock.lastCall?.[1]).toMatchObject({
      precondition: 'p-new',
      command: {
        kind: 'edit',
        entryId: 'i',
        content: { text, checked: false },
      },
    });
    expect(mutate.mock.lastCall?.[1].command).not.toHaveProperty(
      'content.price',
    );
  },
);

it('does not detect a price after a concurrent price change and review (#250)', async () => {
  const text = 'Milch 2,00 € Rabatt';
  const { state, entries, sent } = setup(pageOf(item('i', text)));
  await state.select('s');
  state.beginEdit(state.entries()[0]!);
  entries.mockResolvedValue(pageOf(item('i', text, eur(299))));
  await state.reloadEntries();
  state.reviewDraft();
  await state.saveDraft();
  expect(sent()).toMatchObject({ content: { text, checked: false } });
  expect(sent()).not.toHaveProperty('content.price');
});

it('does not redetect after setting and explicitly clearing a price on an originally unpriced draft', async () => {
  const text = 'Milch 2,00 € Rabatt';
  const { state, sent } = setup(pageOf(item('i', text)));
  await state.select('s');
  state.beginEdit(state.entries()[0]!);
  state.setPriceText('2,99');
  state.setPriceText('');
  await state.saveDraft();
  expect(sent()).toMatchObject({ content: { text, checked: false } });
  expect(sent()).not.toHaveProperty('content.price');
});

it('never detects in a later edit but still in a composer draft (#250)', async () => {
  const { state, entries, mutate } = setup(
    pageOf(item('i', 'Milch', eur(299))),
  );
  await state.select('s');
  state.beginEdit(state.entries()[0]!);
  state.setPriceText('');
  state.discardDraft();
  entries.mockResolvedValue(pageOf(item('i', 'Milch')));
  await state.reloadEntries();
  state.beginEdit(state.entries()[0]!);
  state.setDraftText('Milch 2,00 €');
  await state.saveDraft();
  expect(mutate.mock.lastCall?.[1].command).toMatchObject({
    content: { text: 'Milch 2,00 €', checked: false },
  });
  expect(mutate.mock.lastCall?.[1].command).not.toHaveProperty('content.price');
  state.beginCreate('item');
  state.setDraftText('Brot 3,00 €');
  await state.saveDraft();
  expect(mutate.mock.lastCall?.[1].command).toMatchObject({
    content: { text: 'Brot', price: eur(300) },
  });
});

it('keeps the price when only the text is edited', async () => {
  const { state, sent } = setup(pageOf(item('i', 'Milch', eur(199))));
  await state.select('s');
  state.beginEdit(state.entries()[0]!);
  state.setDraftText('Milch 3,5 %');
  await state.saveDraft();
  expect(sent()).toMatchObject({
    content: { text: 'Milch 3,5 %', price: eur(199) },
  });
});

it('fills the price field from the entry and parses 12,99 / 12.99 / 12,99 € into the draft', async () => {
  const { state } = setup(pageOf(item('i', 'Milch', eur(1299))));
  await state.select('s');
  state.beginEdit(state.entries()[0]!);
  expect(state.priceField()).toEqual({
    text: '12,99',
    currency: 'EUR',
    error: null,
  });
  for (const typed of ['12,99', '12.99', '12,99 €', ' 12,99 ']) {
    state.setPriceText(typed);
    expect(state.priceField().error).toBeNull();
    expect((state.draft()?.content as { price?: Price }).price).toEqual(
      eur(1299),
    );
  }
  state.setPriceText('0,5');
  expect((state.draft()?.content as { price?: Price }).price).toEqual(eur(50));
});

it('takes a typed currency over visibly and rewrites the amount when the select changes', async () => {
  const { state } = setup(pageOf(item('i', 'Tee')));
  await state.select('s');
  state.beginEdit(state.entries()[0]!);
  expect(state.priceField().currency).toBe('EUR');
  state.setPriceText('9,50 CHF');
  expect(state.priceField()).toMatchObject({ currency: 'CHF', error: null });
  expect((state.draft()?.content as { price?: Price }).price).toEqual({
    amountMinor: 950,
    currency: 'CHF',
  });
  // Choosing another currency wins over the typed symbol.
  state.setPriceCurrency('GBP');
  expect(state.priceField()).toEqual({
    text: '9,50',
    currency: 'GBP',
    error: null,
  });
  expect((state.draft()?.content as { price?: Price }).price).toEqual({
    amountMinor: 950,
    currency: 'GBP',
  });
});

it('rejects an invalid price with a clear message and saves nothing', async () => {
  const { state, mutate } = setup(pageOf(item('i', 'Milch', eur(199))));
  await state.select('s');
  state.beginEdit(state.entries()[0]!);
  for (const [typed, message] of [
    ['abc', 'ungültig'],
    ['12,345', 'Nachkommastellen'],
    ['-3,00', 'negativ'],
    ['1000000', 'zu groß'],
  ] as const) {
    state.setPriceText(typed);
    expect(state.priceField().error).toContain(message);
    await state.saveDraft();
    expect(mutate).not.toHaveBeenCalled();
    expect(state.writeMessage()).toContain('Nicht gespeichert');
    // The draft keeps the last valid price; the typed text stays visible.
    expect(state.priceField().text).toBe(typed);
    expect(state.draft()).not.toBeNull();
  }
  state.setPriceText('2,49');
  expect(state.priceField().error).toBeNull();
  await state.saveDraft();
  expect(mutate).toHaveBeenCalledOnce();
});

it('has no price field for a create draft or a heading', async () => {
  const { state } = setup(pageOf());
  await state.select('s');
  state.beginCreate('item');
  state.setPriceText('1,99');
  expect(state.draft()?.content).toEqual({ text: '', checked: false });
});

// --- Checkmark and queue never touch the price (AC 13) ---------------------

it('ticks an entry without detecting or dropping a price', async () => {
  // Existing text with an amount but no price must not be converted by a tick.
  const plain = setup(pageOf(item('i', 'Milch 1,99 €')));
  await plain.state.select('s');
  await plain.state.toggle(plain.state.entries()[0]!);
  expect(plain.sent()).toEqual({
    kind: 'edit',
    entryId: 'i',
    type: 'item',
    content: { text: 'Milch 1,99 €', checked: true },
  });
  const priced = setup(pageOf(item('i', 'Milch', eur(199))));
  await priced.state.select('s');
  await priced.state.toggle(priced.state.entries()[0]!);
  expect(priced.sent()).toEqual({
    kind: 'edit',
    entryId: 'i',
    type: 'item',
    content: { text: 'Milch', checked: true, price: eur(199) },
  });
});
