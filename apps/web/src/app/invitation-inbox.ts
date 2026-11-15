import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { SessionState } from './session-state';

/** ADR-30 §2: `https://<origin>/einladung#<token>`. */
export const INVITATION_PATH = '/einladung';

let captured: string | null = null;

/**
 * Runs once before the app starts: on `/einladung` it takes the token from
 * the fragment and removes it from the address bar and the history entry at
 * once. The token never goes into a URL the app requests, into storage or a
 * log; it lives in memory only. Returns whether a link was opened.
 */
export function captureInvitationFromLocation(
  location: Pick<Location, 'pathname' | 'hash'> = window.location,
  history: Pick<History, 'replaceState'> = window.history,
): boolean {
  if (location.pathname !== INVITATION_PATH) return false;
  let token = location.hash.slice(1);
  try {
    token = decodeURIComponent(token);
  } catch {
    // Malformed escapes: the panel reports the link as invalid.
  }
  history.replaceState(null, '', '/');
  captured = token;
  return true;
}

/** For tests: forget a captured token that no inbox took over. */
export function resetCapturedInvitation(): void {
  captured = null;
}

/**
 * The opened invitation token, in memory only. It waits for a login when
 * nobody is signed in, and is dropped on logout, session end or an account
 * switch (ADR-30 §7). A reload loses it on purpose: the link must be opened
 * again.
 */
@Injectable({ providedIn: 'root' })
export class InvitationInbox {
  private readonly session = inject(SessionState);
  readonly token = signal<string | null>(captured);

  constructor() {
    captured = null;
    let bound: string | undefined;
    effect(() => {
      const accountId = this.session.account()?.accountId;
      untracked(() => {
        if (!this.token()) {
          bound = undefined;
          return;
        }
        if (bound === undefined) bound = accountId;
        else if (accountId !== bound) this.discard();
      });
    });
  }

  discard(): void {
    this.token.set(null);
  }
}
