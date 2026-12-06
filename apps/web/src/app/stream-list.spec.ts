import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONTRACT_LIMITS,
  type Entry,
  type SearchHit,
} from '@dream-stream/contracts';
import { OfflineCache } from './offline-cache';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamList } from './stream-list';
import { StreamNav } from './stream-nav';

const stream = (
  streamId: string,
  name: string,
  overrides: { createdAt?: string; lastActivityAt?: string } = {},
) => {
  const createdAt = overrides.createdAt ?? '2030-01-01T00:00:00Z';
  return {
    streamId,
    name,
    createdAt,
    lastActivityAt: overrides.lastActivityAt ?? createdAt,
    role: 'owner' as const,
    revision: '0',
    orderRevision: '0',
  };
};
const item = (
  entryId: string,
  streamId: string,
  text: string,
  checked = false,
): Entry => ({
  entryId,
  streamId,
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text, checked },
});
const heading = (entryId: string, streamId: string, text: string): Entry => ({
  entryId,
  streamId,
  type: 'heading',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text },
});
const hit = (overrides: Partial<SearchHit> = {}): SearchHit =>
  ({
    streamId: 'garden',
    streamName: 'Garten',
    entryId: 'e1',
    type: 'item',
    checked: false,
    text: 'Grüne Äpfel pflücken',
    ...overrides,
  }) as SearchHit;

