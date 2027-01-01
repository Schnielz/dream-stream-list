import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONTRACT_LIMITS,
  type Entry,
  type Folder,
  type SearchHit,
} from '@dream-stream/contracts';
import { ArchivedStreamsState } from './archived-streams-state';
import { FolderStateService } from './folder-state';
import { OfflineCache } from './offline-cache';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamList } from './stream-list';
import { StreamNav } from './stream-nav';
import { I18n } from './i18n/i18n';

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
const folder = (
  folderId: string,
  name: string,
  createdAt = '2029-01-01T00:00:00Z',
): Folder => ({ folderId, name, createdAt });

function setup(options: {
  search?: (query: string, archive?: string) => Promise<unknown>;
  cached?: Record<string, readonly Entry[]>;
  api?: Record<string, unknown>;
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
      { provide: ReadApi, useValue: { search, ...options.api } },
      {
        provide: OfflineCache,
        useValue: { ...new TransferCacheDouble(), readEntries },
      },
    ],
  });
  const session = TestBed.inject(SessionState);
  TestBed.inject(I18n).setLanguage('de');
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
  const contentSection = () => {
    // #328: aria-labelledby (and the h3 it points to) now only exist with
    // hits; `.idle` still tracks whether a search is running at all, so
    // tests can keep asserting on "is there a content-search area".
    const section = host.querySelector<HTMLElement>('section.content-search');
    return section && !section.classList.contains('idle') ? section : null;
  };
  const folderState = TestBed.inject(FolderStateService);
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
    folderState,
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
    expect(t.search).toHaveBeenCalledWith('äpfel', 'exclude');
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

  it('both empty (no stream name matches and no content hit) shows exactly one combined line', async () => {
    const t = setup({
      search: () => Promise.resolve({ hits: [], truncated: false }),
    });
    t.type('nichts');
    await t.settle();
    const names = t.host.querySelector('ul[aria-label="Streams"]')!;
    expect(names.querySelectorAll('li')).toHaveLength(0);
    const section = t.contentSection()!;
    expect(section.querySelector('h3')).toBeNull();
    expect(section.querySelector('ul.hits')).toBeNull();
    expect(section.textContent?.trim()).toBe('Keine Treffer.');
    expect(section.textContent).not.toContain('Keine Treffer in Einträgen.');
  });

  it('0 content hits with matching stream names omits the heading/list and shows no status text', async () => {
    const t = setup({
      search: () => Promise.resolve({ hits: [], truncated: false }),
    });
    // "gar" matches the stream "Garten", so the stream list is not empty.
    t.type('gar');
    await t.settle();
    const section = t.contentSection()!;
    expect(section.querySelector('h3')).toBeNull();
    expect(section.querySelector('ul.hits')).toBeNull();
    expect(section.querySelector('[role=status]')!.textContent?.trim()).toBe(
      '',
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

  it('offline with 0 hits keeps the stale label visible even with 0 stream matches (uncertainty, not a confirmed empty result)', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const t = setup({ cached: { garden: [item('i1', 'garden', 'Birnen')] } });
    // "nichts" matches neither stream name.
    t.type('nichts');
    await t.settle();
    const names = t.host.querySelector('ul[aria-label="Streams"]')!;
    expect(names.querySelectorAll('li')).toHaveLength(0);
    const section = t.contentSection()!;
    expect(section.querySelector('h3')).toBeNull();
    expect(section.querySelector('ul.hits')).toBeNull();
    expect(section.textContent).toContain('veraltet');
    expect(section.textContent).not.toContain('Keine Treffer.');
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

  it('ties break by stream createdAt desc, then streamId, and the former default stream is nothing special', () => {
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

describe('folder overview (#307, follow-up to ADR-36/#283 part 2)', () => {
  const list = (t: ReturnType<typeof setup>) =>
    t.host.querySelector('ul[aria-label="Streams"]')!;
  const topLevelLabels = (t: ReturnType<typeof setup>) =>
    [...list(t).children].map((li) =>
      li.classList.contains('folder')
        ? li.querySelector('.folder-row .name')!.textContent
        : li.querySelector('.name')!.textContent,
    );

  it('mixes folders and unassigned streams, both ordered by activity', () => {
    const t = setup({});
    t.session.streams.set([
      stream('home', 'Einkauf', { lastActivityAt: '2029-01-01T00:00:00Z' }),
      stream('garden', 'Garten', { lastActivityAt: '2031-01-01T00:00:00Z' }),
    ]);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Projekte', '2030-06-01T00:00:00Z')],
      assignments: [{ streamId: 'garden', folderId: 'f1' }],
    });
    t.fixture.detectChanges();
    // "Projekte" (activity = garden's 2031) first, then "Einkauf" (2029).
    expect(topLevelLabels(t)).toEqual(['Projekte', 'Einkauf']);
    const folderCount = list(t).querySelector('.folder-count')!;
    expect(folderCount.textContent).toContain('1');
  });

  it('shows an empty folder with the stacked icon', () => {
    const t = setup({});
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Leer')],
      assignments: [],
    });
    t.fixture.detectChanges();
    const icon = list(t).querySelector('.folder-icon')!;
    expect(icon.querySelectorAll('.folder-icon-layer')).toHaveLength(3);
    expect(icon.querySelector('.layer-front')!.textContent?.trim()).toBe('L');
  });

  it('#327: a non-empty folder shows its top stream\u2019s avatar on the front of the stacked icon, not the folder initial', () => {
    const t = setup({});
    t.session.streams.set([stream('g', 'Garten')]);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'projekte')],
      assignments: [{ streamId: 'g', folderId: 'f1' }],
    });
    t.fixture.detectChanges();
    const icon = list(t).querySelector('.folder-icon')!;
    expect(icon.querySelectorAll('.folder-icon-layer')).toHaveLength(3);
    expect(icon.querySelector('.layer-front')!.textContent?.trim()).toBe('G');
  });

  it('#327: with several streams in a folder, the most recently active one is the top stream shown', () => {
    const t = setup({});
    t.session.streams.set([
      stream('old', 'Alt', { lastActivityAt: '2030-01-01T00:00:00Z' }),
      stream('new', 'Neu', { lastActivityAt: '2030-06-01T00:00:00Z' }),
    ]);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'projekte')],
      assignments: [
        { streamId: 'old', folderId: 'f1' },
        { streamId: 'new', folderId: 'f1' },
      ],
    });
    t.fixture.detectChanges();
    const icon = list(t).querySelector('.folder-icon')!;
    expect(icon.querySelector('.layer-front')!.textContent?.trim()).toBe('N');
  });

  it('leaves an entered folder that was deleted elsewhere', () => {
    const t = setup({});
    t.session.streams.set([stream('garden', 'Garten')]);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Projekte')],
      assignments: [{ streamId: 'garden', folderId: 'f1' }],
    });
    t.fixture.detectChanges();
    t.nav.enterFolder('f1');
    t.fixture.detectChanges();
    expect(t.nav.currentFolderId()).toBe('f1');
    t.folderState.state.set({ revision: '2', folders: [], assignments: [] });
    t.fixture.detectChanges();
    expect(t.nav.currentFolderId()).toBeNull();
  });

  it('enters a folder on click: shows only its streams and a back header', () => {
    const t = setup({});
    t.session.streams.set([
      stream('home', 'Einkauf'),
      stream('garden', 'Garten'),
    ]);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Projekte')],
      assignments: [{ streamId: 'garden', folderId: 'f1' }],
    });
    t.fixture.detectChanges();
    list(t).querySelector<HTMLElement>('.folder-row')!.click();
    t.fixture.detectChanges();
    expect(t.nav.currentFolderId()).toBe('f1');
    expect(t.host.querySelector('.list-head h2')).toBeNull();
    const title = t.host.querySelector('.folder-title')!;
    expect(title.textContent).toContain('Projekte');
    expect(list(t).textContent).toContain('Garten');
    expect(list(t).textContent).not.toContain('Einkauf');
    expect(list(t).querySelector('.folder')).toBeNull();
    // The back header leaves the folder again.
    t.host.querySelector<HTMLButtonElement>('.back')!.click();
    t.fixture.detectChanges();
    expect(t.nav.currentFolderId()).toBeNull();
  });

  it('search at top level shows matching streams flat with a folder suffix, and name hits as a folder row', () => {
    const t = setup({});
    t.session.streams.set([
      stream('home', 'Nichts Passendes'),
      stream('garden', 'Gartenarbeit'),
      stream('shed', 'Werkzeug'),
    ]);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Garten'), folder('f2', 'Sonstiges')],
      assignments: [
        // "garden" sits in "Sonstiges" (name does NOT match the query),
        // so it must surface as a flat hit with that folder as a suffix.
        { streamId: 'garden', folderId: 'f2' },
        { streamId: 'shed', folderId: 'f1' },
      ],
    });
    t.fixture.detectChanges();
    t.type('garten');
    t.fixture.detectChanges();
    // "Garten" the folder name matches -> shown as a folder row.
    const folders = [...list(t).querySelectorAll('li.folder')];
    expect(folders).toHaveLength(1);
    expect(folders[0]!.querySelector('.folder-row .name')!.textContent).toBe(
      'Garten',
    );
    // "Gartenarbeit" the stream name matches -> shown flat with a suffix.
    const streamRows = [...list(t).querySelectorAll('li:not(.folder)')];
    expect(streamRows.map((li) => li.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining('Gartenarbeit')]),
    );
    const suffix = list(t).querySelector('.folder-suffix')!;
    expect(suffix.textContent).toContain('Sonstiges');
  });

  it('search inside a folder only searches its own streams', () => {
    const t = setup({});
    t.session.streams.set([
      stream('garden', 'Gartenarbeit'),
      stream('shed', 'Werkzeug'),
    ]);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Projekte')],
      assignments: [
        { streamId: 'garden', folderId: 'f1' },
        { streamId: 'shed', folderId: 'f1' },
      ],
    });
    t.fixture.detectChanges();
    t.nav.enterFolder('f1');
    t.fixture.detectChanges();
    t.type('garten');
    t.fixture.detectChanges();
    expect(list(t).textContent).toContain('Gartenarbeit');
    expect(list(t).textContent).not.toContain('Werkzeug');
  });

  it('#328: a query with 0 matches inside a folder renders nothing (no empty message)', () => {
    const t = setup({});
    t.session.streams.set([stream('garden', 'Gartenarbeit')]);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Projekte')],
      assignments: [{ streamId: 'garden', folderId: 'f1' }],
    });
    t.fixture.detectChanges();
    t.nav.enterFolder('f1');
    t.fixture.detectChanges();
    t.type('nichts');
    t.fixture.detectChanges();
    expect(list(t).querySelectorAll('li')).toHaveLength(0);
    expect(list(t).textContent).not.toContain('Keine Streams');
  });

  it('#328: an entered empty folder WITHOUT a query still shows „Keine Streams in diesem Ordner.“', () => {
    const t = setup({});
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Leer')],
      assignments: [],
    });
    t.fixture.detectChanges();
    t.nav.enterFolder('f1');
    t.fixture.detectChanges();
    expect(list(t).textContent).toContain('Keine Streams in diesem Ordner.');
  });

  it('#328: a top-level query with 0 stream matches renders nothing (no empty message)', () => {
    const t = setup({});
    t.type('nichts');
    t.fixture.detectChanges();
    expect(list(t).querySelectorAll('li')).toHaveLength(0);
    expect(list(t).textContent).not.toContain('Kein Stream gefunden.');
  });

  it('assigns a stream to a folder via the row menu and the move dialog', async () => {
    const t = setup({});
    t.session.streams.set([stream('home', 'Einkauf')]);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Projekte')],
      assignments: [],
    });
    t.fixture.detectChanges();
    const assign = vi.spyOn(t.folderState, 'assign').mockImplementation(() => {
      t.folderState.state.set({
        revision: '2',
        folders: [folder('f1', 'Projekte')],
        assignments: [{ streamId: 'home', folderId: 'f1' }],
      });
      return Promise.resolve();
    });
    t.host
      .querySelector<HTMLElement>('[aria-label="Optionen für Einkauf"]')!
      .click();
    t.fixture.detectChanges();
    t.host
      .querySelectorAll<HTMLButtonElement>('.stream-menu button')[1]!
      .click();
    t.fixture.detectChanges();
    const dialog = t.host.querySelector('app-folder-move-dialog dialog')!;
    expect(dialog.textContent).toContain('Projekte');
    [...dialog.querySelectorAll<HTMLButtonElement>('.choices button')]
      .find((b) => b.textContent?.trim() === 'Projekte')!
      .click();
    await Promise.resolve();
    t.fixture.detectChanges();
    expect(assign).toHaveBeenCalledWith('a', 'home', 'f1');
  });

  it('deletes a folder immediately and returns its streams to the top level', async () => {
    const t = setup({});
    t.session.streams.set([stream('home', 'Einkauf')]);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Projekte')],
      assignments: [{ streamId: 'home', folderId: 'f1' }],
    });
    t.fixture.detectChanges();
    const deleteFolder = vi
      .spyOn(t.folderState, 'deleteFolder')
      .mockImplementation(() => {
        t.folderState.state.set({
          revision: '2',
          folders: [],
          assignments: [],
        });
        return Promise.resolve();
      });
    t.host
      .querySelector<HTMLElement>('[aria-label="Menü für Ordner Projekte"]')!
      .click();
    t.fixture.detectChanges();
    t.host
      .querySelectorAll<HTMLButtonElement>('.folder-menu button')[1]!
      .click();
    await Promise.resolve();
    t.fixture.detectChanges();
    expect(deleteFolder).toHaveBeenCalledWith('a', 'f1');
    expect(list(t).querySelector('.folder')).toBeNull();
    expect(topLevelLabels(t)).toEqual(['Einkauf']);
  });

  it('calls the drag-drop handler to assign a stream to the drop target folder', () => {
    const t = setup({});
    t.session.streams.set([stream('home', 'Einkauf')]);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Projekte')],
      assignments: [],
    });
    t.fixture.detectChanges();
    const assign = vi.spyOn(t.folderState, 'assign').mockResolvedValue();
    const component = t.fixture.componentInstance;
    const row = {
      stream: t.session.streams()[0]!,
      label: 'Einkauf',
      isDefault: false,
      folderId: null,
    };
    (
      component as unknown as {
        onDrop: (event: unknown, target: string | null) => void;
      }
    ).onDrop(
      {
        item: { data: row },
        container: {},
        previousContainer: {},
        isPointerOverContainer: true,
      },
      'f1',
    );
    expect(assign).toHaveBeenCalledWith('a', 'home', 'f1');
  });

  it('does nothing when a row is dropped back onto its own folder', () => {
    const t = setup({});
    t.fixture.detectChanges();
    const assign = vi.spyOn(t.folderState, 'assign');
    const component = t.fixture.componentInstance;
    const row = {
      stream: t.session.streams()[0]!,
      label: 'Einkauf',
      isDefault: false,
      folderId: 'f1',
    };
    (
      component as unknown as {
        onDrop: (event: unknown, target: string | null) => void;
      }
    ).onDrop(
      {
        item: { data: row },
        container: {},
        previousContainer: {},
        isPointerOverContainer: true,
      },
      'f1',
    );
    expect(assign).not.toHaveBeenCalled();
  });

  it('does nothing when dropped back into its own (source) container (#321)', () => {
    const t = setup({});
    t.session.streams.set([stream('home', 'Einkauf')]);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Projekte')],
      assignments: [],
    });
    t.fixture.detectChanges();
    const assign = vi.spyOn(t.folderState, 'assign').mockResolvedValue();
    const component = t.fixture.componentInstance;
    const row = {
      stream: t.session.streams()[0]!,
      label: 'Einkauf',
      isDefault: false,
      folderId: null,
    };
    const sameContainer = {};
    (
      component as unknown as {
        onDrop: (event: unknown, target: string | null) => void;
      }
    ).onDrop(
      {
        item: { data: row },
        container: sameContainer,
        previousContainer: sameContainer,
        isPointerOverContainer: true,
      },
      'f1',
    );
    expect(assign).not.toHaveBeenCalled();
  });

  it('does nothing when released while the pointer is no longer over the container (#321)', () => {
    const t = setup({});
    t.session.streams.set([stream('home', 'Einkauf')]);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Projekte')],
      assignments: [],
    });
    t.fixture.detectChanges();
    const assign = vi.spyOn(t.folderState, 'assign').mockResolvedValue();
    const component = t.fixture.componentInstance;
    const row = {
      stream: t.session.streams()[0]!,
      label: 'Einkauf',
      isDefault: false,
      folderId: null,
    };
    (
      component as unknown as {
        onDrop: (event: unknown, target: string | null) => void;
      }
    ).onDrop(
      {
        item: { data: row },
        container: {},
        previousContainer: {},
        isPointerOverContainer: false,
      },
      'f1',
    );
    expect(assign).not.toHaveBeenCalled();
  });

  it('never accepts a drag from a sibling list (#321 noEnter)', () => {
    const t = setup({});
    t.fixture.detectChanges();
    const component = t.fixture.componentInstance as unknown as {
      noEnter: () => boolean;
    };
    expect(component.noEnter()).toBe(false);
  });

  it('moves focus into an opened row menu; Escape closes it and returns focus to its trigger', async () => {
    const t = setup({});
    document.body.appendChild(t.host);
    t.session.streams.set([stream('home', 'Einkauf')]);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Projekte')],
      assignments: [],
    });
    t.fixture.detectChanges();
    for (const label of ['Menü für Ordner Projekte', 'Optionen für Einkauf']) {
      const trigger = t.host.querySelector<HTMLElement>(
        `[aria-label="${label}"]`,
      )!;
      trigger.click();
      t.fixture.detectChanges();
      await t.fixture.whenStable();
      const menu = t.host.querySelector('.folder-menu, .stream-menu')!;
      expect(menu.contains(document.activeElement)).toBe(true);
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
      t.fixture.detectChanges();
      expect(t.host.querySelector('.folder-menu, .stream-menu')).toBeNull();
      expect(document.activeElement).toBe(trigger);
    }
    t.host.remove();
  });

  it('disables folder management while offline', () => {
    const t = setup({});
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Projekte')],
      assignments: [],
    });
    t.session.offlineSince.set('2030-01-01T00:00:00Z');
    t.fixture.detectChanges();
    const newFolderButton = t.host.querySelector<HTMLButtonElement>(
      '[aria-label="Neuer Ordner"]',
    )!;
    expect(newFolderButton.disabled).toBe(true);
    t.host
      .querySelector<HTMLElement>('[aria-label="Menü für Ordner Projekte"]')!
      .click();
    t.fixture.detectChanges();
    const menuButtons = [
      ...t.host.querySelectorAll<HTMLButtonElement>('.folder-menu button'),
    ];
    expect(menuButtons.every((b) => b.disabled)).toBe(true);
  });

  it('deleting the currently entered folder returns to the top level and keeps focus in the list', async () => {
    const t = setup({});
    document.body.appendChild(t.host);
    t.session.streams.set([stream('home', 'Einkauf')]);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Projekte')],
      assignments: [{ streamId: 'home', folderId: 'f1' }],
    });
    t.fixture.detectChanges();
    t.nav.enterFolder('f1');
    t.fixture.detectChanges();
    vi.spyOn(t.folderState, 'deleteFolder').mockImplementation(() => {
      t.folderState.state.set({ revision: '2', folders: [], assignments: [] });
      return Promise.resolve();
    });
    const component = t.fixture.componentInstance as unknown as {
      deleteFolder: (folder: {
        folderId: string;
        name: string;
        createdAt: string;
      }) => Promise<void>;
    };
    await component.deleteFolder({
      folderId: 'f1',
      name: 'Projekte',
      createdAt: '2030-01-01T00:00:00Z',
    });
    t.fixture.detectChanges();
    await t.fixture.whenStable();
    t.fixture.detectChanges();
    expect(t.nav.currentFolderId()).toBeNull();
    expect(t.host.querySelector('.list-head h2')).not.toBeNull();
    expect(document.activeElement).toBe(t.host.querySelector('button.row'));
    t.host.remove();
  });

  it('#340: tapping the folder name opens the rename dialog with „Ordner löschen“, which deletes the folder', async () => {
    const t = setup({});
    document.body.appendChild(t.host);
    t.session.streams.set([stream('home', 'Einkauf')]);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Projekte')],
      assignments: [{ streamId: 'home', folderId: 'f1' }],
    });
    t.fixture.detectChanges();
    t.nav.enterFolder('f1');
    t.fixture.detectChanges();
    // The back button only exits (arrow, no name); no „⋮“ trigger exists.
    const back = t.host.querySelector<HTMLButtonElement>('.back')!;
    expect(back.getAttribute('aria-label')).toBe('Ordner verlassen');
    expect(back.textContent?.trim()).toBe('←');
    expect(t.host.querySelector('.folder-menu-trigger')).toBeNull();
    const title = t.host.querySelector<HTMLButtonElement>('.folder-title')!;
    expect(title.getAttribute('aria-label')).toBe(
      'Ordner umbenennen: Projekte',
    );
    title.click();
    t.fixture.detectChanges();
    const dialog = t.host.querySelector('app-folder-name-dialog dialog')!;
    expect(dialog.querySelector('h2')!.textContent).toBe('Ordner umbenennen');
    expect(
      dialog.querySelector<HTMLInputElement>('input[name="folder-name"]')!
        .value,
    ).toBe('Projekte');
    const deleteFolder = vi
      .spyOn(t.folderState, 'deleteFolder')
      .mockImplementation(() => {
        t.folderState.state.set({
          revision: '2',
          folders: [],
          assignments: [],
        });
        return Promise.resolve();
      });
    [...dialog.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => b.textContent?.trim() === 'Ordner löschen')!
      .click();
    await Promise.resolve();
    t.fixture.detectChanges();
    await t.fixture.whenStable();
    t.fixture.detectChanges();
    expect(deleteFolder).toHaveBeenCalledWith('a', 'f1');
    expect(t.nav.currentFolderId()).toBeNull();
    t.host.remove();
  });
});

