import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { I18n } from './i18n/i18n';
import type {
  AuthResponse,
  Entry,
  OnlineMutationRequest,
} from '@dream-stream/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OfflineCache, type OutboxItem } from './offline-cache';
import { ApiFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamEditor } from './stream-editor';
import { streamFilterStorageKey } from './stream-filter';
import { StreamNav } from './stream-nav';

const account = (accountId: string): AuthResponse => ({
  accountId,
  defaultStreamId: 's',
  authenticationGeneration: '1',
  sessionExpiresAt: '2999-01-01T00:00:00Z',
});
const item = (entryId: string, checked: boolean): Entry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text: `Text ${entryId}`, checked },
});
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
  TestBed.inject(I18n).setLanguage('de');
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
const rowIds = (host: HTMLElement) =>
  [...host.querySelectorAll<HTMLElement>('ul[aria-label] > li')].map(
    (li) => li.dataset['entryId'],
  );
const filterBox = (host: HTMLElement) =>
  [...host.querySelectorAll<HTMLLabelElement>('label')]
    .find((label) => label.textContent?.trim() === 'Abgehakte anzeigen')!
    .querySelector('input')!;
const hint = (host: HTMLElement) =>
  host.querySelector('[data-testid="filter-hint"]')?.textContent?.trim() ?? '';
/** #187: no visible "N abgehakte ausgeblendet · Anzeigen" hint any more. */
const expectNoHiddenHint = (host: HTMLElement) => {
  expect(hint(host)).toBe('');
  expect(
    [...host.querySelectorAll('button')].some(
      (button) => button.textContent?.trim() === 'Anzeigen',
    ),
  ).toBe(false);
};
const announcement = (host: HTMLElement) =>
  [...host.querySelectorAll('p.sr-only[aria-live]')]
    .map((p) => p.textContent?.trim())
    .join('|');
/** The editor's own live region (#184), without the save status. */
const filterAnnouncement = (host: HTMLElement) =>
  host.querySelector('[data-testid="announcement"]')?.textContent?.trim() ?? '';
const checkbox = (host: HTMLElement, id: string) =>
  host.querySelector<HTMLInputElement>(
    `li[data-entry-id="${id}"] input[type="checkbox"]`,
  )!;
const queuedCreate = (
  seq: number,
  text: string,
  checked: boolean,
): OutboxItem => ({
  seq,
  v: 1,
  accountId: 'a',
  streamId: 's',
  createdAt: '2030-01-01T00:00:00Z',
  phase: 'pending',
  kind: 'create',
  command: { kind: 'create', type: 'item', content: { text, checked } },
});
const queuedBox = (host: HTMLElement, text: string) =>
  host.querySelector<HTMLInputElement>(
    `ul[aria-label="Wartende Einträge"] input[aria-label="${text}"]`,
  );
async function setFilter(host: HTMLElement, showChecked: boolean) {
  const box = filterBox(host);
  box.checked = showChecked;
  box.dispatchEvent(new Event('change'));
  await settle();
}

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

