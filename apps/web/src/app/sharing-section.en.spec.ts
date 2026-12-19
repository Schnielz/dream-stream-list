import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OfflineCache } from './offline-cache';
import { ReadApi, type Stream } from './read-api';
import { SessionState } from './session-state';
import { SharingSection } from './sharing-section';
import { SharingState } from './sharing-state';
import { StreamNav } from './stream-nav';
import { I18n } from './i18n/i18n';

/**
 * #352 (ADR-39 §4, leaf A): English assertions for the sharing section.
 * German is asserted in `sharing.spec.ts`.
 */
const auth = {
  accountId: 'a',
  defaultStreamId: 'home',
  authenticationGeneration: '1',
  sessionExpiresAt: '2999-01-01T00:00:00Z',
};
const stream = (role: Stream['role']): Stream => ({
  streamId: 'shared',
  name: 'Work',
  createdAt: '2030-01-01T00:00:00Z',
  lastActivityAt: '2030-01-01T00:00:00.000Z',
  role,
  revision: '0',
  orderRevision: '0',
});

function setup(role: Stream['role']) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: {} },
      { provide: OfflineCache, useValue: new TransferCacheDouble() },
    ],
  });
  const session = TestBed.inject(SessionState);
  TestBed.inject(I18n).setLanguage('en');
  session.account.set(auth);
  session.streams.set([stream(role)]);
  TestBed.inject(SharingState).streams.set([
    { streamId: 'shared', ownerName: 'anna', members: ['ben'] },
  ]);
  TestBed.inject(StreamNav).view.set('stream');
  const fixture = TestBed.createComponent(SharingSection);
  fixture.componentRef.setInput('stream', stream(role));
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement };
}

beforeEach(() => {
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
});
afterEach(() => vi.unstubAllGlobals());

it('shows the English owner heading, hint and create-link button', () => {
  const { host } = setup('owner');
  expect(host.querySelector('#sharing-title')!.textContent).toBe('Sharing');
  expect(host.textContent).toContain(
    'Members can read and edit the entries just like you.',
  );
  expect(
    [...host.querySelectorAll('button')].map((b) => b.textContent?.trim()),
  ).toContain('Create invitation link');
  expect(host.textContent).not.toContain('Teilen');
  expect(host.textContent).not.toContain('Mitglieder können');
});

it('labels the remove-member button with an English aria-label', () => {
  const { host } = setup('owner');
  const remove = host.querySelector('[aria-label="Remove ben"]');
  expect(remove).not.toBeNull();
  expect(remove!.textContent?.trim()).toBe('Remove');
});

it('shows the English member view with an owner label and leave button', () => {
  const { host } = setup('editor');
  expect(host.querySelector('#sharing-title')!.textContent).toBe('Shared');
  expect(host.textContent).toContain('Owner:');
  expect(
    [...host.querySelectorAll('button')].map((b) => b.textContent?.trim()),
  ).toContain('Leave stream …');
  expect(host.textContent).not.toContain('Eigentümer:');
  expect(host.textContent).not.toContain('Geteilt');
});
