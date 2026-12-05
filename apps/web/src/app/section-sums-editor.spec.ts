import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type {
  AuthResponse,
  Entry,
  OnlineMutationRequest,
  Price,
} from '@dream-stream/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OfflineCache } from './offline-cache';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamEditor } from './stream-editor';
import { streamFilterStorageKey } from './stream-filter';

/** #240: amount sums per heading and for the selection in the editor. */

const account = (accountId: string): AuthResponse => ({
  accountId,
  defaultStreamId: 's',
  authenticationGeneration: '1',
  sessionExpiresAt: '2999-01-01T00:00:00Z',
});
const item = (entryId: string, checked: boolean, price?: Price): Entry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text: `Text ${entryId}`, checked, ...(price ? { price } : {}) },
});
const eur = (amountMinor: number): Price => ({ amountMinor, currency: 'EUR' });
const heading = (entryId: string): Entry => ({
  entryId,
  streamId: 's',
  type: 'heading',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text: `Kopf ${entryId}` },
});

/** In-memory server: applies edits, reorder, delete and undo. */
function server(initial: Entry[]) {
  let entries = initial.map((entry) => structuredClone(entry));
  let deleted: { entry: Entry; at: number }[] = [];
  let version = 0;
  const page = () => ({
    precondition: `p${version}`,
    revision: String(version),
    orderRevision: String(version),
    entries: entries.map((entry) => structuredClone(entry)),
    order: entries.map((entry) => entry.entryId),
  });
  const mutate = vi.fn((_stream: string, input: OnlineMutationRequest) => {
    const command = input.command;
    let undo: { deleteOperationId: string; expiresAt: string } | null = null;
    if (command.kind === 'edit')
      entries = entries.map((entry) =>
        entry.entryId === command.entryId
          ? ({ ...entry, content: command.content } as Entry)
          : entry,
      );
    else if (command.kind === 'reorder')
      entries = command.order.map((id) =>
        entries.find((entry) => entry.entryId === id)!,
      );
    else if (command.kind === 'delete') {
      deleted = entries.flatMap((entry, at) =>
        entry.entryId === command.entryId ? [{ entry, at }] : [],
      );
      entries = entries.filter((entry) => entry.entryId !== command.entryId);
      undo = {
        deleteOperationId: input.operationId,
        expiresAt: new Date(Date.now() + 5_000).toISOString(),
      };
    } else if (command.kind === 'undo') {
      // Restores at the old position, like the real server.
      for (const { entry, at } of deleted) entries.splice(at, 0, entry);
      deleted = [];
    }
    version++;
    return Promise.resolve({
      operationId: input.operationId,
      outcome: 'applied' as const,
      precondition: `p${version}`,
      undo,
    });
  });
  /** A change made elsewhere (another device), seen on the next read. */
  const remote = (change: (list: Entry[]) => Entry[]) => {
    entries = change(entries);
    version++;
  };
  return { entries: vi.fn(() => Promise.resolve(page())), mutate, remote };
}

class FakeCache extends TransferCacheDouble {
  outboxList = vi.fn(() => Promise.resolve([]));
  noticeList = vi.fn(() => Promise.resolve([]));
  saveEntries = vi.fn(() => Promise.resolve());
  readEntries = vi.fn(() => Promise.resolve(null));
  outboxPut = vi.fn(() => Promise.resolve(true));
}

let fixture: ComponentFixture<StreamEditor>;
let session: SessionState;
let api: ReturnType<typeof server>;

async function setup(
  entries: Entry[],
  options: { hideChecked?: boolean } = {},
): Promise<HTMLElement> {
  if (options.hideChecked)
    localStorage.setItem(
      streamFilterStorageKey('a'),
      '{"v":1,"showChecked":false}',
    );
  api = server(entries);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: api },
      { provide: OfflineCache, useValue: new FakeCache() },
    ],
  });
  session = TestBed.inject(SessionState);
  session.account.set(account('a'));
  await session.select('s');
  fixture = TestBed.createComponent(StreamEditor);
  fixture.autoDetectChanges();
  await settle();
  return fixture.nativeElement as HTMLElement;
}
/** Lets writes, reloads, renders and the deferred announcement finish. */
async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}
const checkbox = (host: HTMLElement, id: string) =>
  host.querySelector<HTMLInputElement>(
    `li[data-entry-id="${id}"] input[type="checkbox"]`,
  )!;
const sumOf = (host: HTMLElement, headingId: string) =>
  host.querySelector(`li[data-entry-id="${headingId}"] .section-sum`);
const visibleSum = (host: HTMLElement, headingId: string) =>
  sumOf(host, headingId)
    ?.querySelector('[aria-hidden="true"]')
    ?.textContent?.trim() ?? null;