describe('stream view filter "Abgehakte anzeigen" (#184)', () => {
  it('shows a checked checkbox with a visible label by default and hides nothing', async () => {
    const host = await setup([heading('h'), item('a', false), item('d', true)]);
    const box = filterBox(host);
    expect(box.type).toBe('checkbox');
    expect(box.checked).toBe(true);
    expect(rowIds(host)).toEqual(['h', 'a', 'd']);
    expect(hint(host)).toBe('');
  });

  it('hides checked items, keeps headings and open items and persists', async () => {
    const host = await setup([
      heading('h'),
      item('a', false),
      item('d', true),
      item('e', true),
    ]);
    await setFilter(host, false);
    expect(rowIds(host)).toEqual(['h', 'a']);
    expectNoHiddenHint(host);
    expect(localStorage.getItem(streamFilterStorageKey('a'))).toBe(
      '{"v":1,"showChecked":false}',
    );
  });

  it('shows hidden items again through the checkbox, focus stays on it', async () => {
    const host = await setup([item('a', false), item('d', true)], {
      hideChecked: true,
    });
    expectNoHiddenHint(host);
    filterBox(host).focus();
    await setFilter(host, true);
    expect(rowIds(host)).toEqual(['a', 'd']);
    expect(filterBox(host).checked).toBe(true);
    expect(document.activeElement).toBe(filterBox(host));
    expect(localStorage.getItem(streamFilterStorageKey('a'))).toContain(
      '"showChecked":true',
    );
  });

  it('uses pending outbox check changes to decide what is checked', async () => {
    const host = await setup([item('a', false), item('d', true)], {
      hideChecked: true,
    });
    const check = (
      entryId: string,
      from: boolean,
      to: boolean,
    ): OutboxItem => ({
      v: 1,
      accountId: 'a',
      streamId: 's',
      createdAt: '2030-01-01T00:00:00Z',
      phase: 'pending',
      kind: 'check',
      entryId,
      text: `Text ${entryId}`,
      from,
      to,
    });
    session.outbox.items.set([
      check('a', false, true),
      check('d', true, false),
    ]);
    await settle();
    expect(rowIds(host)).toEqual(['d']);
    expectNoHiddenHint(host);
  });

  it('hides checked queued creations and keeps open ones', async () => {
    const host = await setup([item('a', false)], { hideChecked: true });
    const create = (
      seq: number,
      text: string,
      checked: boolean,
    ): OutboxItem => ({
      seq,
      v: 1,
      accountId: 'a',
      streamId: 's',
      createdAt: '2030-01-01T00:00:00Z',
      phase: 'pending',
      kind: 'create',
      command: { kind: 'create', type: 'item', content: { text, checked } },
    });
    session.outbox.items.set([
      create(1, 'Wartet offen', false),
      create(2, 'Wartet erledigt', true),
    ]);
    await settle();
    const waiting = host.querySelector('ul[aria-label="Wartende Einträge"]')!;
    expect(waiting.textContent).toContain('Wartet offen');
    expect(waiting.textContent).not.toContain('Wartet erledigt');
    expectNoHiddenHint(host);
  });

  it('hides an item checked while filtered, announces it and focuses the next row', async () => {
    const host = await setup(
      [item('a', false), item('b', false), item('c', false)],
      { hideChecked: true },
    );
    const box = checkbox(host, 'a');
    box.focus();
    box.click();
    await settle();
    expect(rowIds(host)).toEqual(['b', 'c']);
    expect(announcement(host)).toContain('Eintrag abgehakt und ausgeblendet');
    expect(document.activeElement).toBe(checkbox(host, 'b'));
  });

  it('falls back to the previous row, then to the filter checkbox', async () => {
    const host = await setup([item('a', false), item('b', false)], {
      hideChecked: true,
    });
    checkbox(host, 'b').focus();
    checkbox(host, 'b').click();
    await settle();
    expect(document.activeElement).toBe(checkbox(host, 'a'));
    checkbox(host, 'a').click();
    await settle();
    expect(rowIds(host)).toEqual([]);
    expect(document.activeElement).toBe(filterBox(host));
    expectNoHiddenHint(host);
  });

  it('keeps a row with an open editor visible until the draft is saved', async () => {
    const host = await setup([item('a', false), item('b', false)], {
      hideChecked: true,
    });
    session.beginEdit(session.entries()[0]!);
    await settle();
    const done = host.querySelector<HTMLInputElement>(
      'dialog.edit-dialog .edit-check input',
    )!;
    done.checked = true;
    done.dispatchEvent(new Event('change'));
    await settle();
    // Draft says checked, the row (and its unsaved draft) stays.
    expect(rowIds(host)).toEqual(['a', 'b']);
    expect(
      host.querySelector('dialog.edit-dialog form.edit-form'),
    ).not.toBeNull();
    await session.saveDraft();
    await settle();
    expect(rowIds(host)).toEqual(['b']);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('searches only the visible entries', async () => {
    const host = await setup([item('a', false), item('d', true)], {
      hideChecked: true,
    });
    const toggle = host.querySelector<HTMLButtonElement>('.search-toggle')!;
    toggle.click();
    await settle();
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'Text';
    input.dispatchEvent(new Event('input'));
    await settle();
    expect(
      host.querySelector('[data-testid="match-count"]')?.textContent?.trim(),
    ).toBe('1/1');
    expect(host.querySelectorAll('mark')).toHaveLength(1);
  });

  it('suspends the filter for a checked overview hit without changing the preference', async () => {
    const host = await setup([item('a', false), item('d', true)], {
      hideChecked: true,
    });
    TestBed.inject(StreamNav).searchHandoff.set({
      streamId: 's',
      entryId: 'd',
      query: 'Text d',
    });
    await settle();
    expect(rowIds(host)).toEqual(['a', 'd']);
    expect(hint(host)).toBe('Filter für diesen Treffer ausgesetzt');
    expect(host.querySelector('mark.active-match')?.closest('li')).toBe(
      host.querySelector('li[data-entry-id="d"]'),
    );
    expect(localStorage.getItem(streamFilterStorageKey('a'))).toBe(
      '{"v":1,"showChecked":false}',
    );
    // A later visit uses the stored preference again.
    fixture.destroy();
    TestBed.inject(I18n).setLanguage('de');
    fixture = TestBed.createComponent(StreamEditor);
    fixture.autoDetectChanges();
    await settle();
    expect(rowIds(fixture.nativeElement as HTMLElement)).toEqual(['a']);
  });

  it('does not suspend the filter for a visible overview hit', async () => {
    const host = await setup([item('a', false), item('d', true)], {
      hideChecked: true,
    });
    TestBed.inject(StreamNav).searchHandoff.set({
      streamId: 's',
      entryId: 'a',
      query: 'Text a',
    });
    await settle();
    expect(rowIds(host)).toEqual(['a']);
    expectNoHiddenHint(host);
  });

  it('applies each account its own preference', async () => {
    const host = await setup([item('a', false), item('d', true)], {
      hideChecked: true,
    });
    expect(rowIds(host)).toEqual(['a']);
    session.account.set(account('b'));
    await settle();
    expect(filterBox(host).checked).toBe(true);
    expect(rowIds(host)).toEqual(['a', 'd']);
    session.account.set(account('a'));
    await settle();
    expect(rowIds(host)).toEqual(['a']);
  });

  it('drops selected entries that become hidden from the selection', async () => {
    const host = await setup([item('a', false), item('d', true)]);
    const menu = host.querySelector<HTMLButtonElement>(
      'li[data-entry-id="d"] .menu-trigger',
    )!;
    menu.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    [...host.querySelectorAll<HTMLButtonElement>('.entry-actions button')]
      .find((button) => button.textContent?.trim() === 'Auswählen')!
      .click();
    await settle();
    expect(host.querySelector('.selection-bar strong')?.textContent).toBe(
      '1 ausgewählt',
    );
    await setFilter(host, false);
    expect(host.querySelector('.selection-bar strong')?.textContent).toBe(
      '0 ausgewählt',
    );
  });

  it('moves by keyboard past visible rows and keeps hidden entries in the order', async () => {
    const host = await setup(
      [item('a', false), item('x', true), item('b', false)],
      { hideChecked: true },
    );
    const handle = host.querySelector<HTMLButtonElement>(
      'li[data-entry-id="b"] .drag-handle',
    )!;
    handle.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }),
    );
    await settle();
    const reorder = api.mutate.mock.calls
      .map(([, input]) => input.command)
      .find((command) => command.kind === 'reorder');
    expect(reorder).toEqual({ kind: 'reorder', order: ['b', 'a', 'x'] });
    expect(rowIds(host)).toEqual(['b', 'a']);
  });

  it('brings a deleted entry back on undo while filtered', async () => {
    const host = await setup([item('a', false), item('d', true)], {
      hideChecked: true,
    });
    await session.deleteEntry(session.entries()[0]!);
    await settle();
    expect(rowIds(host)).toEqual([]);
    await session.undoDelete();
    await settle();
    expect(rowIds(host)).toEqual(['a']);
    expectNoHiddenHint(host);
  });
  it('checking a queued creation while filtered announces it and focuses the next queued row', async () => {
    const host = await setup([item('a', false)], { hideChecked: true });
    vi.spyOn(session.outbox, 'setQueuedChecked').mockImplementation(
      (target, checked) => {
        session.outbox.items.update((items) =>
          items.map((queued) =>
            queued.seq === target.seq && queued.kind === 'create'
              ? queuedCreate(
                  target.seq ?? 0,
                  queued.command.content.text,
                  checked,
                )
              : queued,
          ),
        );
        return Promise.resolve(true);
      },
    );
    session.outbox.items.set([
      queuedCreate(1, 'Wartet eins', false),
      queuedCreate(2, 'Wartet zwei', false),
    ]);
    await settle();
    queuedBox(host, 'Wartet eins')!.focus();
    queuedBox(host, 'Wartet eins')!.click();
    await settle();
    expect(queuedBox(host, 'Wartet eins')).toBeNull();
    expect(announcement(host)).toContain('Eintrag abgehakt und ausgeblendet');
    expect(document.activeElement).toBe(queuedBox(host, 'Wartet zwei'));
    // The last queued row hands focus to the last visible entry row.
    queuedBox(host, 'Wartet zwei')!.click();
    await settle();
    expect(document.activeElement).toBe(checkbox(host, 'a'));
    expectNoHiddenHint(host);
  });

  it('announces a row hidden by saving the editor neutrally', async () => {
    const host = await setup([item('a', false), item('b', false)], {
      hideChecked: true,
    });
    session.beginEdit(session.entries()[0]!);
    await settle();
    session.setDraftChecked(true);
    await session.saveDraft();
    await settle();
    expect(rowIds(host)).toEqual(['b']);
    expect(filterAnnouncement(host)).toBe('Eintrag ausgeblendet');
  });

  it('does not announce a check made elsewhere as a local check', async () => {
    const host = await setup([item('a', false), item('b', false)], {
      hideChecked: true,
    });
    filterBox(host).focus();
    api.remote((list) =>
      list.map((entry) => (entry.entryId === 'b' ? item('b', true) : entry)),
    );
    await session.reloadEntries();
    await settle();
    expect(rowIds(host)).toEqual(['a']);
    expect(filterAnnouncement(host)).toBe('');
    expect(document.activeElement).toBe(filterBox(host));
  });

  it('moves focus out of a row hidden elsewhere and says why', async () => {
    const host = await setup([item('a', false), item('b', false)], {
      hideChecked: true,
    });
    checkbox(host, 'b').focus();
    api.remote((list) =>
      list.map((entry) => (entry.entryId === 'b' ? item('b', true) : entry)),
    );
    await session.reloadEntries();
    await settle();
    expect(rowIds(host)).toEqual(['a']);
    expect(document.activeElement).toBe(checkbox(host, 'a'));
    expect(filterAnnouncement(host)).toBe('Eintrag ausgeblendet');
  });

  it('does not pull focus back into the list once it left the editor', async () => {
    const host = await setup([item('a', false), item('b', false)], {
      hideChecked: true,
    });
    checkbox(host, 'b').focus();
    // A click into empty space: focus goes to the body.
    checkbox(host, 'b').blur();
    expect(document.activeElement).toBe(document.body);
    api.remote((list) =>
      list.map((entry) => (entry.entryId === 'b' ? item('b', true) : entry)),
    );
    await session.reloadEntries();
    await settle();
    expect(rowIds(host)).toEqual(['a']);
    expect(document.activeElement).toBe(document.body);
  });
});

