import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './app';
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
