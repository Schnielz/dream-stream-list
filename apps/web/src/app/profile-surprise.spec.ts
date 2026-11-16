import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './app';
import { SessionState } from './session-state';

async function shell() {
  // A signed-in shell starts the background poll (ADR-30 §5). Without a
  // stub it reaches whatever answers on the test origin, and a 401 there
  // signs the account out before the first tap (flaky on the CI host).
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => undefined)),
  );
  await TestBed.configureTestingModule({ imports: [App] }).compileComponents();
  const session = TestBed.inject(SessionState);
  vi.spyOn(session, 'restore').mockResolvedValue();
  session.account.set({
    accountId: 'a',
    username: 'test',
    defaultStreamId: 's',
    authenticationGeneration: '1',
    sessionExpiresAt: '2030-01-01T00:00:00Z',
  });
  const fixture = TestBed.createComponent(App);
  await fixture.whenStable();
  const host = fixture.nativeElement as HTMLElement;
  const dialog = host.querySelector<HTMLDialogElement>('.santa-dialog')!;
  // jsdom has no native modal API; browser tests exercise the real implementation.
  const show = vi.fn(() => dialog.setAttribute('open', ''));
  dialog.showModal = show;
  dialog.close = vi.fn(() => {
    dialog.removeAttribute('open');
    dialog.dispatchEvent(new Event('close'));
  });
  return {
    fixture,
    host,
    session,
    dialog,
    show,
    tap: () => host.querySelector<HTMLButtonElement>('button.account')!.click(),
  };
}

describe('profile Christmas surprise', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('loads the illustration only on the fifth activation and keeps the account menu usable', async () => {
    const { fixture, host, show, tap } = await shell();
    expect(host.querySelector('img[src*="santa"]')).toBeNull();
    tap();
    await fixture.whenStable();
    expect(host.querySelector('.account-panel')).not.toBeNull();
    for (let n = 0; n < 3; n++) tap();
    expect(show).not.toHaveBeenCalled();
    tap();
    await fixture.whenStable();
    expect(show).toHaveBeenCalledOnce();
    expect(host.querySelector('.account-panel')).toBeNull();
    expect(
      host.querySelector('img[src="/illustrations/santa-workshop.png"]'),
    ).not.toBeNull();
    host
      .querySelector<HTMLButtonElement>(
        '[aria-label="Weihnachtsillustration schließen"]',
      )!
      .click();
    await fixture.whenStable();
    expect(host.querySelector('img[src*="santa"]')).toBeNull();
    tap();
    await fixture.whenStable();
    expect(show).toHaveBeenCalledOnce();
    expect(host.querySelector('.account-panel')).not.toBeNull();
  });

  it('preserves the inclusive four-second gap and resets after a longer gap', async () => {
    const { show, tap } = await shell();
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(10_000);
    tap();
    now.mockReturnValue(14_001);
    tap();
    for (const time of [18_001, 22_001, 26_001]) {
      now.mockReturnValue(time);
      tap();
    }
    expect(show).not.toHaveBeenCalled();
    now.mockReturnValue(30_001);
    tap();
    expect(show).toHaveBeenCalledOnce();
    now.mockRestore();
  });

  it('discards taps and an open image across account/session changes and logout', async () => {
    const { fixture, session, host, show, tap, dialog } = await shell();
    for (let n = 0; n < 4; n++) tap();
    session.account.update((account) => ({
      ...account!,
      authenticationGeneration: '2',
    }));
    await fixture.whenStable();
    tap();
    expect(show).not.toHaveBeenCalled();
    session.account.update((account) => ({ ...account!, accountId: 'b' }));
    await fixture.whenStable();
    for (let n = 0; n < 5; n++) tap();
    await fixture.whenStable();
    expect(show).toHaveBeenCalledOnce();
    session.account.set(null);
    await fixture.whenStable();
    expect(dialog.open).toBe(false);
    expect(host.querySelector('img[src*="santa"]')).toBeNull();
    expect(host.querySelector('button.account')).toBeNull();
  });
});