describe('reorder animation (#184, AC 11)', () => {
  let animated: { id: string; frames: Keyframe[] }[];
  const rect = (top: number, height: number) =>
    ({
      top,
      bottom: top + height,
      height,
      left: 0,
      right: 390,
      width: 390,
      x: 0,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;
  beforeEach(() => {
    animated = [];
    // jsdom has neither layout nor the Web Animations API.
    Element.prototype.animate = function (this: Element, frames) {
      animated.push({
        id: (this as HTMLElement).dataset['entryId'] ?? '',
        frames: frames as Keyframe[],
      });
      return { cancel: vi.fn(), onfinish: null } as unknown as Animation;
    };
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        if (!this.matches('li[data-entry-id]')) return rect(0, 800);
        const rows = [...this.parentElement!.children];
        return rect(rows.indexOf(this) * 40, 40);
      },
    );
  });
  afterEach(() => {
    delete (Element.prototype as Partial<Element>).animate;
    vi.restoreAllMocks();
  });
  const press = (host: HTMLElement, id: string, key: string) => {
    const handle = host.querySelector<HTMLButtonElement>(
      `li[data-entry-id="${id}"] .drag-handle`,
    )!;
    handle.focus();
    handle.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    return handle;
  };

  it('glides the rows of a keyboard move past a hidden entry', async () => {
    const host = await setup(
      [item('a', false), item('x', true), item('b', false)],
      { hideChecked: true },
    );
    const handle = press(host, 'b', 'ArrowUp');
    await settle();
    expect(rowIds(host)).toEqual(['b', 'a']);
    expect(animated).toEqual([
      {
        id: 'b',
        frames: [
          { transform: 'translateY(40px)' },
          { transform: 'translateY(0)' },
        ],
      },
      {
        id: 'a',
        frames: [
          { transform: 'translateY(-40px)' },
          { transform: 'translateY(0)' },
        ],
      },
    ]);
    // The moved row keeps the focus.
    expect(document.activeElement).toBe(handle);
  });

  it('does not animate with reduced motion', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const host = await setup([item('a', false), item('b', false)]);
    press(host, 'b', 'ArrowUp');
    await settle();
    expect(rowIds(host)).toEqual(['b', 'a']);
    expect(animated).toEqual([]);
  });

  it('leaves a delete Undo to the expand animation (no double motion)', async () => {
    const host = await setup([
      item('a', false),
      item('b', false),
      item('c', false),
    ]);
    await session.deleteEntry(session.entries()[0]!);
    await settle();
    await session.undoDelete();
    await settle();
    expect(rowIds(host)).toEqual(['a', 'b', 'c']);
    // The restored row expands (AC 10) and pushes b and c smoothly.
    expect(animated).toEqual([]);
  });

  it('does not animate the reload after a rejected move, even if the order changed elsewhere', async () => {
    const host = await setup([
      item('a', false),
      item('b', false),
      item('c', false),
    ]);
    // Another device reversed the list; this move is rejected as stale.
    api.remote((list) => [...list].reverse());
    api.mutate.mockImplementationOnce(() =>
      Promise.reject(new ApiFailure(409)),
    );
    press(host, 'c', 'ArrowUp');
    await settle();
    expect(session.needsReview()).toBe(true);
    expect(rowIds(host)).toEqual(['c', 'b', 'a']);
    expect(animated).toEqual([]);
  });

  it('does not pull focus back to the moved row after the user left it while saving', async () => {
    const host = await setup([item('a', false), item('b', false)]);
    const handle = press(host, 'b', 'ArrowUp');
    // A click into empty space while the move is still being saved.
    handle.blur();
    expect(document.activeElement).toBe(document.body);
    await settle();
    expect(rowIds(host)).toEqual(['b', 'a']);
    expect(document.activeElement).toBe(document.body);
  });

  it('does not animate an order change made elsewhere', async () => {
    const host = await setup([item('a', false), item('b', false)]);
    api.remote((list) => [...list].reverse());
    await session.reloadEntries();
    await settle();
    expect(rowIds(host)).toEqual(['b', 'a']);
    expect(animated).toEqual([]);
  });

  describe('scroll position', () => {
    /** Rows of 40 px in a 400 px frame, scrolled by `scrollTop`. */
    let viewport: HTMLElement;
    let revealed: string[];
    const letters = 'abcdefghijklmnopqrstuvwx'.split('');
    const scrolled = async (scrollTop: number): Promise<HTMLElement> => {
      const host = await setup(letters.map((id) => item(id, false)));
      viewport = host.querySelector<HTMLElement>('.stream-scroll')!;
      let top = scrollTop;
      Object.defineProperty(viewport, 'scrollTop', {
        configurable: true,
        get: () => top,
        set: (value: number) => {
          top = Math.max(0, Math.min(value, viewport.scrollHeight - 400));
        },
      });
      Object.defineProperty(viewport, 'scrollHeight', {
        configurable: true,
        get: () => rowIds(host).length * 40,
      });
      Object.defineProperty(viewport, 'clientHeight', {
        configurable: true,
        get: () => 400,
      });
      // Sets the anchor and follow mode like a user scroll.
      viewport.dispatchEvent(new Event('scroll'));
      return host;
    };
    const topOf = (host: HTMLElement, id: string) =>
      host
        .querySelector<HTMLElement>(`li[data-entry-id="${id}"]`)!
        .getBoundingClientRect().top;
    const frame = () =>
      new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    beforeEach(() => {
      revealed = [];
      vi.spyOn(
        HTMLElement.prototype,
        'getBoundingClientRect',
      ).mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains('stream-scroll')) return rect(0, 400);
        if (!this.matches('li[data-entry-id]')) return rect(0, 800);
        const rows = [...this.parentElement!.children];
        const list = this.closest<HTMLElement>('.stream-scroll')!;
        return rect(rows.indexOf(this) * 40 - list.scrollTop, 40);
      });
      // Nearest scroll: brings the row's top edge to the frame top.
      HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
        revealed.push(this.dataset['entryId'] ?? '');
        viewport.scrollTop += this.getBoundingClientRect().top;
      };
    });
    afterEach(() => {
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
    });

    it('anchors on a row that did not move when the reload brings rows inserted above', async () => {
      const host = await scrolled(120);
      // f sits 80 px below the frame top and is not part of the move.
      expect(topOf(host, 'f')).toBe(80);
      const apply = api.mutate.getMockImplementation()!;
      api.mutate.mockImplementationOnce(async (stream, input) => {
        const result = await apply(stream, input);
        // Another device added a row at the top meanwhile.
        api.remote((list) => [item('z', false), ...list]);
        return result;
      });
      press(host, 'e', 'ArrowUp');
      await settle();
      expect(rowIds(host).slice(0, 6)).toEqual(['z', 'a', 'b', 'c', 'e', 'd']);
      expect(topOf(host, 'f')).toBe(80);
    });

    it('treats the next poll after a failed reload as an ordinary render', async () => {
      const host = await scrolled(120);
      // d is the anchor at the frame top.
      expect(topOf(host, 'd')).toBe(0);
      api.entries.mockImplementationOnce(() =>
        Promise.reject(new ApiFailure(500)),
      );
      press(host, 'e', 'ArrowUp');
      await settle();
      // Saved, but the new order could not be read yet.
      expect(rowIds(host).slice(0, 5)).toEqual(['a', 'b', 'c', 'd', 'e']);
      // Elsewhere: a row added at the top, g and h (on screen) swapped.
      api.remote((list) => {
        const ids = list.map((entry) => entry.entryId);
        const [g, h] = [ids.indexOf('g'), ids.indexOf('h')];
        const next = [...list];
        [next[g], next[h]] = [next[h]!, next[g]!];
        return [item('z', false), ...next];
      });
      await session.reloadEntries();
      await settle();
      expect(rowIds(host).slice(0, 9).join('')).toBe('zabcedfhg');
      expect(animated).toEqual([]);
      // Ordinary anchor correction: the anchor row stays put.
      expect(topOf(host, 'd')).toBe(0);
    });

    it('does not snap back to the bottom after revealing a moved row', async () => {
      // At the bottom (following): rows o..x visible, o at the frame top.
      const host = await scrolled(560);
      expect(topOf(host, 'o')).toBe(0);
      press(host, 'o', 'ArrowUp');
      await settle();
      await frame();
      expect(rowIds(host).slice(13, 15)).toEqual(['o', 'n']);
      expect(revealed).toEqual(['o']);
      // Revealed at the frame top and still there one frame later.
      expect(viewport.scrollTop).toBe(520);
      expect(topOf(host, 'o')).toBe(0);
    });

    it('does not reveal the moved row once the user focused another row', async () => {
      const host = await scrolled(120);
      press(host, 'd', 'ArrowUp');
      const other = host.querySelector<HTMLButtonElement>(
        'li[data-entry-id="g"] .menu-trigger',
      )!;
      other.focus();
      await settle();
      expect(rowIds(host).slice(2, 4)).toEqual(['d', 'c']);
      expect(revealed).toEqual([]);
      expect(viewport.scrollTop).toBe(120);
      expect(document.activeElement).toBe(other);
    });

    it('reveals the moved row while it keeps the focus', async () => {
      const host = await scrolled(120);
      const handle = press(host, 'd', 'ArrowUp');
      await settle();
      expect(revealed).toEqual(['d']);
      expect(topOf(host, 'd')).toBe(0);
      expect(document.activeElement).toBe(handle);
    });
  });
});

