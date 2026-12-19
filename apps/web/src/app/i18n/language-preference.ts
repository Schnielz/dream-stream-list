import { Injectable, inject, signal } from '@angular/core';
import type { Language } from '@dream-stream/contracts';
import { ApiFailure, NetworkFailure, ReadApi } from '../read-api';
import { I18n } from './i18n';

/**
 * #352 (ADR-39 §1/§3): syncs the account's language preference. Follows the
 * same account-scoped pattern as `FolderStateService`/`StreamIconState`:
 * `setAccount` discards stale state on logout/account switch, `load` is
 * called once the session is confirmed. `select` applies the language
 * immediately (offline-first UX) and persists it; a failed `PUT` keeps the
 * local language and reports a short error via `lastError` (a signal,
 * consumed by the settings dialog's inline error message).
 */
@Injectable({ providedIn: 'root' })
export class LanguagePreferenceService {
  private readonly api = inject(ReadApi);
  private readonly i18n = inject(I18n);

  private currentAccountId: string | null = null;
  /** Account whose preference was read successfully (or is being read). */
  private loadedFor: string | null = null;
  /** Set right after a failed `select`; cleared by the consumer. */
  readonly lastError = signal(false);

  setAccount(accountId: string | null): void {
    if (accountId !== this.currentAccountId) this.loadedFor = null;
    this.currentAccountId = accountId;
  }

  /**
   * Reads the preference once per account: on the first online moment
   * after the session is confirmed (an offline start sends no request and
   * catches up on the next successful poll). A failed read retries later.
   */
  async loadOnce(accountId: string): Promise<void> {
    if (this.loadedFor === accountId) return;
    this.loadedFor = accountId;
    if (!(await this.load(accountId)) && this.loadedFor === accountId)
      this.loadedFor = null;
  }

  private isCurrent(accountId: string): boolean {
    return this.currentAccountId === accountId;
  }

  /**
   * Called once the session is confirmed. `null` (no chosen language yet)
   * stores the browser-derived effective language once; a stored value is
   * applied. Network/auth failures keep the current (cached device)
   * language silently.
   */
  async load(accountId: string): Promise<boolean> {
    let response: { language: Language | null };
    try {
      response = await this.api.preferences();
    } catch (error) {
      if (error instanceof NetworkFailure || error instanceof ApiFailure)
        return false;
      throw error;
    }
    if (!this.isCurrent(accountId)) return true;
    if (response.language !== null) {
      this.i18n.setLanguage(response.language);
      return true;
    }
    const effective = this.i18n.language();
    try {
      await this.api.putPreference(effective);
    } catch (error) {
      if (error instanceof NetworkFailure || error instanceof ApiFailure)
        return true;
      throw error;
    }
    return true;
  }

  /** Switches immediately, then persists; failure keeps the local choice. */
  async select(language: Language): Promise<void> {
    const accountId = this.currentAccountId;
    this.i18n.setLanguage(language);
    if (!accountId) return;
    try {
      await this.api.putPreference(language);
      if (this.isCurrent(accountId)) this.lastError.set(false);
    } catch (error) {
      if (error instanceof NetworkFailure || error instanceof ApiFailure) {
        if (this.isCurrent(accountId)) this.lastError.set(true);
        return;
      }
      throw error;
    }
  }
}
