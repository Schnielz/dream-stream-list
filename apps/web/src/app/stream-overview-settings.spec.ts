import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArchivedStreamsState } from './archived-streams-state';
import { HiddenOpenCountsState } from './hidden-open-counts-state';
import { I18n } from './i18n/i18n';
import { OfflineCache } from './offline-cache';
import { NetworkFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamOverviewSettings } from './stream-overview-settings';
import { TransferCacheDouble } from './transfer-cache-double.spec-helper';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function setup(api: Record<string, unknown> = {}) {
  const calls = {
    putHiddenOpenCount: vi.fn((id: string, value: boolean) =>
      Promise.resolve({ streamIds: value ? [id] : [] }),
    ),
    putArchivedStream: vi.fn((id: string, value: boolean) =>
      Promise.resolve({ streamIds: value ? [id] : [] }),
    ),
    ...api,
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: calls },
      { provide: OfflineCache, useValue: new TransferCacheDouble() },
    ],
  });
  const session = TestBed.inject(SessionState);
  TestBed.inject(I18n).setLanguage('de');
  session.account.set({
    accountId: 'a',
    defaultStreamId: 's',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  const hidden = TestBed.inject(HiddenOpenCountsState);
  const archive = TestBed.inject(ArchivedStreamsState);
  hidden.setAccount('a');
  archive.setAccount('a');
  const fixture = TestBed.createComponent(StreamOverviewSettings);
  fixture.componentRef.setInput('streamId', 's');
  document.body.append(fixture.nativeElement as HTMLElement);
  const host = fixture.nativeElement as HTMLElement;
  const render = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const toggle = () => host.querySelector('input')!;
  const button = () => host.querySelector('button')!;
  const error = () => host.querySelector('[role=alert]')?.textContent?.trim();
  return {
    fixture,
    host,
    session,
    hidden,
    archive,
    calls,
    render,
    toggle,
    button,
    error,
  };
}

beforeEach(() => vi.stubGlobal('navigator', { onLine: true }));
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('overview settings of a stream (ADR-46, #432)', () => {
  it('switches the open count off and on again without a message', async () => {
    const t = setup();
    await t.render();
    expect(t.host.textContent).toContain(
      'Offene Einträge in der Übersicht anzeigen',
    );
    expect(t.toggle().checked).toBe(true);

    t.toggle().click();
    await t.render();
    expect(t.calls.putHiddenOpenCount).toHaveBeenLastCalledWith('s', true);
    expect(t.toggle().checked).toBe(false);

    t.toggle().click();
    await t.render();
    expect(t.calls.putHiddenOpenCount).toHaveBeenLastCalledWith('s', false);
    expect(t.toggle().checked).toBe(true);
    expect(t.error()).toBeUndefined();
  });

  it('archives and restores without confirmation', async () => {
    const t = setup();
    await t.render();
    expect(t.button().textContent.trim()).toBe('Archivieren');
    expect(t.button().classList).not.toContain('danger');
    t.button().click();
    await t.render();
    expect(t.archive.archivedIds().has('s')).toBe(true);
    expect(t.button().textContent.trim()).toBe('Wiederherstellen');
    t.button().click();
    await t.render();
    expect(t.archive.archivedIds().has('s')).toBe(false);
    expect(t.error()).toBeUndefined();
  });

  it('is disabled offline', async () => {
    const t = setup();
    t.session.offlineSince.set('2030-01-01T00:00:00Z');
    await t.render();
    expect(t.toggle().disabled).toBe(true);
    expect(t.button().disabled).toBe(true);
  });

  it('keeps the old state while pending and after a failure', async () => {
    const write = deferred<never>();
    const t = setup({ putHiddenOpenCount: () => write.promise });
    await t.render();
    t.toggle().click();
    await t.render();
    expect(t.toggle().checked).toBe(true);
    expect(t.toggle().disabled).toBe(true);
    write.reject(new NetworkFailure(null));
    await t.render();
    expect(t.toggle().checked).toBe(true);
    expect(t.toggle().disabled).toBe(false);
    expect(t.error()).toContain('Keine Verbindung');
  });

  it.each([
    [false, 'Archivieren fehlgeschlagen.'],
    [true, 'Wiederherstellen fehlgeschlagen.'],
  ])('reports a failure (archived: %s)', async (archived, text) => {
    const t = setup({
      archivedStreams: () =>
        Promise.resolve({ streamIds: archived ? ['s'] : [] }),
      putArchivedStream: () => Promise.reject(new Error('boom')),
    });
    await t.archive.refresh('a');
    await t.render();
    t.button().click();
    await t.render();
    expect(t.error()).toBe(text);
    expect(t.button().disabled).toBe(false);
  });

  it('keeps a late failure and the pending lock with their own stream', async () => {
    const write = deferred<never>();
    const t = setup({ putArchivedStream: () => write.promise });
    await t.render();
    t.button().click();
    await t.render();
    expect(t.button().disabled).toBe(true);

    t.fixture.componentRef.setInput('streamId', 'other');
    await t.render();
    expect(t.button().disabled).toBe(false);
    write.reject(new Error('boom'));
    await t.render();
    expect(t.error()).toBeUndefined();
  });

  it('drops a failure that arrives after an account switch', async () => {
    const write = deferred<never>();
    const t = setup({ putArchivedStream: () => write.promise });
    await t.render();
    t.button().click();
    await t.render();
    t.session.account.update((a) => ({ ...a!, accountId: 'b' }));
    write.reject(new Error('boom'));
    await t.render();
    expect(t.error()).toBeUndefined();
  });
});
