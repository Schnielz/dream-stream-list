import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './app';
import { PushDevice } from './push-device';
import { SessionState } from './session-state';
import { StreamNav } from './stream-nav';

/**
 * #271 AC 5/9: the profile menu offers „Einstellungen“ (a modal dialog with
 * Darstellung, Akzentfarbe and the device's notifications, D4) instead of
 * showing those settings itself; in an open stream it also says „Stream
 * bearbeiten“ (D2); on the overview that entry is gone (#328, FAB only).
 */
async function shell() {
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
  // No service worker in jsdom: set the device state directly.
  TestBed.inject(PushDevice).status.set('off');
  const host = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };
  const openPanel = async () => {
    host.querySelector<HTMLButtonElement>('button.account')!.click();
    await settle();
    return host.querySelector<HTMLElement>('.account-panel')!;
  };
  const labels = (root: Element) =>
    [...root.querySelectorAll('button')].map((b) => b.textContent?.trim());
  return { fixture, host, settle, openPanel, labels };
}

const settingsDialog = (host: HTMLElement) =>
  host.querySelector<HTMLDialogElement>('dialog.settings-dialog');

describe('settings dialog and profile menu (#271)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('the profile menu lists the actions only; settings moved into a dialog (#328: no stream-manager entry on the overview)', async () => {
    const { host, openPanel, labels } = await shell();
    const panel = await openPanel();
    expect(labels(panel)).toEqual([
      'Einstellungen',
      'Agenten-Tokens',
      'Was ist neu?',
      'Abmelden',
    ]);
    expect(panel.querySelector('input[type="radio"]')).toBeNull();
    expect(panel.textContent).not.toContain('Darstellung');
    expect(panel.textContent).not.toContain('Akzentfarbe');
    expect(panel.textContent).not.toContain('Benachrichtigungen');
    // Nothing of the dialog is loaded before it is asked for.
    expect(settingsDialog(host)).toBeNull();
  });

  it('„Einstellungen“ opens a modal dialog with appearance, accent and notifications', async () => {
    const { host, openPanel, settle } = await shell();
    const panel = await openPanel();
    [...panel.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Einstellungen')!
      .click();
    await settle();
    const dialog = settingsDialog(host)!;
    expect(dialog.open).toBe(true);
    expect(host.querySelector('.account-panel')).toBeNull();
    const title = dialog.querySelector<HTMLElement>('#settings-title')!;
    expect(title.textContent?.trim()).toBe('Einstellungen');
    expect(document.activeElement).toBe(title);
    const text = dialog.textContent ?? '';
    expect(text).toContain('Darstellung');
    expect(text).toContain('Akzentfarbe');
    expect(text).toContain('Benachrichtigungen auf diesem Gerät');
    // Order (D4): Darstellung, Akzentfarbe, Benachrichtigungen.
    expect(text.indexOf('Darstellung')).toBeLessThan(
      text.indexOf('Akzentfarbe'),
    );
    expect(text.indexOf('Akzentfarbe')).toBeLessThan(
      text.indexOf('Benachrichtigungen'),
    );
    expect(
      dialog.querySelectorAll('input[name="theme-preference"]'),
    ).toHaveLength(3);
    // The × closes it; the focus returns to the profile button.
    dialog
      .querySelector<HTMLButtonElement>(
        'button[aria-label="Einstellungen schließen"]',
      )!
      .click();
    await settle();
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(host.querySelector('button.account'));
  });

  it('Back closes the settings dialog and stays in the app (AC 9)', async () => {
    const { host, openPanel, settle } = await shell();
    const push = vi.spyOn(history, 'pushState');
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    const panel = await openPanel();
    [...panel.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Einstellungen')!
      .click();
    await settle();
    expect(push).toHaveBeenCalledOnce();
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    await settle();
    expect(settingsDialog(host)!.open).toBe(false);
    expect(back).not.toHaveBeenCalled();
    expect(TestBed.inject(StreamNav).view()).toBe('list');
    expect(document.activeElement).toBe(host.querySelector('button.account'));
  });

  it('in an open stream the menu offers „Stream bearbeiten“ (AC 5, D2)', async () => {
    const { openPanel, labels, settle, fixture } = await shell();
    TestBed.inject(StreamNav).view.set('stream');
    await fixture.whenStable();
    await settle();
    const panel = await openPanel();
    // #340: „Stream bearbeiten“ no longer lives in the account menu.
    expect(labels(panel)).toEqual([
      'Einstellungen',
      'Agenten-Tokens',
      'Was ist neu?',
      'Abmelden',
    ]);
  });

  it('#352: shows English settings text (appearance, accent, push, close) when the browser language is English', async () => {
    const languages = Object.getOwnPropertyDescriptor(
      window.navigator,
      'languages',
    );
    Object.defineProperty(window.navigator, 'languages', {
      value: ['en-US'],
      configurable: true,
    });
    // A prior test's resolved language is cached on this device; clear it
    // so App's constructor falls back to the browser language again.
    window.localStorage.removeItem('dream-stream-language');
    try {
      const { host, openPanel, settle } = await shell();
      const panel = await openPanel();
      [...panel.querySelectorAll('button')]
        .find((b) => b.textContent?.trim() === 'Settings')!
        .click();
      await settle();
      const dialog = settingsDialog(host)!;
      const title = dialog.querySelector<HTMLElement>('#settings-title')!;
      expect(title.textContent?.trim()).toBe('Settings');
      const text = dialog.textContent ?? '';
      expect(text).toContain('Appearance');
      expect(text).toContain('Accent colour');
      expect(text).toContain('Notifications on this device');
      expect(text).toContain('Off.');
      expect(text).toContain('Enable');
      expect(
        dialog.querySelector('button[aria-label="Close settings"]'),
      ).not.toBeNull();
    } finally {
      if (languages)
        Object.defineProperty(window.navigator, 'languages', languages);
    }
  });
});