async function toggle(host: HTMLElement, id: string, checked: boolean) {
  const box = checkbox(host, id);
  box.checked = checked;
  box.dispatchEvent(new Event('change'));
  await settle();
}
async function select(host: HTMLElement, id: string) {
  host
    .querySelector<HTMLButtonElement>(
      `li[data-entry-id="${id}"] .menu-trigger`,
    )!
    .dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await settle();
  [...host.querySelectorAll<HTMLButtonElement>('.entry-actions button')]
    .find((button) => button.textContent?.trim() === 'Auswählen')!
    .click();
  await settle();
}
const status = (host: HTMLElement) =>
  host.querySelector('.selection-bar [role="status"]');

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
});
afterEach(() => {
  fixture?.destroy();
  vi.unstubAllGlobals();
});

describe('section sums in the editor (#240)', () => {
  const entries = () => [
    item('pre', false, eur(9900)),
    heading('h1'),
    item('a', false, eur(1000)),
    item('b', false, eur(299)),
    item('c', true, eur(5000)),
    heading('h2'),
    item('d', true, eur(700)),
    heading('h3'),
    item('e', false),
  ];

  it('shows the open sum right of the date, hidden text for screen readers', async () => {
    const host = await setup(entries());
    expect(visibleSum(host, 'h1')).toBe('12,99\u00a0€');
    const sum = sumOf(host, 'h1')!;
    expect(sum.previousElementSibling?.classList.contains('created-date')).toBe(
      true,
    );
    expect(sum.querySelector('.sr-only')?.textContent).toBe(
      'Summe offener Beträge 12,99 Euro',
    );
    expect(sum.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it('shows nothing before the first heading, when all are checked or none has a price', async () => {
    const host = await setup(entries());
    expect(sumOf(host, 'h2')).toBeNull();
    expect(sumOf(host, 'h3')).toBeNull();
    expect(host.querySelectorAll('.section-sum').length).toBe(1);
  });

  it('follows ticking and un-ticking immediately', async () => {
    const host = await setup(entries());
    await toggle(host, 'a', true);
    expect(visibleSum(host, 'h1')).toBe('2,99\u00a0€');
    await toggle(host, 'b', true);
    expect(sumOf(host, 'h1')).toBeNull();
    await toggle(host, 'd', false);
    expect(visibleSum(host, 'h2')).toBe('7,00\u00a0€');
    await toggle(host, 'a', false);
    expect(visibleSum(host, 'h1')).toBe('10,00\u00a0€');
  });

  it('is independent of the "Abgehakte anzeigen" filter', async () => {
    const host = await setup(entries(), { hideChecked: true });
    expect(host.querySelector('li[data-entry-id="c"]')).toBeNull();
    expect(visibleSum(host, 'h1')).toBe('12,99\u00a0€');
  });

  it('adds a waiting creation only after the server confirmed it', async () => {
    const host = await setup(entries());
    expect(visibleSum(host, 'h1')).toBe('12,99\u00a0€');
    api.remote((list) => [
      ...list.slice(0, 5),
      item('n', false, eur(1)),
      ...list.slice(5),
    ]);
    await session.select('s');
    await settle();
    expect(visibleSum(host, 'h1')).toBe('13,00\u00a0€');
  });

  it('shows one partial sum per currency', async () => {
    const host = await setup([
      heading('h'),
      item('a', false, eur(100)),
      item('b', false, { amountMinor: 250, currency: 'USD' }),
    ]);
    expect(visibleSum(host, 'h')).toBe('1,00\u00a0€ · 2,50\u00a0$');
  });

  it('keeps the date highlight working next to the sum', async () => {
    const host = await setup(entries());
    const date = host.querySelector(
      'li[data-entry-id="h1"] time.created-date',
    )!;
    expect(date.textContent?.trim()).toMatch(/\d{2}\.\d{2}\.\d{4}/);
  });
});

describe('selection sum (#240)', () => {
  const entries = () => [
    heading('h'),
    item('a', true, eur(1000)),
    item('b', false),
  ];

  it('has its live region before the first amount and fills it without a focusable element', async () => {
    const host = await setup(entries());
    await select(host, 'b');
    const region = status(host)!;
    expect(region).not.toBeNull();
    expect(region.textContent?.trim()).toBe('');
    await select(host, 'a');
    expect(status(host)).toBe(region);
    expect(region.querySelector('[aria-hidden="true"]')?.textContent).toBe(
      'Σ 10,00\u00a0€',
    );
    expect(region.querySelector('.sr-only')?.textContent).toBe(
      'Summe der Auswahl 10,00 Euro',
    );
    // Announcing never takes focus: nothing in the region is focusable.
    expect(region.querySelector('button, a, input, [tabindex]')).toBeNull();
    expect(host.querySelector('.selection-bar strong')?.textContent).toBe(
      '2 ausgewählt',
    );
  });

  it('counts a checked selected item and ignores a selected heading', async () => {
    const host = await setup(entries());
    await select(host, 'h');
    expect(status(host)?.textContent?.trim()).toBe('');
    await select(host, 'a');
    expect(status(host)?.textContent).toContain('Σ 10,00\u00a0€');
  });
});
