import { Injectable, computed, inject, signal } from '@angular/core';
import type { FolderState } from '@dream-stream/contracts';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { OfflineCache } from './offline-cache';

const EMPTY_STATE: FolderState = { revision: '0', folders: [], assignments: [] };

/**
 * ADR-36 (#283 part 2): personal, online-only stream folders. Loaded with
 * the stream list and on background refresh (§4 "Online first"); mutations
 * never queue offline. A `409` is not an error: the server's returned
 * state is adopted unconditionally, and `lastMutationUnfulfilled` is set
 * only when the caller's own wish was not the one that ended up stored, so
 * the UI can show a short message without a generic error path. Results
 * for an account/session that is no longer current are dropped (ADR-17).
 */
@Injectable({ providedIn: 'root' })
export class FolderStateService {
  private readonly api = inject(ReadApi);
  private readonly cache = inject(OfflineCache);

  readonly state = signal<FolderState>(EMPTY_STATE);
  readonly loadedFromCache = signal(false);
  /** Set right after a mutation whose target state was not reached. */
  readonly lastMutationUnfulfilled = signal(false);
  readonly folders = computed(() => this.state().folders);
  readonly assignments = computed(() => this.state().assignments);

  private currentAccountId: string | null = null;

  /** Call once an account is known; safe to call again on a switch. */
  setAccount(accountId: string | null): void {
    if (this.currentAccountId === accountId) return;
    this.currentAccountId = accountId;
    this.state.set(EMPTY_STATE);
    this.loadedFromCache.set(false);
    this.lastMutationUnfulfilled.set(false);
  }

  private isCurrent(accountId: string): boolean {
    return this.currentAccountId === accountId;
  }

  /** Loads the cached state first (if any), then the live state. */
  async loadFromCache(accountId: string): Promise<void> {
    const cached = await this.cache.readFolderState(accountId);
    if (!this.isCurrent(accountId) || !cached) return;
    this.state.set(cached.state);
    this.loadedFromCache.set(true);
  }

  /**
   * Called with the stream list on initial load and on background
   * refresh (ADR-36 §4). Network/auth failures are swallowed here: the
   * stream list's own error handling already covers the session, and the
   * folder view simply keeps showing the last cached state.
   */
  async refresh(accountId: string): Promise<void> {
    let state: FolderState;
    try {
      state = await this.api.folders();
    } catch (error) {
      if (error instanceof NetworkFailure || error instanceof ApiFailure)
        return;
      throw error;
    }
    if (!this.isCurrent(accountId)) return;
    this.state.set(state);
    void this.cache.saveFolderState(accountId, state);
  }

  private adopt(accountId: string, state: FolderState, reached: boolean): void {
    if (!this.isCurrent(accountId)) return;
    this.state.set(state);
    this.lastMutationUnfulfilled.set(!reached);
    void this.cache.saveFolderState(accountId, state);
  }

  /** Creates a folder (new `folderId`) or renames an existing one. */
  async putFolder(
    accountId: string,
    folderId: string,
    name: string,
  ): Promise<void> {
    const revision = this.state().revision;
    const { status, state } = await this.api.putFolder(
      folderId,
      name,
      revision,
    );
    const reached =
      status === 200 &&
      state.folders.some((f) => f.folderId === folderId && f.name === name);
    this.adopt(accountId, state, reached);
  }

  async deleteFolder(accountId: string, folderId: string): Promise<void> {
    const revision = this.state().revision;
    const { status, state } = await this.api.deleteFolder(
      folderId,
      revision,
    );
    const reached =
      status === 200 && !state.folders.some((f) => f.folderId === folderId);
    this.adopt(accountId, state, reached);
  }

  /** `folderId: null` removes the stream's assignment. */
  async assign(
    accountId: string,
    streamId: string,
    folderId: string | null,
  ): Promise<void> {
    const revision = this.state().revision;
    const { status, state } = await this.api.putFolderAssignment(
      streamId,
      folderId,
      revision,
    );
    const nowAssigned =
      state.assignments.find((a) => a.streamId === streamId)?.folderId ??
      null;
    const reached = status === 200 && nowAssigned === folderId;
    this.adopt(accountId, state, reached);
  }
}
