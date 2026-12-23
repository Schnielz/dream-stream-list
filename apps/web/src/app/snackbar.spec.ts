import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { inject, signal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SAVED_MESSAGE, SessionState } from './session-state';
import { I18n } from './i18n/i18n';
import { noticeSignal } from './i18n/notice';
import {
  PROGRESS_DELAY_MS,
  PROGRESS_MIN_MS,
  SNACKBAR_MS,
  Snackbar,
} from './snackbar';
import { StreamAdmin } from './stream-admin';
import { StreamNav } from './stream-nav';

describe('Snackbar progress messages (#187)', () => {
  const writeMessage = signal('');
  let fixture: ComponentFixture<Snackbar>;

  const snackText = () =>
    (fixture.nativeElement as HTMLElement)
      .querySelector('.snackbar .text')
      ?.textContent?.trim() ?? null;
  const advance = (ms: number) => {
    vi.advanceTimersByTime(ms);
    fixture.detectChanges();
  };
  const say = (text: string) => {
    writeMessage.set(text);
    fixture.detectChanges();
  };

  beforeEach(() => {
    vi.useFakeTimers();
    writeMessage.set('');
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SessionState,
          useValue: {
            account: signal({ accountId: 'a' }),
            undo: signal(null),
            undoSeconds: signal(0),
            writeMessage,
            message: signal(''),
            undoDelete: () => Promise.resolve(),
          },
        },
        { provide: StreamNav, useValue: { notice: signal('') } },
        { provide: StreamAdmin, useValue: { message: signal('') } },
      ],
    });
    fixture = TestBed.createComponent(Snackbar);
    // #352: these specs assert German texts; the catalog defaults to English.
    TestBed.inject(I18n).setLanguage('de');
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    vi.useRealTimers();
  });

  it('shows nothing for a save that is confirmed quickly', () => {
    say('Speicherung ausstehend …');
    expect(snackText()).toBeNull();
    advance(PROGRESS_DELAY_MS - 1);
    expect(snackText()).toBeNull();
    say(SAVED_MESSAGE);
    advance(PROGRESS_DELAY_MS + PROGRESS_MIN_MS);
    expect(snackText()).toBeNull();
  });

  it('shows a slow save late and keeps it long enough to read', () => {
    say('Speicherung ausstehend …');
    advance(PROGRESS_DELAY_MS);
    expect(snackText()).toBe('Speicherung ausstehend …');
    // Confirmed right after it appeared: it stays until readable.
    advance(100);
    say(SAVED_MESSAGE);
    expect(snackText()).toBe('Speicherung ausstehend …');
    advance(PROGRESS_MIN_MS - 101);
    expect(snackText()).toBe('Speicherung ausstehend …');
    advance(1);
    expect(snackText()).toBeNull();
  });

  it('removes a progress message that was on screen long enough at once', () => {
    say('Speicherung ausstehend …');
    advance(PROGRESS_DELAY_MS + PROGRESS_MIN_MS);
    say(SAVED_MESSAGE);
    expect(snackText()).toBeNull();
  });

  it('replaces progress with an error at once', () => {
    say('Speicherung ausstehend …');
    advance(PROGRESS_DELAY_MS);
    say('Änderung abgelehnt. Aktuellen Stand prüfen.');
    expect(snackText()).toBe('Änderung abgelehnt. Aktuellen Stand prüfen.');
  });

  it('shows an error after a quick save at once and keeps it', () => {
    say('Speicherung ausstehend …');
    say('Ausgang unklar. Nicht erneut senden; Ergebnis aufklären.');
    expect(snackText()).toBe(
      'Ausgang unklar. Nicht erneut senden; Ergebnis aufklären.',
    );
    advance(SNACKBAR_MS * 2);
    expect(snackText()).toBe(
      'Ausgang unklar. Nicht erneut senden; Ergebnis aufklären.',
    );
  });

  it('still hides finished messages after SNACKBAR_MS', () => {
    say('Offline: Stream gewechselt.');
    expect(snackText()).toBe('Offline: Stream gewechselt.');
    advance(SNACKBAR_MS);
    expect(snackText()).toBeNull();
  });
});

