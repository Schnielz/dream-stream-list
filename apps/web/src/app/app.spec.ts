import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './app';
import { ArchivedStreamsState } from './archived-streams-state';
import { I18n } from './i18n/i18n';
import { StreamNav } from './stream-nav';
import { ConfirmDialog } from './confirm-dialog';
import { OfflineCache } from './offline-cache';
import { SessionState } from './session-state';

describe('product shell', () => {
  it('does not render the diagnostic spike by default', async () => {
    await TestBed.configureTestingModule({
      imports: [App],
    }).compileComponents();
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const element: HTMLElement = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('h1')?.textContent?.trim()).toBe(
      'Dream Stream List',
    );
    expect(element.textContent).not.toContain('Risikospitze');
    expect(
      element.querySelector('[data-testid="scroll-spike-viewport"]'),
    ).toBeNull();
  });
});

describe('#327: header avatar before the current stream title', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  it('shows the current stream\u2019s avatar in the title row', async () => {
    await TestBed.configureTestingModule({
      imports: [App],
    }).compileComponents();
    const fixture = TestBed.createComponent(App);
    const session = TestBed.inject(SessionState);
    session.account.set({
      accountId: 'a',
      defaultStreamId: 'home',
      authenticationGeneration: '1',
      sessionExpiresAt: '2999-01-01',
    });
    session.streams.set([
      {
        streamId: 'home',
        name: 'Einkauf',
        createdAt: '2030-01-01T00:00:00Z',
        lastActivityAt: '2030-01-01T00:00:00Z',
        role: 'owner',
        revision: '0',
        orderRevision: '0',
      },
    ]);
    session.selected.set('home');
    TestBed.inject(StreamNav).view.set('stream');
    await fixture.whenStable();
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const row = element.querySelector('.stream-title-row')!;
    expect(row).not.toBeNull();
    expect(row.querySelector('app-stream-avatar')).not.toBeNull();
    expect(row.querySelector('.stream-title')!.textContent).toBe('Einkauf');
    // The avatar comes BEFORE the title (header layout, ADR-38 §5); since
    // #340 both sit inside the button that opens „Stream bearbeiten“.
    const button = row.querySelector('button.title-button')!;
    expect(button).not.toBeNull();
    expect(button.getAttribute('aria-label')).toBe(
      'Stream bearbeiten: Einkauf',
    );
    const children = [...button.children].map((c) => c.tagName.toLowerCase());
    expect(children.indexOf('app-stream-avatar')).toBeLessThan(
      children.indexOf('span'),
    );
  });
});

describe('archived tag in the stream header (ADR-40, #284)', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  async function header(archived: boolean, language: 'de' | 'en') {
    await TestBed.configureTestingModule({
      imports: [App],
    }).compileComponents();
    const fixture = TestBed.createComponent(App);
    const session = TestBed.inject(SessionState);
    session.account.set({
      accountId: 'a',
      defaultStreamId: 'home',
      authenticationGeneration: '1',
      sessionExpiresAt: '2999-01-01',
    });
    session.streams.set([
      {
        streamId: 'old',
        name: 'Urlaub',
        createdAt: '2030-01-01T00:00:00Z',
        lastActivityAt: '2030-01-01T00:00:00Z',
        role: 'owner',
        revision: '0',
        orderRevision: '0',
      },
    ]);
    session.selected.set('old');
    const ids = signal<ReadonlySet<string>>(new Set(archived ? ['old'] : []));
    Object.defineProperty(TestBed.inject(ArchivedStreamsState), 'archivedIds', {
      value: ids,
    });
    TestBed.inject(StreamNav).view.set('stream');
    await fixture.whenStable();
    TestBed.inject(I18n).setLanguage(language);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).querySelector(
      '.stream-title-row',
    )!;
  }

  it.each([
    ['de', 'Archiviert'],
    ['en', 'Archived'],
  ] as const)('marks an archived stream (%s)', async (language, text) => {
    const row = await header(true, language);
    const tag = row.querySelector('.archived-tag')!;
    expect(tag.textContent?.trim()).toBe(text);
    // Outside the button: its accessible name stays „Stream bearbeiten: …“.
    expect(tag.closest('button')).toBeNull();
    expect(row.querySelector('.stream-title')!.textContent).toBe('Urlaub');
  });

  it('shows no tag for a stream that is not archived', async () => {
    const row = await header(false, 'de');
    expect(row.querySelector('.archived-tag')).toBeNull();
  });
});

