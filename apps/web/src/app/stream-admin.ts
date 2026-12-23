import { Injectable, inject, signal } from '@angular/core';
import {
  isStreamCreateResponse,
  isStreamDeleteResponse,
  isStreamRenameResponse,
  isValidStreamName,
} from '@dream-stream/contracts';
import { ApiFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { I18n } from './i18n/i18n';
import { noticeSignal } from './i18n/notice';

/**
 * Create, rename and delete streams. Stream list and selection stay in
 * `SessionState`; this service only adds the management commands and keeps
 * its own pending/outcome state so an unclear create is never repeated blind.
 */
@Injectable({ providedIn: 'root' })
export class StreamAdmin {
  private readonly i18n = inject(I18n);
  private readonly api = inject(ReadApi);
  private readonly session = inject(SessionState);
  readonly pending = signal(false);
  readonly message = noticeSignal(this.i18n);
  /** A create or delete had an unknown outcome; the list must be re-read. */
  readonly needsRefresh = signal(false);

  private seenGeneration = -1;
  /** Account plus session epoch; any clear/login/logout changes it. */
  private identity(): string | null {
    const account = this.session.account();
    return account
      ? `${account.accountId}:${account.authenticationGeneration}:${this.session.sessionGeneration()}`
      : null;
  }
  /** Drops state that belonged to a previous session or account. */
  syncSession(): void {
    const generation = this.session.sessionGeneration();
    if (generation === this.seenGeneration) return;
    this.seenGeneration = generation;
    this.pending.set(false);
    this.needsRefresh.set(false);
    this.message.set('');
  }
  private begin(): string | null {
    this.syncSession();
    if (this.pending() || this.needsRefresh()) return null;
    if (!this.session.streamsEditable()) return null;
    this.pending.set(true);
    this.message.set('');
    return this.identity();
  }
  /** One operation at a time, so a finished one always releases the flag. */
  private end(): void {
    this.pending.set(false);
  }
  private failure(error: unknown, action: string): void {
    if (error instanceof ApiFailure && error.status === 401) {
      this.message.set(this.i18n.t('streams.admin.sessionExpired'));
    } else if (
      error instanceof ApiFailure &&
      [400, 403].includes(error.status)
    ) {
      this.message.set(
        this.i18n.t('streams.admin.actionNotAllowed', { action }),
      );
    }
  }
  private isDefinite(error: unknown): boolean {
    return (
      error instanceof ApiFailure &&
      [400, 401, 403, 409, 413].includes(error.status)
    );
  }

  async create(rawName: string): Promise<boolean> {
    const name = rawName.trim();
    if (!isValidStreamName(name)) {
      this.message.set(this.i18n.t('streams.admin.nameInvalid'));
      return false;
    }
    const identity = this.begin();
    if (!identity) return false;
    this.message.set(this.i18n.t('streams.admin.creating'));
    try {
      const response = await this.api.createStream(name);
      if (this.identity() !== identity) return false;
      if (!isStreamCreateResponse(response)) throw new Error('Unidentified');
      this.session.updateStreams((list) => [...list, response.stream]);
      await this.session.select(response.stream.streamId);
      this.message.set(this.i18n.t('streams.admin.created'));
      return true;
    } catch (error) {
      if (this.identity() !== identity) return false;
      if (this.isDefinite(error)) {
        this.message.set(this.i18n.t('streams.admin.notCreated'));
        this.failure(error, this.i18n.t('streams.admin.actionCreate'));
      } else {
        this.needsRefresh.set(true);
        this.message.set(this.i18n.t('streams.admin.createUnclear'));
      }
      return false;
    } finally {
      this.end();
    }
  }

  async rename(streamId: string, rawName: string): Promise<boolean> {
    const name = rawName.trim();
    if (!isValidStreamName(name)) {
      this.message.set(this.i18n.t('streams.admin.nameInvalid'));
      return false;
    }
    const identity = this.begin();
    if (!identity) return false;
    this.message.set(this.i18n.t('streams.admin.renaming'));
    try {
      const response = await this.api.renameStream(streamId, name);
      if (this.identity() !== identity) return false;
      if (!isStreamRenameResponse(response)) throw new Error('Unidentified');
      this.session.updateStreams((list) =>
        list.map((s) => (s.streamId === streamId ? response.stream : s)),
      );
      this.message.set(this.i18n.t('streams.admin.renamed'));
      return true;
    } catch (error) {
      if (this.identity() !== identity) return false;
      this.failure(error, this.i18n.t('streams.admin.actionRename'));
      if (!this.isDefinite(error))
        this.message.set(this.i18n.t('streams.admin.renameUnclear'));
      else if (this.message() === this.i18n.t('streams.admin.renaming'))
        this.message.set(this.i18n.t('streams.admin.notRenamed'));
      return false;
    } finally {
      this.end();
    }
  }

  /**
   * Deletes the selected stream. `confirmedPrecondition` is the state the user
   * confirmed; if the stream was reloaded since, ask for a new confirmation.
   */
  async deleteSelected(confirmedPrecondition: string): Promise<boolean> {
    const streamId = this.session.selected();
    if (this.session.imageOperations.hasForStream(streamId)) {
      this.message.set(this.i18n.t('streams.admin.imageOpsOpen'));
      return false;
    }
    const account = this.session.account();
    const precondition = this.session.selectedPrecondition();
    if (!account || !streamId || streamId === account.defaultStreamId)
      return false;
    if (!precondition) {
      this.message.set(this.i18n.t('streams.admin.notLoadedYet'));
      return false;
    }
    if (precondition !== confirmedPrecondition) {
      this.message.set(this.i18n.t('streams.admin.reloadedSinceConfirm'));
      return false;
    }
    const identity = this.begin();
    if (!identity) return false;
    this.message.set(this.i18n.t('streams.admin.deleting'));
    try {
      const response = await this.api.deleteStream(streamId, precondition);
      if (this.identity() !== identity) return false;
      if (!isStreamDeleteResponse(response) || response.streamId !== streamId)
        throw new Error('Unidentified');
      this.session.updateStreams((list) =>
        list.filter((s) => s.streamId !== streamId),
      );
      await this.session.select(account.defaultStreamId);
      this.message.set(this.i18n.t('streams.admin.deleted'));
      return true;
    } catch (error) {
      if (this.identity() !== identity) return false;
      if (error instanceof ApiFailure && error.status === 409) {
        this.message.set(this.i18n.t('streams.admin.changedReloaded'));
        await this.session.reloadEntries();
      } else if (error instanceof ApiFailure && error.status === 403) {
        this.message.set(this.i18n.t('streams.admin.deleteNotAllowedReload'));
        await this.reload(identity);
      } else if (this.isDefinite(error)) {
        this.message.set(this.i18n.t('streams.admin.notDeleted'));
        this.failure(error, this.i18n.t('streams.admin.actionDelete'));
      } else {
        this.needsRefresh.set(true);
        this.message.set(this.i18n.t('streams.admin.deleteUnclear'));
      }
      return false;
    } finally {
      this.end();
    }
  }

  /** Re-reads the list after an unclear outcome or a stale list. */
  async refresh(): Promise<void> {
    this.syncSession();
    const identity = this.identity();
    if (!identity || this.pending()) return;
    this.pending.set(true);
    try {
      await this.reload(identity);
    } finally {
      this.end();
    }
  }

  private async reload(identity: string): Promise<void> {
    try {
      const result = await this.api.streams();
      if (this.identity() !== identity) return;
      this.session.setConfirmedStreams(result.streams);
      this.needsRefresh.set(false);
      const account = this.session.account();
      const selected = this.session.selected();
      if (account && !result.streams.some((s) => s.streamId === selected))
        await this.session.select(account.defaultStreamId);
      this.message.set(this.i18n.t('streams.admin.listRefreshed'));
    } catch {
      if (this.identity() === identity)
        this.message.set(this.i18n.t('streams.admin.listLoadFailed'));
    }
  }
}