function setup(options: {
  search?: (query: string) => Promise<unknown>;
  cached?: Record<string, readonly Entry[]>;
}) {
  const search = vi.fn(
    options.search ??
      (() => Promise.resolve({ hits: [hit()], truncated: false })),
  );
  const readEntries = vi.fn((_account: string, streamId: string) =>
    Promise.resolve(
      options.cached?.[streamId]
        ? {
            entries: options.cached[streamId],
            savedAt: '2030-01-02T14:32:00.000Z',
          }
        : null,
    ),
  );
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: { search } },
      {
        provide: OfflineCache,
        useValue: { ...new TransferCacheDouble(), readEntries },
      },
    ],
  });
  const session = TestBed.inject(SessionState);
  session.account.set({
    accountId: 'a',
    defaultStreamId: 'home',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  session.streams.set([stream('home', 'Einkauf'), stream('garden', 'Garten')]);
  const nav = TestBed.inject(StreamNav);
  const fixture = TestBed.createComponent(StreamList);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const type = (text: string) => {
    const input = host.querySelector<HTMLInputElement>('input[type=search]')!;
    input.value = text;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const settle = async () => {
    await vi.advanceTimersByTimeAsync(300);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const contentSection = () =>
    host.querySelector<HTMLElement>('section[aria-labelledby]');
  return {
    host,
    fixture,
    session,
    nav,
    search,
    readEntries,
    type,
    settle,
    contentSection,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('overview content search (#179)', () => {
  it('keeps stream-name hits and adds a separate „In Einträgen“ section below', async () => {
    const t = setup({});
    t.type('gar');
    const names = t.host.querySelector('ul[aria-label="Streams"]')!;
    expect(names.textContent).toContain('Garten');
    expect(names.textContent).not.toContain('Einkauf');
    await t.settle();
    const section = t.contentSection()!;
    expect(section).not.toBeNull();
    const title = t.host.querySelector(
      `#${section.getAttribute('aria-labelledby')}`,
    );
    expect(title?.textContent?.trim()).toBe('In Einträgen');
    // The name list comes first in document order.
    expect(
      names.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const list = section.querySelector('ul')!;
    expect(list.getAttribute('aria-label')).toBe('Treffer in Einträgen');
  });

  it('debounces typing and searches the trimmed query once', async () => {
    const t = setup({});
    t.type('ä');
    await vi.advanceTimersByTimeAsync(100);
    t.type('äp');
    await vi.advanceTimersByTimeAsync(100);
    t.type(' äpfel ');
    expect(t.search).not.toHaveBeenCalled();
    await t.settle();
    expect(t.search).toHaveBeenCalledTimes(1);
    expect(t.search).toHaveBeenCalledWith('äpfel');
  });

  it('shows stream name, kind, done state and a safely marked snippet', async () => {
    const t = setup({
      search: () =>
        Promise.resolve({
          hits: [
            hit({ text: '<img src=x onerror=alert(1)> äpfel' }),
            hit({
              entryId: 'e2',
              type: 'item',
              checked: true,
              text: 'Äpfel gekauft',
            }),
            hit({
              entryId: 'e3',
              streamId: 'home',
              streamName: 'Einkauf',
              type: 'heading',
              checked: null,
              text: 'ÄPFEL',
            }),
          ],
          truncated: false,
        }),
    });
    t.type('äpfel');
    await t.settle();
    const rows = [...t.contentSection()!.querySelectorAll('li button')];
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toContain('Garten');
    expect(rows[0]!.querySelector('img')).toBeNull();
    expect(rows[0]!.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(
      [...rows[0]!.querySelectorAll('mark')].map((m) => m.textContent),
    ).toEqual(['äpfel']);
    expect(rows[0]!.textContent).toContain('Eintrag');
    expect(rows[1]!.textContent).toContain('Erledigt');
    expect(rows[1]!.classList).toContain('done');
    expect(rows[2]!.textContent).toContain('Einkauf');
    expect(rows[2]!.textContent).toContain('Überschrift');
    expect(rows[2]!.querySelector('mark')?.textContent).toBe('ÄPFEL');
  });

  it('hints at further hits when the result is truncated', async () => {
    const t = setup({
      search: () =>
        Promise.resolve({
          hits: Array.from({ length: 50 }, (_, i) => hit({ entryId: `e${i}` })),
          truncated: true,
        }),
    });
    t.type('äpfel');
    await t.settle();
    expect(t.contentSection()!.querySelectorAll('li button')).toHaveLength(50);
    expect(t.contentSection()!.textContent).toContain('Weitere Treffer');
  });

  it('says so when no entry matches', async () => {
    const t = setup({
      search: () => Promise.resolve({ hits: [], truncated: false }),
    });
    t.type('nichts');
    await t.settle();
    expect(t.contentSection()!.textContent).toContain(
      'Keine Treffer in Einträgen.',
    );
  });

  it('opens the stream of a hit with query and entry for the in-stream search', async () => {
    const t = setup({});
    const open = vi.spyOn(t.nav, 'openSearchHit').mockResolvedValue(true);
    t.type('Äpfel');
    await t.settle();
    t.contentSection()!.querySelector<HTMLButtonElement>('li button')!.click();
    expect(open).toHaveBeenCalledWith('garden', 'e1', 'Äpfel');
  });

  it('searches the read cache offline and marks the result as outdated', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const t = setup({
      cached: {
        garden: [
          heading('h1', 'garden', 'Äpfel'),
          item('i1', 'garden', 'grüne äpfel', true),
          item('i2', 'garden', 'Birnen'),
        ],
      },
    });
    t.type('ÄPFEL');
    await t.settle();
    expect(t.search).not.toHaveBeenCalled();
    const section = t.contentSection()!;
    expect(section.textContent).toContain('veraltet');
    expect(t.host.querySelector('[role=status]')!.textContent).toContain(
      '2 Treffer',
    );
    expect(section.textContent).toContain(
      '1 Stream ist nicht offline gespeichert',
    );
    const rows = [...section.querySelectorAll('li button')];
    expect(rows.map((row) => row.querySelector('mark')?.textContent)).toEqual([
      'Äpfel',
      'äpfel',
    ]);
    expect(rows[0]!.textContent).toContain('Überschrift');
    expect(rows[1]!.textContent).toContain('Erledigt');
  });

  it('falls back to the cache when the server is unreachable', async () => {
    const t = setup({
      search: () => Promise.reject(new NetworkFailure('down')),
      cached: {
        home: [item('i1', 'home', 'Milch')],
        garden: [item('i2', 'garden', 'Hafermilch')],
      },
    });
    t.type('milch');
    await t.settle();
    const section = t.contentSection()!;
    expect(section.textContent).toContain('veraltet');
    expect(section.textContent).not.toContain('nicht offline gespeichert');
    expect(section.querySelectorAll('li button')).toHaveLength(2);
  });

  it('shows a clear hint instead of an empty result without any cache', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const t = setup({ cached: {} });
    t.type('milch');
    await t.settle();
    const section = t.contentSection()!;
    expect(section.textContent).toContain('Offline');
    expect(section.textContent).toContain('nicht auf diesem Gerät gespeichert');
    expect(section.textContent).not.toContain('Keine Treffer');
  });

  it('ends the session on 401 like every other read (ADR-24 §4)', async () => {
    const t = setup({ search: () => Promise.reject(new ApiFailure(401)) });
    t.type('milch');
    await t.settle();
    expect(t.session.account()).toBeNull();
    expect(t.session.message()).toContain('Sitzung abgelaufen');
    // Nothing of the old account's search stays behind.
    expect(t.nav.overviewQuery()).toBe('');
    expect(t.contentSection()).toBeNull();
  });

  it('does not end a newer session for a late 401 of the old one', async () => {
    let reject: (error: unknown) => void = () => undefined;
    const t = setup({
      search: () => new Promise((_resolve, fail) => (reject = fail)),
    });
    t.type('milch');
    await t.settle();
    // Logout and another account signs in while the old request is open.
    t.session['clear']();
    t.session.account.set({
      accountId: 'b',
      defaultStreamId: 'other',
      authenticationGeneration: '1',
      sessionExpiresAt: '2999-01-01',
    });
    t.session.streams.set([stream('other', 'Anderes')]);
    reject(new ApiFailure(401));
    await t.settle();
    expect(t.session.account()?.accountId).toBe('b');
    expect(t.session.message()).not.toContain('Sitzung abgelaufen');
  });

  it('drops a late answer after an account switch', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const t = setup({
      search: () => new Promise((resolve) => (answer = resolve)),
    });
    t.type('privat');
    await t.settle();
    expect(t.contentSection()!.textContent).toContain('Suche läuft');
    t.session.account.set({
      accountId: 'b',
      defaultStreamId: 'other',
      authenticationGeneration: '1',
      sessionExpiresAt: '2999-01-01',
    });
    t.session.streams.set([stream('other', 'Anderes')]);
    t.fixture.detectChanges();
    answer({ hits: [hit({ text: 'privat von a' })], truncated: false });
    await t.settle();
    const section = t.contentSection()!;
    expect(section.querySelectorAll('li button')).toHaveLength(0);
    expect(section.textContent).not.toContain('privat von a');
    expect(section.textContent).not.toContain('Suche läuft');
    expect(section.querySelector('[role=status]')!.textContent.trim()).toBe('');
  });

  it('drops a late answer after the session generation changed', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const t = setup({
      search: () => new Promise((resolve) => (answer = resolve)),
    });
    t.type('privat');
    await t.settle();
    const generation = t.session.sessionGeneration();
    vi.spyOn(t.session, 'sessionGeneration').mockReturnValue(generation + 1);
    answer({ hits: [hit({ text: 'privat alt' })], truncated: false });
    await t.settle();
    const section = t.contentSection()!;
    expect(section.querySelectorAll('li button')).toHaveLength(0);
    expect(section.textContent).not.toContain('privat alt');
  });

  it('ignores an answer that arrives after the overview was destroyed', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const errors = vi.spyOn(console, 'error');
    const t = setup({
      search: () => new Promise((resolve) => (answer = resolve)),
    });
    t.type('privat');
    await t.settle();
    const content = t.fixture.componentInstance['content'];
    const searched = t.fixture.componentInstance['searchedQuery'];
    const writeContent = vi.spyOn(content, 'set');
    const writeQuery = vi.spyOn(searched, 'set');
    t.fixture.destroy();
    answer({ hits: [hit()], truncated: false });
    for (let i = 0; i < 10; i++) await Promise.resolve();
    await vi.advanceTimersByTimeAsync(300);
    expect(writeContent).not.toHaveBeenCalled();
    expect(writeQuery).not.toHaveBeenCalled();
    expect(content().kind).toBe('loading');
    expect(errors).not.toHaveBeenCalled();
  });

  it('limits the search field to the contract query length', () => {
    const t = setup({});
    const input = t.host.querySelector<HTMLInputElement>('input[type=search]')!;
    expect(input.maxLength).toBe(CONTRACT_LIMITS.search.queryMaxLength);
  });

  it('keeps one live region in place before its first message (a11y)', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const t = setup({
      search: () => new Promise((resolve) => (answer = resolve)),
    });
    const region = t.host.querySelector('[role=status]');
    expect(region).not.toBeNull();
    expect(region!.textContent.trim()).toBe('');
    t.type('äpfel');
    await t.settle();
    expect(t.host.querySelector('[role=status]')).toBe(region);
    expect(region!.textContent).toContain('Suche läuft');
    answer({ hits: [hit(), hit({ entryId: 'e2' })], truncated: false });
    await t.settle();
    expect(t.host.querySelector('[role=status]')).toBe(region);
    expect(region!.textContent).toContain('2 Treffer');
    t.type('');
    await t.settle();
    expect(t.host.querySelector('[role=status]')).toBe(region);
    expect(region!.textContent.trim()).toBe('');
  });

  it('drops a late answer for an older query', async () => {
    let answerFirst: (value: unknown) => void = () => undefined;
    const t = setup({
      search: (query) =>
        query === 'alt'
          ? new Promise((resolve) => (answerFirst = resolve))
          : Promise.resolve({
              hits: [hit({ text: 'neu gefunden' })],
              truncated: false,
            }),
    });
    t.type('alt');
    await t.settle();
    t.type('neu');
    await t.settle();
    answerFirst({ hits: [hit({ text: 'alt gefunden' })], truncated: false });
    await t.settle();
    const text = t.contentSection()!.textContent;
    expect(text).toContain('neu gefunden');
    expect(text).not.toContain('alt gefunden');
  });

  it('shows no content section for an empty query', async () => {
    const t = setup({});
    t.type('   ');
    await t.settle();
    expect(t.contentSection()).toBeNull();
    expect(t.search).not.toHaveBeenCalled();
  });
});

describe('overview order (#283 part 1)', () => {
  const names = (t: ReturnType<typeof setup>) =>
    [...t.host.querySelectorAll('ul[aria-label="Streams"] .name')].map(
      (node) => node.textContent,
    );

  it('sorts streams descending by activity, not by creation order', () => {
    const t = setup({});
    t.session.streams.set([
      stream('home', 'Älteste Aktivität', {
        createdAt: '2029-01-01T00:00:00Z',
        lastActivityAt: '2029-06-01T00:00:00.000Z',
      }),
      stream('garden', 'Neueste Aktivität', {
        createdAt: '2029-02-01T00:00:00Z',
        lastActivityAt: '2030-06-01T00:00:00.000Z',
      }),
    ]);
    t.fixture.detectChanges();
    expect(names(t)).toEqual(['Neueste Aktivität', 'Älteste Aktivität']);
  });

  it('ties break by stream createdAt desc, then streamId, and the default stream is not pinned', () => {
    const t = setup({});
    t.session.account.set({
      accountId: 'a',
      defaultStreamId: 'home',
      authenticationGeneration: '1',
      sessionExpiresAt: '2999-01-01',
    });
    const sameActivity = '2029-06-01T00:00:00.000Z';
    t.session.streams.set([
      stream('home', 'Standard (älter erstellt)', {
        createdAt: '2029-01-01T00:00:00Z',
        lastActivityAt: sameActivity,
      }),
      stream('garden', 'Neuer erstellt', {
        createdAt: '2029-02-01T00:00:00Z',
        lastActivityAt: sameActivity,
      }),
    ]);
    t.fixture.detectChanges();
    // Same activity: the later-created stream wins the tie, default or not.
    expect(names(t)).toEqual(['Neuer erstellt', 'Standard (älter erstellt)']);
  });

  it('keeps fallback labels tied to creation order, not the sorted position', () => {
    const t = setup({});
    t.session.streams.set([
      { ...stream('home', ''), lastActivityAt: '2029-01-01T00:00:00.000Z' },
      {
        ...stream('garden', ''),
        createdAt: '2029-02-01T00:00:00Z',
        lastActivityAt: '2030-01-01T00:00:00.000Z',
      },
    ]);
    t.fixture.detectChanges();
    // "garden" is created second (creation-order index 1 -> "Stream 2")
    // but sorts first by activity; its fallback label must stay "Stream 2".
    expect(names(t)).toEqual(['Stream 2', 'Stream 1']);
  });

  it('tolerates a cached stream without lastActivityAt (falls back to createdAt)', () => {
    const t = setup({});
    const legacy = stream('garden', 'Ohne Feld', {
      createdAt: '2030-01-01T00:00:00Z',
    }) as { lastActivityAt?: string };
    delete legacy.lastActivityAt;
    t.session.streams.set([
      stream('home', 'Älter', { createdAt: '2029-01-01T00:00:00Z' }),
      legacy as never,
    ]);
    t.fixture.detectChanges();
    expect(names(t)).toEqual(['Ohne Feld', 'Älter']);
  });
});
