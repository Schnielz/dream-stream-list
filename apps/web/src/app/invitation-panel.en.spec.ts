import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { InvitationInbox } from './invitation-inbox';
import { InvitationPanel } from './invitation-panel';
import { ApiFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { I18n } from './i18n/i18n';

/**
 * #352 (ADR-39 §4, leaf A): English assertions for the invitation panel.
 * German is asserted in `sharing.spec.ts`.
 */
const token = `dsl_inv_${'x'.repeat(43)}`;

function setup(api: Record<string, unknown> = {}) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [{ provide: ReadApi, useValue: api }],
  });
  TestBed.inject(I18n).setLanguage('en');
  TestBed.inject(SessionState).account.set({
    accountId: 'a',
    defaultStreamId: 'home',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01T00:00:00Z',
  });
  TestBed.inject(InvitationInbox).token.set(token);
  const fixture = TestBed.createComponent(InvitationPanel);
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement };
}

beforeEach(() => {
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
  // jsdom has no modal dialog; open/close are enough here.
  const prototype = HTMLDialogElement.prototype as Partial<
    Pick<HTMLDialogElement, 'showModal' | 'close'>
  > & { open: boolean };
  if (!('showModal' in HTMLDialogElement.prototype))
    prototype.showModal = function (this: { open: boolean }) {
      this.open = true;
    };
  if (!('close' in HTMLDialogElement.prototype))
    prototype.close = function (this: { open: boolean }) {
      this.open = false;
    };
});
afterEach(() => vi.unstubAllGlobals());

it('shows the English title, invite question and Accept/Decline buttons', async () => {
  const { fixture, host } = setup({
    invitation: vi.fn(() =>
      Promise.resolve({
        relation: 'invitee',
        streamName: 'Work',
        inviterName: 'anna',
        expiresAt: '2030-01-15T00:00:00.000Z',
      }),
    ),
  });
  await fixture.whenStable();
  fixture.detectChanges();
  expect(host.querySelector('#invitation-title')!.textContent).toBe(
    'Invitation',
  );
  expect(host.textContent).toContain('anna invites you to "Work".');
  const buttons = [...host.querySelectorAll('button')].map((b) =>
    b.textContent?.trim(),
  );
  expect(buttons).toContain('Accept');
  expect(buttons).toContain('Decline');
  expect(host.textContent).not.toContain('Einladung');
  expect(host.textContent).not.toContain('Annehmen');
});

it('shows the English invalid-or-expired message on a 404', async () => {
  const { fixture, host } = setup({
    invitation: vi.fn(() => Promise.reject(new ApiFailure(404))),
  });
  await fixture.whenStable();
  fixture.detectChanges();
  expect(host.querySelector('.status')!.textContent).toBe(
    'Invitation invalid or expired.',
  );
});