/** Calls the protected `logout()` method the template buttons bind to. */
function callLogout(app: App): Promise<void> {
  return (app as unknown as { logout(): Promise<void> }).logout();
}

describe('logout decision gap (#298 review P2.1, P3.3)', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  it('holds session.busy (every session-gated control) through the whole gap, not only the two buttons', async () => {
    await TestBed.configureTestingModule({
      imports: [App],
    }).compileComponents();
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const app = fixture.componentInstance;
    const session = TestBed.inject(SessionState);
    const cache = TestBed.inject(OfflineCache);
    const confirmDialog = TestBed.inject(ConfirmDialog);
    let resolveCount!: (n: number) => void;
    vi.spyOn(cache, 'queuedCount').mockReturnValue(
      new Promise<number>((resolve) => {
        resolveCount = resolve;
      }),
    );
    expect(session.busy()).toBe(false);
    const logoutPromise = callLogout(app);
    // Before `session.logout()` would even set its own `busy` (the gap
    // this review closes: reading the queue, then the confirm wait).
    await Promise.resolve();
    expect(session.busy()).toBe(true);
    resolveCount(2);
    await vi.waitFor(() => expect(confirmDialog.request()).not.toBeNull());
    expect(session.busy()).toBe(true);
    confirmDialog.answer(false);
    await logoutPromise;
    expect(session.busy()).toBe(false);
  });

  it('a second click while the first is deciding is ignored (double logout click)', async () => {
    await TestBed.configureTestingModule({
      imports: [App],
    }).compileComponents();
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const app = fixture.componentInstance;
    const cache = TestBed.inject(OfflineCache);
    const confirmDialog = TestBed.inject(ConfirmDialog);
    let resolveCount!: (n: number) => void;
    vi.spyOn(cache, 'queuedCount').mockReturnValue(
      new Promise<number>((resolve) => {
        resolveCount = resolve;
      }),
    );
    const first = callLogout(app);
    await Promise.resolve();
    const second = callLogout(app);
    await second; // the second call no-ops immediately
    expect(confirmDialog.request()).toBeNull();
    resolveCount(0);
    await first;
  });

  it('aborts a confirmed logout if the queue grew while the user decided, without re-asking silently', async () => {
    await TestBed.configureTestingModule({
      imports: [App],
    }).compileComponents();
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const app = fixture.componentInstance;
    const session = TestBed.inject(SessionState);
    const cache = TestBed.inject(OfflineCache);
    const confirmDialog = TestBed.inject(ConfirmDialog);
    vi.spyOn(cache, 'queuedCount')
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(5);
    const sessionLogout = vi.spyOn(session, 'logout');
    const logoutPromise = callLogout(app);
    await vi.waitFor(() => expect(confirmDialog.request()).not.toBeNull());
    expect(confirmDialog.request()?.message).toContain('2');
    confirmDialog.answer(true);
    await logoutPromise;
    expect(sessionLogout).not.toHaveBeenCalled();
    expect(session.writeMessage()).toContain('weitere Änderungen');
    expect(session.busy()).toBe(false);
  });

  it('proceeds normally when the queue did not grow during the confirm', async () => {
    await TestBed.configureTestingModule({
      imports: [App],
    }).compileComponents();
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const app = fixture.componentInstance;
    const session = TestBed.inject(SessionState);
    const cache = TestBed.inject(OfflineCache);
    const confirmDialog = TestBed.inject(ConfirmDialog);
    vi.spyOn(cache, 'queuedCount')
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(2);
    const sessionLogout = vi
      .spyOn(session, 'logout')
      .mockResolvedValue(undefined);
    const logoutPromise = callLogout(app);
    await vi.waitFor(() => expect(confirmDialog.request()).not.toBeNull());
    confirmDialog.answer(true);
    await logoutPromise;
    expect(sessionLogout).toHaveBeenCalledOnce();
    expect(session.busy()).toBe(false);
  });
});