describe('Snackbar undo message (#199)', () => {
  const undo = signal<{ deleteOperationId: string; expiresAt: string } | null>(
    null,
  );
  const undoDelete = vi.fn(() => Promise.resolve());
  let fixture: ComponentFixture<Snackbar>;
  const host = () => fixture.nativeElement as HTMLElement;
  const snack = () => host().querySelector('.snackbar');
  const deleted = (id: string) => {
    undo.set({ deleteOperationId: id, expiresAt: '2999-01-01T00:00:00Z' });
    fixture.detectChanges();
  };

  beforeEach(() => {
    undo.set(null);
    undoDelete.mockClear();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SessionState,
          useValue: {
            account: signal({ accountId: 'a' }),
            undo,
            undoSeconds: signal(5),
            writeMessage: signal(''),
            message: signal(''),
            undoDelete,
          },
        },
        { provide: StreamNav, useValue: { notice: signal('') } },
        { provide: StreamAdmin, useValue: { message: signal('') } },
      ],
    });
    fixture = TestBed.createComponent(Snackbar);
    // #352: these specs assert German texts; the catalog defaults to English.
    TestBed.inject(I18n).setLanguage('de');
    fixture.detectChanges();
  });
  afterEach(() => fixture.destroy());

  it('offers „Meldung schließen“ next to „Rückgängig“; closing does not undo', () => {
    deleted('op-1');
    const close = snack()?.querySelector<HTMLButtonElement>(
      'button[aria-label="Meldung schließen"]',
    );
    expect(snack()?.textContent).toContain('Rückgängig (5 s)');
    expect(close).toBeTruthy();
    close!.click();
    fixture.detectChanges();
    expect(snack()).toBeNull();
    expect(undoDelete).not.toHaveBeenCalled();
  });

  it('shows the message again for the next deletion after closing', () => {
    deleted('op-1');
    snack()!
      .querySelector<HTMLButtonElement>(
        'button[aria-label="Meldung schließen"]',
      )!
      .click();
    fixture.detectChanges();
    expect(snack()).toBeNull();
    deleted('op-2');
    expect(snack()?.textContent).toContain('Gelöscht.');
  });

  it('just disappears when the undo period ends, without an expiry hint', () => {
    deleted('op-1');
    undo.set(null);
    fixture.detectChanges();
    expect(snack()).toBeNull();
    expect(host().textContent).not.toContain('abgelaufen');
  });
});

