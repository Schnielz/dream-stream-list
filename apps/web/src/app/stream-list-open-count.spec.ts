import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ArchivedStreamsState } from './archived-streams-state';
import { HiddenOpenCountsState } from './hidden-open-counts-state';
import { I18n } from './i18n/i18n';
import { OfflineCache } from './offline-cache';
import { NetworkFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamList } from './stream-list';
import { StreamNav } from './stream-nav';
import { StreamPreviewState } from './stream-preview-state';
import { TransferCacheDouble } from './transfer-cache-double.spec-helper';

const stream = (streamId: string, name: string) => ({
  streamId,
  name,
  createdAt: '2029-01-01T00:00:00Z',
  lastActivityAt: '2030-01-01T00:00:00.000Z',
  role: 'viewer' as const,
  revision: '0',
  orderRevision: '0',
});

async function setup(
  hidden: string[] = [],
  api: Record<string, unknown> = {},
  archived: string[] = [],
) {
  const putHiddenOpenCount = vi.fn((id: string, value: boolean) =>
    Promise.resolve({
      streamIds: value ? [id] : hidden.filter((other) => other !== id),
    }),
  );
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          hiddenOpenCounts: () => Promise.resolve({ streamIds: hidden }),
          archivedStreams: () => Promise.resolve({ streamIds: archived }),
          streamPreviews: () =>
            Promise.resolve({
              previews: [{ streamId: 's', last: null, openCount: 3 }],
            }),
          putHiddenOpenCount,
          ...api,
        },
      },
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
  session.streams.set([stream('s', 'Garten')]);
  for (const state of [
    TestBed.inject(StreamPreviewState),
    TestBed.inject(HiddenOpenCountsState),
    TestBed.inject(ArchivedStreamsState),
  ]) {
    state.setAccount('a');
    await state.refresh('a');
  }
  if (archived.length) TestBed.inject(StreamNav).enterArchive();
  const fixture = TestBed.createComponent(StreamList);
  const host = fixture.nativeElement as HTMLElement;
  const render = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  await render();
  const action = async () => {
    host.querySelector<HTMLButtonElement>('.stream-menu-trigger')!.click();
    await render();
    return [
      ...host.querySelectorAll<HTMLButtonElement>('.stream-menu button'),
    ].find((button) => /Offene Anzahl/u.test(button.textContent))!;
  };
  return { host, session, render, action, putHiddenOpenCount };
}

beforeEach(() => vi.stubGlobal('navigator', { onLine: true }));

describe('open count per stream in the overview (ADR-46, #432)', () => {
  it('hides the count with its screen reader text and shows it again', async () => {
    const t = await setup();
    expect(t.host.querySelector('.count')?.textContent).toContain('3 offen');

    const hide = await t.action();
    expect(hide.textContent.trim()).toBe('Offene Anzahl ausblenden');
    hide.click();
    await t.render();

    expect(t.putHiddenOpenCount).toHaveBeenCalledWith('s', true);
    expect(t.host.querySelector('.count')).toBeNull();
    expect(t.host.querySelector('button.row')!.textContent).not.toContain(
      'offen',
    );
    const show = await t.action();
    expect(show.textContent.trim()).toBe('Offene Anzahl anzeigen');
    show.click();
    await t.render();
    expect(t.host.querySelector('.count')).not.toBeNull();
  });

  it('offers the action in the archive view too', async () => {
    const t = await setup(['s'], {}, ['s']);
    expect(t.host.querySelector('.count')).toBeNull();
    expect((await t.action()).textContent.trim()).toBe(
      'Offene Anzahl anzeigen',
    );
  });

  it('is disabled offline', async () => {
    const t = await setup();
    t.session.offlineSince.set('2030-01-01T00:00:00Z');
    await t.render();
    expect((await t.action()).disabled).toBe(true);
  });

  it('is disabled while the write is pending', async () => {
    const t = await setup([], {
      putHiddenOpenCount: () => new Promise(() => undefined),
    });
    (await t.action()).click();
    await t.render();
    expect((await t.action()).disabled).toBe(true);
    expect(t.host.querySelector('.count')).not.toBeNull();
  });

  it.each([
    [new NetworkFailure(null), 'Keine Verbindung'],
    [new Error('boom'), 'Ändern fehlgeschlagen.'],
  ])('keeps the old state and reports %s', async (error, text) => {
    const t = await setup([], {
      putHiddenOpenCount: () => Promise.reject(error),
    });
    (await t.action()).click();
    await t.render();
    expect(t.host.querySelector('.notice')?.textContent).toContain(text);
    expect(t.host.querySelector('.count')).not.toBeNull();
    expect((await t.action()).disabled).toBe(false);
  });
});
