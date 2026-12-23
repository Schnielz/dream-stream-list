import { Injectable, inject, signal } from '@angular/core';
import {
  isAgentTokenCreateResponse,
  isAgentTokenListResponse,
  isAgentTokenRevokeAllResponse,
  isAgentTokenRevokeResponse,
  isValidStreamName,
  type AgentTokenCreateRequest,
  type AgentTokenSummary,
} from '@dream-stream/contracts';
import { ApiFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { I18n } from './i18n/i18n';
import { noticeSignal } from './i18n/notice';

/** What the create form submits; the password is never kept. */
export type AgentTokenDraft = AgentTokenCreateRequest;

/**
 * Agent token management (ADR-28 §6). Holds the list and the outcome of the
 * last command; the plaintext of a new token is only returned to the caller
 * and never stored here. Answers of an older session are dropped.
 */
@Injectable({ providedIn: 'root' })
export class AgentTokenAdmin {
  private readonly api = inject(ReadApi);
  private readonly session = inject(SessionState);
  private readonly i18n = inject(I18n);
  readonly tokens = signal<readonly AgentTokenSummary[]>([]);
  readonly loaded = signal(false);
  readonly pending = signal(false);
  readonly message = noticeSignal(this.i18n);
  /** A create had an unknown outcome: no new create until the list is re-read. */
  readonly needsRefresh = signal(false);

  private seenGeneration = -1;
  private identity(): string | null {
    const account = this.session.account();
    return account
      ? `${account.accountId}:${account.authenticationGeneration}:${this.session.sessionGeneration()}`
      : null;
  }
  /** Drops list and state that belonged to a previous session or account. */
  syncSession(): void {
    const generation = this.session.sessionGeneration();
    if (generation === this.seenGeneration) return;
    this.seenGeneration = generation;
    this.tokens.set([]);
    this.loaded.set(false);
    this.pending.set(false);
    this.needsRefresh.set(false);
    this.message.set('');
  }

  private begin(): { identity: string; generation: number } | null {
    this.syncSession();
    const identity = this.identity();
    if (!identity || this.pending()) return null;
    this.pending.set(true);
    return { identity, generation: this.session.sessionGeneration() };
  }

  /** Common answers to definite rejections. Returns false for unclear ones. */
  private rejected(error: unknown, generation: number): boolean {
    if (!(error instanceof ApiFailure)) return false;
    switch (error.status) {
      case 401:
        this.message.set(this.i18n.t('shell.sessionExpiredSignInAgain'));
        this.session.rejectSession(generation);
        return true;
      case 400:
        this.message.set(this.i18n.t('shell.invalidInputCheck'));
        return true;
      case 403:
        this.message.set(this.i18n.t('shell.wrongPasswordOrStreamGone'));
        return true;
      case 409:
        this.message.set(this.i18n.t('shell.tokenLimitReached'));
        return true;
      case 413:
        this.message.set(this.i18n.t('shell.requestTooLarge'));
        return true;
      case 429:
        this.message.set(this.i18n.t('shell.tooManyAttempts'));
        return true;
      default:
        return false;
    }
  }

  async load(): Promise<void> {
    const started = this.begin();
    if (!started) return;
    try {
      await this.reload(started.identity, started.generation);
    } finally {
      this.pending.set(false);
    }
  }

  private async reload(identity: string, generation: number): Promise<void> {
    try {
      const response = await this.api.agentTokens();
      if (this.identity() !== identity) return;
      if (!isAgentTokenListResponse(response)) throw new Error('Unidentified');
      this.tokens.set(response.agentTokens);
      this.loaded.set(true);
      this.needsRefresh.set(false);
    } catch (error) {
      if (this.identity() !== identity) return;
      if (!(error instanceof ApiFailure && error.status === 401))
        this.message.set(this.i18n.t('shell.tokensLoadFailed'));
      else this.rejected(error, generation);
    }
  }

  /**
   * Creates a token and returns its plaintext once, or null. An unclear
   * outcome is never repeated: the list must be re-read first, and an
   * unexpected extra token can be revoked there.
   */
  async create(draft: AgentTokenDraft): Promise<string | null> {
    if (!isValidStreamName(draft.name)) {
      this.message.set(this.i18n.t('shell.tokenNameHint'));
      return null;
    }
    this.syncSession();
    if (this.needsRefresh()) return null;
    const started = this.begin();
    if (!started) return null;
    this.message.set(this.i18n.t('shell.tokenCreating'));
    try {
      const response = await this.api.createAgentToken(draft);
      if (this.identity() !== started.identity) return null;
      if (!isAgentTokenCreateResponse(response))
        throw new Error('Unidentified');
      this.tokens.update((list) => [...list, response.agentToken]);
      this.message.set(
        this.i18n.t('shell.tokenCreatedNamed', {
          name: response.agentToken.name,
        }),
      );
      return response.token;
    } catch (error) {
      if (this.identity() !== started.identity) return null;
      if (!this.rejected(error, started.generation)) {
        this.needsRefresh.set(true);
        this.message.set(this.i18n.t('shell.tokenCreateUnclearRefresh'));
      }
      return null;
    } finally {
      this.pending.set(false);
    }
  }

  /** Revoking is idempotent, so an unclear outcome may simply be repeated. */
  async revoke(tokenId: string): Promise<boolean> {
    const started = this.begin();
    if (!started) return false;
    try {
      const response = await this.api.revokeAgentToken(tokenId);
      if (this.identity() !== started.identity) return false;
      if (!isAgentTokenRevokeResponse(response) || response.tokenId !== tokenId)
        throw new Error('Unidentified');
      this.tokens.update((list) => list.filter((t) => t.tokenId !== tokenId));
      this.message.set(this.i18n.t('shell.tokenRevoked'));
      return true;
    } catch (error) {
      if (this.identity() !== started.identity) return false;
      if (error instanceof ApiFailure && error.status === 403) {
        this.message.set(this.i18n.t('shell.tokenNotFoundReloading'));
        await this.reload(started.identity, started.generation);
      } else if (!this.rejected(error, started.generation))
        this.message.set(this.i18n.t('shell.tokenRevokeUnclear'));
      return false;
    } finally {
      this.pending.set(false);
    }
  }

  /** „Alle Tokens widerrufen“: emergency path, idempotent. */
  async revokeAll(): Promise<boolean> {
    const started = this.begin();
    if (!started) return false;
    try {
      const response = await this.api.revokeAllAgentTokens();
      if (this.identity() !== started.identity) return false;
      if (!isAgentTokenRevokeAllResponse(response))
        throw new Error('Unidentified');
      this.tokens.set([]);
      this.message.set(
        response.revokedCount === 1
          ? this.i18n.t('shell.tokenRevokedOne')
          : this.i18n.t('shell.tokensRevokedOther', {
              count: response.revokedCount,
            }),
      );
      return true;
    } catch (error) {
      if (this.identity() !== started.identity) return false;
      if (!this.rejected(error, started.generation))
        this.message.set(this.i18n.t('shell.tokensRevokeAllUnclear'));
      return false;
    } finally {
      this.pending.set(false);
    }
  }

  /** Re-reads the list after an unclear outcome. */
  async refresh(): Promise<void> {
    await this.load();
  }
}