describe('Snackbar × keeps focus off <body> (#199)', () => {
  const undo = signal<{ deleteOperationId: string; expiresAt: string } | null>(
    null,
  );
  const admin = signal('');
  let fixture: ComponentFixture<Snackbar>;
  let page: HTMLElement;

  function create(scope: 'app' | 'dialog', container?: HTMLElement) {
    fixture = TestBed.createComponent(Snackbar);
    // #352: these specs assert German texts; the catalog defaults to English.
    TestBed.inject(I18n).setLanguage('de');
    fixture.componentRef.setInput('scope', scope);
    if (container) container.append(fixture.nativeElement as HTMLElement);
    fixture.detectChanges();
  }
  const closeButton = () =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      'button[aria-label="Meldung schließen"]',
    )!;
  /** Keyboard user: focus moves from `from` onto ×, then activates it. */
  function closeFrom(from: HTMLElement | null) {
    from?.focus();
    closeButton().focus();
    expect(document.activeElement).toBe(closeButton());
    closeButton().click();
    fixture.detectChanges();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('.snackbar'),
    ).toBeNull();
  }

  beforeEach(() => {
    undo.set(null);
    admin.set('');
    page = document.createElement('main');
    page.innerHTML = `
      <button id="row">Zeile</button>
      <div class="stream-scroll" tabindex="0"></div>
      <section class="composer-input"><textarea></textarea></section>`;
    document.body.append(page);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SessionState,
          useValue: {
            account: signal({ accountId: 'a' }),
            undo,
            undoSeconds: signal(5),
            writeMessage: signal(''),
            message: signal(''),
            undoDelete: () => Promise.resolve(),
          },
        },
        { provide: StreamNav, useValue: { notice: signal('') } },
        { provide: StreamAdmin, useValue: { message: admin } },
      ],
    });
  });
  afterEach(() => {
    fixture.destroy();
    page.remove();
    document.querySelector('dialog')?.remove();
  });
  const deleted = () => {
    undo.set({ deleteOperationId: 'op', expiresAt: '2999-01-01T00:00:00Z' });
    fixture.detectChanges();
  };

  it('returns focus to the element focused before the message', () => {
    create('app');
    deleted();
    const row = page.querySelector<HTMLElement>('#row')!;
    closeFrom(row);
    expect(document.activeElement).toBe(row);
  });

  it('falls back to the composer when the previous element is gone', () => {
    create('app');
    deleted();
    const row = page.querySelector<HTMLElement>('#row')!;
    row.focus();
    closeButton().focus();
    row.remove();
    closeButton().click();
    fixture.detectChanges();
    expect(document.activeElement).toBe(page.querySelector('textarea'));
  });

  it('falls back to the stream when the composer is disabled', () => {
    create('app');
    deleted();
    page.querySelector('textarea')!.disabled = true;
    closeFrom(null);
    expect(document.activeElement).toBe(page.querySelector('.stream-scroll'));
  });

  it('keeps focus inside the dialog for the dialog-scoped message', () => {
    const dialog = document.createElement('dialog');
    dialog.innerHTML = '<button id="rename">Umbenennen</button>';
    document.body.append(dialog);
    dialog.setAttribute('open', '');
    create('dialog', dialog);
    admin.set('Stream umbenannt.');
    fixture.detectChanges();
    // Focus came from outside the dialog (e.g. the page behind it).
    closeFrom(page.querySelector<HTMLElement>('#row'));
    expect(document.activeElement).toBe(dialog.querySelector('#rename'));
  });

  it('focuses the dialog itself when no enabled control remains inside it', () => {
    const dialog = document.createElement('dialog');
    dialog.innerHTML = '<button disabled>Umbenennen</button>';
    document.body.append(dialog);
    dialog.setAttribute('open', '');
    create('dialog', dialog);
    admin.set('Stream umbenannt.');
    fixture.detectChanges();
    closeFrom(page.querySelector<HTMLElement>('#row'));
    expect(document.activeElement).toBe(dialog);
  });

  it('does not restore body even if it was explicitly focusable before entry', () => {
    create('app');
    deleted();
    document.body.tabIndex = -1;
    try {
      closeFrom(document.body);
      expect(document.activeElement).toBe(page.querySelector('textarea'));
    } finally {
      document.body.removeAttribute('tabindex');
    }
  });

  it('also moves focus when the message hides itself while focused', () => {
    vi.useFakeTimers();
    try {
      create('dialog');
      admin.set('Stream umbenannt.');
      fixture.detectChanges();
      const row = page.querySelector<HTMLElement>('#row')!;
      row.focus();
      closeButton().focus();
      vi.advanceTimersByTime(SNACKBAR_MS);
      fixture.detectChanges();
      expect(document.activeElement).toBe(row);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Snackbar language switch (#355)', () => {
  const failed = 'Einträge konnten nicht geladen werden.';
  let fixture: ComponentFixture<Snackbar>;
  let i18n: I18n;
  let message: ReturnType<typeof noticeSignal>;

  const element = () => fixture.nativeElement as HTMLElement;
  const snackText = () =>
    element().querySelector('.snackbar .text')?.textContent?.trim() ?? null;
  const language = (value: 'de' | 'en') => {
    i18n.setLanguage(value);
    fixture.detectChanges();
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SessionState,
          useFactory: () => ({
            account: signal({ accountId: 'a' }),
            undo: signal(null),
            undoSeconds: signal(0),
            writeMessage: signal(''),
            message: noticeSignal(inject(I18n)),
          }),
        },
        { provide: StreamNav, useValue: { notice: signal('') } },
        { provide: StreamAdmin, useValue: { message: signal('') } },
      ],
    });
    i18n = TestBed.inject(I18n);
    i18n.setLanguage('de');
    message = TestBed.inject(SessionState).message;
    fixture = TestBed.createComponent(Snackbar);
    message.set(failed);
    fixture.detectChanges();
  });

  afterEach(() => fixture.destroy());

  it('shows a visible message in the new language', () => {
    expect(snackText()).toBe(failed);
    language('en');
    expect(snackText()).toBe("Couldn't load the entries.");
  });

  it('keeps a closed message closed, but shows the next one', () => {
    element().querySelector<HTMLButtonElement>('.close')!.click();
    fixture.detectChanges();
    expect(snackText()).toBeNull();
    language('en');
    expect(snackText()).toBeNull();
    language('de');
    expect(snackText()).toBeNull();
    message.set(i18n.t('shell.streamsLoadFailed'));
    fixture.detectChanges();
    expect(snackText()).toBe(i18n.t('shell.streamsLoadFailed'));
  });
});
