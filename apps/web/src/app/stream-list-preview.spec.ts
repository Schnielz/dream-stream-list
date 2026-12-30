import { TestBed } from '@angular/core/testing';
import type { StreamPreview } from '@dream-stream/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18n } from './i18n/i18n';
import { OfflineCache } from './offline-cache';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamList } from './stream-list';
import { StreamPreviewState } from './stream-preview-state';
import { TransferCacheDouble } from './transfer-cache-double.spec-helper';

const stream = (streamId: string, name: string) => ({
  streamId,
  name,
  createdAt: '2029-01-01T00:00:00Z',
  lastActivityAt: '2029-01-01T00:00:00.000Z',
  role: 'owner' as const,
  revision: '0',
  orderRevision: '0',
});

function setup(previews: StreamPreview[]) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: { streamPreviews: () => Promise.resolve({ previews }) },
      },
      { provide: OfflineCache, useValue: new TransferCacheDouble() },
    ],
  });
  TestBed.inject(I18n).setLanguage('de');
  const session = TestBed.inject(SessionState);
  session.account.set({
    accountId: 'a',
    defaultStreamId: 's1',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  session.streams.set([stream('s1', 'Einkauf')]);
  const state = TestBed.inject(StreamPreviewState);
  state.setAccount('a');
  const fixture = TestBed.createComponent(StreamList);
  const host = fixture.nativeElement as HTMLElement;
  const text = (selector: string) =>
    host.querySelector(selector)?.textContent.replace(/\s+/gu, ' ').trim();
  fixture.detectChanges();
  return { state, fixture, host, text };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('stream previews in the overview (ADR-45, #420)', () => {
  it('shows author, plain text and open count once they are loaded', async () => {
    const t = setup([
      {
        streamId: 's1',
        openCount: 3,
        last: { text: '**Milch** holen', by: 'Anna' },
      },
    ]);
    expect(t.text('.row .name')).toBe('Einkauf');
    expect(t.host.querySelector('.preview, .count')).toBeNull();
    await t.state.refresh('a');
    t.fixture.detectChanges();
    expect(t.text('.preview')).toBe('Anna: Milch holen');
    expect(t.text('.count .sr-only')).toBe('3 offen');
  });

  it('names no author for own entries and no count when all is done', async () => {
    const t = setup([
      { streamId: 's1', openCount: 0, last: { text: 'Brot', by: null } },
    ]);
    await t.state.refresh('a');
    t.fixture.detectChanges();
    expect(t.text('.preview')).toBe('Brot');
    expect(t.host.querySelector('.count')).toBeNull();
  });

  it('drops the previews with the account', async () => {
    const t = setup([
      { streamId: 's1', openCount: 1, last: { text: 'Brot', by: null } },
    ]);
    await t.state.refresh('a');
    t.fixture.detectChanges();
    expect(t.text('.preview')).toBe('Brot');
    t.state.setAccount('b');
    t.fixture.detectChanges();
    expect(t.host.querySelector('.preview, .count')).toBeNull();
  });
});