describe('checking an item shows no transient editor (#187)', () => {
  /** Holds the next mutation until `release` is called. */
  function holdMutation() {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const original = api.mutate.getMockImplementation()!;
    api.mutate.mockImplementationOnce(async (stream, input) => {
      await held;
      return original(stream, input);
    });
    return () => release();
  }
  const composer = (host: HTMLElement) =>
    host.querySelector<HTMLTextAreaElement>(
      'section[aria-label="Composer"] textarea',
    );

  for (const hideChecked of [false, true]) {
    it(`keeps editor and composer unchanged while the check is saved (checked items ${hideChecked ? 'hidden' : 'shown'})`, async () => {
      const host = await setup([item('a', false), item('b', false)], {
        hideChecked,
      });
      const release = holdMutation();
      checkbox(host, 'a').click();
      await settle();
      expect(session.saving()).toBe(true);
      expect(host.querySelector('form.edit-form')).toBeNull();
      expect(composer(host)?.value).toBe('');
      expect(composer(host)?.getAttribute('aria-label')).toBe('Neuer Eintrag');
      release();
      await settle();
      expect(session.saving()).toBe(false);
      expect(host.querySelector('form.edit-form')).toBeNull();
      expect(rowIds(host)).toEqual(hideChecked ? ['b'] : ['a', 'b']);
      if (!hideChecked) expect(checkbox(host, 'a').checked).toBe(true);
    });
  }

  it('shows the kept draft for review when the check is rejected', async () => {
    const host = await setup([item('a', false), item('b', false)]);
    api.mutate.mockImplementationOnce(() =>
      Promise.reject(new ApiFailure(409)),
    );
    checkbox(host, 'a').click();
    await settle();
    expect(session.needsReview()).toBe(true);
    const form = host.querySelector('dialog.edit-dialog[open] form.edit-form');
    expect(form).not.toBeNull();
    expect(
      form!.querySelector<HTMLInputElement>('.edit-check input')!.checked,
    ).toBe(true);
  });
});
