import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './app';
import { blockLocalStorage } from './blocked-storage.testing';
import { I18n } from './i18n/i18n';
import { InvitationInbox } from './invitation-inbox';
import { NotificationJump } from './notification-jump';
import { LATEST_RELEASE } from './release-notes-version';
import { SessionState } from './session-state';
import { ShareHandoff } from './share-handoff';

/**
 * #389: „Was ist neu?“ opens by itself once per device after an update, never
 * on a new device and never while it would disturb; else from the menu.
 */
const SEEN = 'dsl.releaseNotes.seen.v1';
const LANGUAGE = 'dream-stream-language';

interface Setup {
  /** Runs before the session becomes ready (blocking conditions). */
  prepare?: (session: SessionState) => void;
}

async function app({ prepare }: Setup = {}) {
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
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };
  prepare?.(session);
  session.ready.set(true);
  await settle();
  const host = fixture.nativeElement as HTMLElement;
  const dialog = () =>
    host.querySelector<HTMLDialogElement>('dialog.release-notes-dialog');
  const open = () => !!dialog()?.open;
  const openFromMenu = async () => {
    host.querySelector<HTMLButtonElement>('button.account')!.click();
    await settle();
    [...host.querySelectorAll<HTMLButtonElement>('.account-panel button')]
      .find((b) =>
        /^(Was ist neu\?|What's new\?)$/u.test(b.textContent.trim()),
      )!
      .click();
    await settle();
  };
  return { host, session, settle, dialog, open, openFromMenu };
}

const existingDevice = () => localStorage.setItem(LANGUAGE, 'de');
const latest = String(LATEST_RELEASE);

describe('release notes: when they open by themselves (#389)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    TestBed.resetTestingModule();
    localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.querySelectorAll('[data-test-blocker]').forEach((e) => e.remove());
  });

  it('a new device is marked as seen silently, before the language is cached', async () => {
    const { open } = await app();
    expect(open()).toBe(false);
    expect(localStorage.getItem(SEEN)).toBe(latest);
    // The I18n effect has run by now: the state read the storage before it.
    expect(localStorage.getItem(LANGUAGE)).not.toBeNull();
  });

  it('a device from before this feature sees them once and is marked', async () => {
    existingDevice();
    const { open } = await app();
    expect(open()).toBe(true);
    expect(localStorage.getItem(SEEN)).toBe(latest);
  });

  it('an older seen release shows them', async () => {
    localStorage.setItem(SEEN, String(LATEST_RELEASE - 1));
    expect((await app()).open()).toBe(true);
  });

  it.each([latest, String(LATEST_RELEASE + 1)])(
    'seen release %s shows nothing',
    async (seen) => {
      existingDevice();
      localStorage.setItem(SEEN, seen);
      expect((await app()).open()).toBe(false);
      expect(localStorage.getItem(SEEN)).toBe(seen);
    },
  );

  it('an invalid value on an existing device counts as never seen', async () => {
    existingDevice();
    localStorage.setItem(SEEN, 'broken');
    expect((await app()).open()).toBe(true);
  });

  it('an invalid value on a new device is replaced silently', async () => {
    localStorage.setItem(SEEN, '-1');
    expect((await app()).open()).toBe(false);
    expect(localStorage.getItem(SEEN)).toBe(latest);
  });

  it('blocked storage never opens them, the menu still does', async () => {
    const restore = blockLocalStorage();
    try {
      const { open, openFromMenu } = await app();
      expect(open()).toBe(false);
      await openFromMenu();
      expect(open()).toBe(true);
    } finally {
      restore();
    }
  });

  it('storage that cannot be written never opens them', async () => {
    existingDevice();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect((await app()).open()).toBe(false);
  });

  const blockers: [string, (session: SessionState) => void][] = [
    ['an unconfirmed session', (s) => s.offlineUnconfirmed.set(true)],
    [
      'another open dialog',
      () => {
        const other = document.createElement('dialog');
        other.setAttribute('open', '');
        other.dataset['testBlocker'] = '';
        document.body.append(other);
      },
    ],
    [
      'the share view',
      () => TestBed.inject(ShareHandoff).state.set({ kind: 'empty' }),
    ],
    ['an invitation', () => TestBed.inject(InvitationInbox).token.set('t')],
    [
      'a notification jump',
      () =>
        TestBed.inject(NotificationJump).clicked({
          streamId: 'A'.repeat(22),
          entryId: 'B'.repeat(22),
        }),
    ],
    [
      'a focused text field',
      () => {
        const field = document.createElement('textarea');
        field.dataset['testBlocker'] = '';
        document.body.append(field);
        field.focus();
      },
    ],
    ['an unsaved draft', (s) => s.beginCreate('item')],
    [
      'a hidden document',
      () => {
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      },
    ],
  ];

  it.each(blockers)(
    '%s blocks it for this start, without marking it seen',
    async (_name, block) => {
      existingDevice();
      const { open, session, settle } = await app({ prepare: block });
      expect(open()).toBe(false);
      expect(localStorage.getItem(SEEN)).toBeNull();
      // Not queued: the condition going away opens nothing.
      session.offlineUnconfirmed.set(false);
      session.discardDraft();
      document
        .querySelectorAll('[data-test-blocker]')
        .forEach((e) => e.remove());
      session.ready.set(false);
      await settle();
      session.ready.set(true);
      await settle();
      expect(open()).toBe(false);
    },
  );
});

describe('release notes dialog (#389)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    TestBed.resetTestingModule();
    localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('sits in the account menu right above „Abmelden“', async () => {
    const { host, settle } = await app();
    host.querySelector<HTMLButtonElement>('button.account')!.click();
    await settle();
    expect(
      [...host.querySelectorAll('.account-panel button')].map((b) =>
        b.textContent.trim(),
      ),
    ).toEqual(['Einstellungen', 'Agenten-Tokens', 'Was ist neu?', 'Abmelden']);
  });

  it('shows the news, follows the language and returns the focus', async () => {
    const { host, dialog, open, openFromMenu, settle } = await app();
    await openFromMenu();
    const title = dialog()!.querySelector<HTMLElement>('h2')!;
    expect(title.textContent.trim()).toBe('Was ist neu?');
    expect(document.activeElement).toBe(title);
    expect(dialog()!.querySelectorAll('li')).toHaveLength(3);
    expect(dialog()!.textContent).toContain('eigenen Hintergrund');
    TestBed.inject(I18n).setLanguage('en');
    await settle();
    expect(title.textContent.trim()).toBe("What's new?");
    expect(dialog()!.textContent).toContain('its own background');
    expect(dialog()!.textContent).not.toContain('eigenen Hintergrund');
    dialog()!
      .querySelector<HTMLButtonElement>(
        'button[aria-label="Close \\"What\'s new?\\""]',
      )!
      .click();
    await settle();
    expect(open()).toBe(false);
    expect(document.activeElement).toBe(host.querySelector('button.account'));
  });

  it('closes when the session ends', async () => {
    const { open, openFromMenu, session, settle } = await app();
    await openFromMenu();
    session.account.set(null);
    await settle();
    expect(open()).toBe(false);
  });
});