describe('stream archive (ADR-40, #284)', () => {
  const RECENT = '2030-03-01T00:00:00.000Z';
  const OLDER = '2030-02-01T00:00:00.000Z';

  async function archiveSetup(
    archivedIds: string[],
    options: {
      search?: (query: string, archive?: string) => Promise<unknown>;
      put?: (streamId: string, archived: boolean) => Promise<unknown>;
    } = {},
  ) {
    let server = [...archivedIds];
    const put = vi.fn(
      options.put ??
        ((streamId: string, archived: boolean) => {
          server = server.filter((id) => id !== streamId);
          if (archived) server.push(streamId);
          return Promise.resolve({ streamIds: [...server] });
        }),
    );
    const t = setup({
      ...(options.search ? { search: options.search } : {}),
      api: {
        putArchivedStream: put,
        archivedStreams: vi.fn(() =>
          Promise.resolve({ streamIds: [...server] }),
        ),
      },
    });
    t.session.streams.set([
      stream('home', 'Einkauf'),
      stream('garden', 'Garten', { lastActivityAt: RECENT }),
      stream('work', 'Arbeit', { lastActivityAt: OLDER }),
    ]);
    const archive = TestBed.inject(ArchivedStreamsState);
    archive.setAccount('a');
    await archive.refresh('a');
    t.fixture.detectChanges();

    const render = async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
      t.fixture.detectChanges();
      await t.fixture.whenStable();
      t.fixture.detectChanges();
    };
    const q = <T extends Element = HTMLButtonElement>(selector: string) =>
      t.host.querySelector<T & HTMLElement>(selector);
    const names = () =>
      [...t.host.querySelectorAll('ul[aria-label="Streams"] .row .name')].map(
        (node) => node.textContent?.replace(/\s+/g, ' ').trim(),
      );
    const toggle = () => q('.archive-toggle');
    const menu = (label: string) => {
      q(`[aria-label="Optionen für ${label}"]`)!.click();
      t.fixture.detectChanges();
      return [
        ...t.host.querySelectorAll<HTMLButtonElement>('.stream-menu button'),
      ];
    };
    const choose = async (label: string, action: string) => {
      menu(label)
        .find((b) => b.textContent?.trim() === action)!
        .click();
      await render();
    };
    const showArchive = async () => {
      toggle()!.click();
      await render();
    };
    return {
      ...t,
      archive,
      put,
      render,
      q,
      names,
      toggle,
      menu,
      choose,
      showArchive,
    };
  }

  it('shows the toggle only with archived streams, at the top level', async () => {
    const t = await archiveSetup([]);
    expect(t.toggle()).toBeNull();
    await t.archive.setArchived('a', 'garden', true);
    await t.render();
    expect(t.toggle()!.textContent?.trim()).toBe('Archiv');
    expect(t.toggle()!.getAttribute('aria-pressed')).toBe('false');
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Projekte')],
      assignments: [],
    });
    t.nav.enterFolder('f1');
    await t.render();
    expect(t.toggle()).toBeNull();
  });

  it('leaves archived streams out of rows, folder count and folder icon', async () => {
    const t = await archiveSetup(['garden']);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Projekte')],
      assignments: [
        { streamId: 'garden', folderId: 'f1' },
        { streamId: 'work', folderId: 'f1' },
      ],
    });
    t.fixture.detectChanges();
    expect(t.names()).toEqual(['Einkauf']);
    expect(t.q('.folder-count')!.textContent?.trim()).toBe('1 Stream');
    expect(t.q('.folder-row app-stream-avatar')!.textContent?.trim()).toBe('A');
    t.type('gar');
    expect(t.names()).toEqual([]);
  });

  it('shows a flat archive by activity with folder suffix and stable fallback names', async () => {
    const t = await archiveSetup(['garden', 'work']);
    t.session.streams.set([
      stream('home', 'Einkauf'),
      stream('garden', '', { lastActivityAt: OLDER }),
      stream('work', 'Arbeit', { lastActivityAt: RECENT }),
    ]);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Projekte')],
      assignments: [{ streamId: 'garden', folderId: 'f1' }],
    });
    await t.showArchive();
    expect(t.toggle()!.getAttribute('aria-pressed')).toBe('true');
    expect(t.q<HTMLElement>('h2')!.textContent).toBe('Archiv');
    expect(t.names()).toEqual(['Arbeit', 'Stream 2· Projekte']);
    expect(t.q('.folder-row')).toBeNull();
    expect(t.q('.fab')).toBeNull();
    expect(t.q('.cdk-drag')).toBeNull();
    const input = t.q<HTMLInputElement>('input[type=search]')!;
    expect(input.placeholder).toBe('Archiv durchsuchen');
    expect(t.q<HTMLElement>('label.search .sr-only')!.textContent?.trim()).toBe(
      'Archiv durchsuchen',
    );
    t.type('stream 2');
    expect(t.names()).toEqual(['Stream 2· Projekte']);
  });

  it('keeps the archive open and says so once nothing is archived any more', async () => {
    const t = await archiveSetup(['garden']);
    await t.showArchive();
    await t.choose('Garten', 'Wiederherstellen');
    expect(t.put).toHaveBeenCalledWith('garden', false);
    expect(t.q<HTMLElement>('.empty')!.textContent?.trim()).toBe(
      'Keine archivierten Streams.',
    );
    expect(document.activeElement).toBe(t.toggle());
    await t.showArchive();
    expect(t.toggle()).toBeNull();
    expect(t.names()).toContain('Garten');
  });

  it('shows one „Keine Treffer.“ line for a search miss in the archive', async () => {
    const t = await archiveSetup(['garden'], {
      search: () => Promise.resolve({ hits: [], truncated: false }),
    });
    await t.showArchive();
    t.type('nichts');
    await t.settle();
    expect(t.q('.empty')).toBeNull();
    expect(
      t.q<HTMLElement>('.content-search .status')!.textContent?.trim(),
    ).toBe('Keine Treffer.');
  });

  it('offers the action per view for every stream', async () => {
    const t = await archiveSetup(['work']);
    const texts = (label: string) =>
      t.menu(label).map((b) => b.textContent?.trim());
    expect(texts('Garten')).toEqual([
      'Anpinnen',
      'In Ordner verschieben …',
      'Offene Anzahl ausblenden',
      'Archivieren',
    ]);
    expect(texts('Einkauf')).toContain('Archivieren');
    await t.showArchive();
    expect(texts('Arbeit')).toEqual([
      'Wiederherstellen',
      'Offene Anzahl ausblenden',
    ]);
  });

  it('archives at once, without a question or a success message', async () => {
    const t = await archiveSetup([]);
    await t.choose('Garten', 'Archivieren');
    expect(t.put).toHaveBeenCalledWith('garden', true);
    expect(t.names()).toEqual(['Arbeit', 'Einkauf']);
    expect(t.toggle()).not.toBeNull();
    expect(t.q('.notice')).toBeNull();
  });

  it('disables the action while offline', async () => {
    const t = await archiveSetup(['work']);
    t.session.offlineSince.set('2030-01-01T00:00:00Z');
    t.fixture.detectChanges();
    expect(t.menu('Garten')[2]!.disabled).toBe(true);
    await t.showArchive();
    expect(t.menu('Arbeit')[0]!.disabled).toBe(true);
  });

  it.each([
    [
      'no connection',
      new NetworkFailure(new Error('down')),
      false,
      'Keine Verbindung. Bitte später erneut versuchen.',
    ],
    ['refused', new ApiFailure(409), false, 'Archivieren fehlgeschlagen.'],
    ['refused', new ApiFailure(500), true, 'Wiederherstellen fehlgeschlagen.'],
  ])(
    'keeps the row and says why (%s, restoring: %s)',
    async (_case, failure, restoring, message) => {
      const t = await archiveSetup(restoring ? ['garden'] : [], {
        put: () => Promise.reject(failure),
      });
      if (restoring) await t.showArchive();
      await t.choose('Garten', restoring ? 'Wiederherstellen' : 'Archivieren');
      expect(t.q<HTMLElement>('.notice')!.textContent?.trim()).toBe(message);
      expect(t.names()).toContain('Garten');
    },
  );

  it('ignores a second click while the action runs', async () => {
    let finish!: (value: unknown) => void;
    const t = await archiveSetup([], {
      put: () => new Promise((resolve) => (finish = resolve)),
    });
    await t.choose('Garten', 'Archivieren');
    const again = t.menu('Garten')[3]!;
    expect(again.disabled).toBe(true);
    again.click();
    await t.render();
    finish({ streamIds: ['garden'] });
    await t.render();
    expect(t.put).toHaveBeenCalledTimes(1);
    expect(t.names()).not.toContain('Garten');
  });

  it('says nothing about a failure after an account switch', async () => {
    let fail!: (error: unknown) => void;
    const t = await archiveSetup([], {
      put: () => new Promise((_resolve, reject) => (fail = reject)),
    });
    await t.choose('Garten', 'Archivieren');
    t.session.account.set({
      accountId: 'b',
      defaultStreamId: 'home',
      authenticationGeneration: '1',
      sessionExpiresAt: '2999-01-01',
    });
    fail(new ApiFailure(500));
    await t.render();
    expect(t.q('.notice')).toBeNull();
  });

  it('moves focus to the next row, else the previous one', async () => {
    const t = await archiveSetup([]);
    // Order by activity: Garten, Arbeit, Einkauf.
    const row = (name: string) =>
      [...t.host.querySelectorAll<HTMLButtonElement>('button.row')].find((b) =>
        b.textContent?.includes(name),
      )!;
    await t.choose('Garten', 'Archivieren');
    expect(document.activeElement).toBe(row('Arbeit'));
    await t.archive.setArchived('a', 'garden', false);
    t.session.streams.set([
      stream('home', 'Einkauf', { lastActivityAt: RECENT }),
      stream('garden', 'Garten', { lastActivityAt: OLDER }),
    ]);
    await t.render();
    await t.choose('Garten', 'Archivieren');
    expect(document.activeElement).toBe(row('Einkauf'));
  });

  it('moves focus to the search field when nothing else is left', async () => {
    const t = await archiveSetup([]);
    t.folderState.state.set({
      revision: '1',
      folders: [folder('f1', 'Projekte')],
      assignments: [{ streamId: 'garden', folderId: 'f1' }],
    });
    t.nav.enterFolder('f1');
    await t.render();
    await t.choose('Garten', 'Archivieren');
    expect(document.activeElement).toBe(t.q('input[type=search]'));
  });

  it('searches the archive or the rest, at once on every switch', async () => {
    const t = await archiveSetup(['work']);
    t.type('äpfel');
    await t.settle();
    expect(t.search).toHaveBeenLastCalledWith('äpfel', 'exclude');
    await t.showArchive();
    expect(t.search).toHaveBeenLastCalledWith('äpfel', 'only');
    await t.showArchive();
    expect(t.search).toHaveBeenLastCalledWith('äpfel', 'exclude');
    expect(t.search).toHaveBeenCalledTimes(3);
  });

  it('switches back on browser Back and searches again', async () => {
    const t = await archiveSetup(['work']);
    await t.showArchive();
    t.type('äpfel');
    await t.settle();
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    await t.render();
    expect(t.toggle()!.getAttribute('aria-pressed')).toBe('false');
    expect(t.search).toHaveBeenLastCalledWith('äpfel', 'exclude');
  });

  it('searches again when the archive changed, not after an unchanged refresh', async () => {
    const t = await archiveSetup(['work']);
    t.type('äpfel');
    await t.settle();
    await t.archive.refresh('a');
    await t.render();
    expect(t.search).toHaveBeenCalledTimes(1);
    await t.archive.setArchived('a', 'garden', true);
    await t.render();
    expect(t.search).toHaveBeenCalledTimes(2);
  });

  it('hides old hits on a switch and drops their late answer', async () => {
    const answers: ((value: unknown) => void)[] = [];
    const t = await archiveSetup(['work'], {
      search: () => new Promise((resolve) => answers.push(resolve)),
    });
    const result = (text: string) => ({
      hits: [hit({ text })],
      truncated: false,
    });
    t.type('äpfel');
    await t.settle();
    answers[0]!(result('normale Äpfel'));
    await t.render();
    expect(t.host.textContent).toContain('normale');
    await t.showArchive();
    expect(t.host.textContent).not.toContain('normale');
    await t.showArchive();
    answers[1]!(result('archivierte Äpfel'));
    await t.render();
    expect(t.host.textContent).not.toContain('archivierte');
  });
});
