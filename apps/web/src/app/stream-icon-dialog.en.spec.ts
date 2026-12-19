import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OfflineCache } from './offline-cache';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamIconDialog } from './stream-icon-dialog';
import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { I18n } from './i18n/i18n';

/**
 * #352 (ADR-39 §4, leaf B): English assertions for the icon dialog,
 * including the emoji-picker locale switch. German is asserted in
 * `stream-icon-dialog.spec.ts`.
 */
function setup() {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: {} },
      { provide: OfflineCache, useValue: new TransferCacheDouble() },
    ],
  });
  const session = TestBed.inject(SessionState);
  TestBed.inject(I18n).setLanguage('en');
  session.account.set({
    accountId: 'a',
    defaultStreamId: 'home',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  session.streams.set([]);
  const fixture = TestBed.createComponent(StreamIconDialog);
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
});
afterEach(() => vi.unstubAllGlobals());

it('shows the English title, colour legend and emoji-pick button', () => {
  const { fixture, host } = setup();
  fixture.componentInstance.open('s1', 'Shopping', undefined);
  fixture.detectChanges();
  expect(host.querySelector('h2')!.textContent).toBe('Icon');
  expect(host.querySelector('legend')!.textContent).toBe('Colour');
  expect(
    [...host.querySelectorAll('button')].some(
      (b) => b.textContent?.trim() === 'Choose emoji',
    ),
  ).toBe(true);
  expect(host.textContent).not.toContain('Emoji wählen');
});
