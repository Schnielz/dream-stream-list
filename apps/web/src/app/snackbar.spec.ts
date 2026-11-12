import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { signal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SAVED_MESSAGE, SessionState } from './session-state';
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
            undoExpired: signal(false),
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
