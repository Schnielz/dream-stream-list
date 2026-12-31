import { Injectable } from '@angular/core';
import { isImageUploadResponse } from '@dream-stream/contracts';
import type {
  AgentTokenCreateRequest,
  AttributedStreamEntriesResponse,
  AuthResponse,
  FolderState,
  ArchivedStreamsResponse,
  PinnedStreamsResponse,
  HiddenOpenCountsResponse,
  StreamPreviewsResponse,
  DeletedEntriesResponse,
  RestoreEntryRequest,
  RestoreEntryResponse,
  SearchArchiveMode,
  LinkPreviewResponse,
  ScopedStreamEntriesResponse,
  StreamEntriesResponse,
  StreamIcon,
  StreamIconColor,
  StreamIconsResponse,
  StreamsListResponse,
  OnlineResult,
  PersonalReminderBody,
  PushSubscriptionRequest,
  RegisterRequest,
  PreferencesResponse,
  Language,
} from '@dream-stream/contracts';
import { isScopedRequest, type MutationRequest } from './scoped-writes';

export type Stream = StreamsListResponse['streams'][number];
export type EntryPage = StreamEntriesResponse;
/** fetch() itself failed: no HTTP answer reached the app (offline, DNS, TLS). */
export class NetworkFailure extends Error {
  constructor(cause: unknown) {
    super('Network unreachable', { cause });
  }
}
export class ApiFailure extends Error {
  /** The error code from the JSON body, read on demand (ADR-30 codes). */
  private codePromise: Promise<string | null> | null = null;
  constructor(
    readonly status: number,
    private readonly response?: Response,
  ) {
    super(`HTTP ${status}`);
  }
  code(): Promise<string | null> {
    this.codePromise ??= (async () => {
      try {
        const body: unknown = await this.response?.json();
        const error =
          body && typeof body === 'object' && 'error' in body
            ? body.error
            : null;
        return error &&
          typeof error === 'object' &&
          'code' in error &&
          typeof error.code === 'string'
          ? error.code
          : null;
      } catch {
        return null;
      }
    })();
    return this.codePromise;
  }
}

@Injectable({ providedIn: 'root' })
export class ReadApi {
  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    // The service worker must never answer or store API traffic (ADR-24):
    // ngsw lets requests with this header go straight to the network.
    const headers = new Headers(init?.headers);
    headers.set('ngsw-bypass', 'true');
    let response: Response;
    try {
      response = await fetch(path, {
        credentials: 'same-origin',
        cache: 'no-store',
        ...init,
        headers,
      });
    } catch (error) {
      // Timeouts and aborts keep their DOMException; real transport errors
      // become NetworkFailure so programming errors are never read as offline.
      if (error instanceof DOMException) throw error;
      throw new NetworkFailure(error);
    }
    if (!response.ok) throw new ApiFailure(response.status, response);
    // ADR-30: decline, revoke, remove and leave answer 204 without a body.
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }
  register(credentials: RegisterRequest): Promise<unknown> {
    return this.post('/v1/auth/register', credentials);
  }
  login(credentials: RegisterRequest): Promise<AuthResponse> {
    return this.post('/v1/auth/login', credentials);
  }
  session(): Promise<AuthResponse> {
    return this.request('/v1/auth/session', {
      signal: AbortSignal.timeout(10000),
    });
  }
  logout(): Promise<{ loggedOut: true }> {
    let csrf = document.cookie
      .split('; ')
      .find((part) => part.startsWith('dream_stream_csrf='))
      ?.slice('dream_stream_csrf='.length);
    // Logout uses a double-submit token, not a session-bound secret. Recreate
    // it when a failed login delivered no CSRF cookie; the server still checks
    // both the Origin and the matching cookie/header before revoking a session.
    if (!csrf) {
      csrf = crypto.randomUUID();
      document.cookie = `dream_stream_csrf=${csrf}; Path=/; Secure; SameSite=Strict`;
    }
    return this.request('/v1/auth/logout', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-dream-stream-csrf': csrf ? decodeURIComponent(csrf) : '',
      },
      body: '{}',
    });
  }
  /**
   * ADR-30 §4 Phase 2: the opt-in routes are used until an older server
   * answers 404; from then on the classic routes, for the page's lifetime.
   */
  private scopedRoutes = true;
  /** Classic or scoped request, each over its own route. */
  async mutate(
    streamId: string,
    input: MutationRequest,
  ): Promise<OnlineResult> {
    const stream = encodeURIComponent(streamId);
    if (!isScopedRequest(input))
      return this.mutationPost(`/v1/streams/${stream}/mutations`, input);
    try {
      return await this.mutationPost<OnlineResult>(
        `/v1/streams/${stream}/scoped-mutations`,
        input,
      );
    } catch (error) {
      // No such route: nothing was written; the caller reads again.
      if (error instanceof ApiFailure && error.status === 404)
        this.scopedRoutes = false;
      throw error;
    }
  }
  imageIndex(streamId: string): Promise<unknown> {
    return this.request(`/v1/streams/${encodeURIComponent(streamId)}/images`, {
      signal: AbortSignal.timeout(15000),
    });
  }
  mutateImages(
    streamId: string,
    input: import('@dream-stream/contracts').ImageMutationRequest,
  ): Promise<OnlineResult> {
    return this.mutationPost(
      `/v1/streams/${encodeURIComponent(streamId)}/image-mutations`,
      input,
    );
  }
  async imageBlob(
    streamId: string,
    imageId: string,
    variant: 'thumb' | 'full',
  ): Promise<Blob> {
    const response = await fetch(
      `/v1/streams/${encodeURIComponent(streamId)}/images/${encodeURIComponent(imageId)}?variant=${variant}`,
      {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'ngsw-bypass': 'true' },
        signal: AbortSignal.timeout(20000),
      },
    );
    if (!response.ok) throw new ApiFailure(response.status, response);
    return response.blob();
  }
  async uploadImage(
    streamId: string,
    imageId: string,
    blob: Blob,
  ): Promise<void> {
    const csrf = document.cookie
      .split('; ')
      .find((part) => part.startsWith('dream_stream_csrf='))
      ?.slice('dream_stream_csrf='.length);
    const response = await this.request<unknown>(
      `/v1/streams/${encodeURIComponent(streamId)}/images/${encodeURIComponent(imageId)}`,
      {
        method: 'PUT',
        body: blob,
        headers: {
          'Content-Type': blob.type,
          'x-dream-stream-csrf': csrf ? decodeURIComponent(csrf) : '',
        },
        signal: AbortSignal.timeout(65000),
      },
    );
    if (!isImageUploadResponse(response) || response.imageId !== imageId)
      throw new Error('Unidentified upload');
  }
  resolveMutation(
    streamId: string,
    operationId: string,
  ): Promise<OnlineResult> {
    return this.mutationPost(
      `/v1/streams/${encodeURIComponent(streamId)}/mutations/resolve`,
      { operationId },
    );
  }
  createStream(name: string): Promise<unknown> {
    return this.csrfRequest('POST', '/v1/streams', { name });
  }
  renameStream(streamId: string, name: string): Promise<unknown> {
    return this.csrfRequest(
      'PATCH',
      `/v1/streams/${encodeURIComponent(streamId)}`,
      { name },
    );
  }
  deleteStream(streamId: string, precondition: string): Promise<unknown> {
    return this.csrfRequest(
      'DELETE',
      `/v1/streams/${encodeURIComponent(streamId)}`,
      { precondition },
    );
  }
  /** ADR-36 (#283 part 2): personal stream folders. 409 is a normal reply,
   * never thrown; the caller inspects the returned `FolderState`. */
  folders(): Promise<FolderState> {
    return this.request('/v1/folders', { signal: AbortSignal.timeout(10000) });
  }
  async putFolder(
    folderId: string,
    name: string,
    revision: string,
  ): Promise<{ status: number; state: FolderState }> {
    return this.folderWriteRequest(
      'PUT',
      `/v1/folders/${encodeURIComponent(folderId)}`,
      { name, revision },
    );
  }
  async deleteFolder(
    folderId: string,
    revision: string,
  ): Promise<{ status: number; state: FolderState }> {
    return this.folderWriteRequest(
      'DELETE',
      `/v1/folders/${encodeURIComponent(folderId)}`,
      { revision },
    );
  }
  async putFolderAssignment(
    streamId: string,
    folderId: string | null,
    revision: string,
  ): Promise<{ status: number; state: FolderState }> {
    return this.folderWriteRequest(
      'PUT',
      `/v1/folder-assignments/${encodeURIComponent(streamId)}`,
      { folderId, revision },
    );
  }
  /** ADR-40 (#284): personal stream archive (validated by the caller). */
  archivedStreams(): Promise<ArchivedStreamsResponse> {
    return this.request('/v1/archived-streams', {
      signal: AbortSignal.timeout(10000),
    });
  }
  putArchivedStream(
    streamId: string,
    archived: boolean,
  ): Promise<ArchivedStreamsResponse> {
    return this.csrfRequest(
      'PUT',
      `/v1/archived-streams/${encodeURIComponent(streamId)}`,
      { archived },
    );
  }
  /** ADR-44 (#391): personal stream pins (validated by the caller). */
  pinnedStreams(): Promise<PinnedStreamsResponse> {
    return this.request('/v1/pinned-streams', {
      signal: AbortSignal.timeout(10000),
    });
  }
  /** ADR-46 (#432): hidden open counts (validated by the caller). */
  hiddenOpenCounts(): Promise<HiddenOpenCountsResponse> {
    return this.request('/v1/hidden-open-counts', {
      signal: AbortSignal.timeout(10000),
    });
  }
  putHiddenOpenCount(
    streamId: string,
    hidden: boolean,
  ): Promise<HiddenOpenCountsResponse> {
    return this.csrfRequest(
      'PUT',
      `/v1/hidden-open-counts/${encodeURIComponent(streamId)}`,
      { hidden },
    );
  }
  /** ADR-45 (#420): stream previews (validated by the caller). */
  streamPreviews(): Promise<StreamPreviewsResponse> {
    return this.request('/v1/stream-previews', {
      signal: AbortSignal.timeout(10000),
    });
  }
  putPinnedStream(
    streamId: string,
    pinned: boolean,
  ): Promise<PinnedStreamsResponse> {
    return this.csrfRequest(
      'PUT',
      `/v1/pinned-streams/${encodeURIComponent(streamId)}`,
      { pinned },
    );
  }
  /** ADR-42 (#189): deleted entries of a stream (validated by the caller). */
  deletedEntries(streamId: string): Promise<DeletedEntriesResponse> {
    return this.request(
      `/v1/streams/${encodeURIComponent(streamId)}/deleted-entries`,
      { signal: AbortSignal.timeout(10000) },
    );
  }
  restoreDeletedEntry(
    streamId: string,
    body: RestoreEntryRequest,
  ): Promise<RestoreEntryResponse> {
    return this.csrfRequest(
      'POST',
      `/v1/streams/${encodeURIComponent(streamId)}/deleted-entries/restore`,
      body,
    );
  }
  /**
   * 200 and 409 both carry a full `FolderState` body (ADR-36 §2); only a
   * genuine error (401/403/404/network) throws. `request()`'s `!ok` check
   * would otherwise turn the documented 409 into a thrown `ApiFailure`.
   */
  private async folderWriteRequest(
    method: 'PUT' | 'DELETE',
    path: string,
    body: unknown,
  ): Promise<{ status: number; state: FolderState }> {
    const csrf = document.cookie
      .split('; ')
      .find((part) => part.startsWith('dream_stream_csrf='))
      ?.slice('dream_stream_csrf='.length);
    const headers = new Headers({
      'Content-Type': 'application/json',
      'x-dream-stream-csrf': csrf ? decodeURIComponent(csrf) : '',
      'ngsw-bypass': 'true',
    });
    let response: Response;
    try {
      response = await fetch(path, {
        method,
        credentials: 'same-origin',
        cache: 'no-store',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10000),
      });
    } catch (error) {
      if (error instanceof DOMException) throw error;
      throw new NetworkFailure(error);
    }
    if (!response.ok && response.status !== 409)
      throw new ApiFailure(response.status, response);
    return {
      status: response.status,
      state: (await response.json()) as FolderState,
    };
  }
  /**
   * ADR-38 (#282 PR 1): shared stream icons. Online-only, no revision; a
   * non-2xx (400/401/403/404) throws `ApiFailure` like any other route.
   */
  streamIcons(): Promise<StreamIconsResponse> {
    return this.request('/v1/stream-icons', {
      signal: AbortSignal.timeout(10000),
    });
  }
  putStreamIcon(
    streamId: string,
    emoji: string | null,
    color: StreamIconColor,
    imageId: string | null = null,
  ): Promise<StreamIcon> {
    return this.csrfRequest(
      'PUT',
      `/v1/stream-icons/${encodeURIComponent(streamId)}`,
      { emoji, color, imageId },
    );
  }
  deleteStreamIcon(streamId: string): Promise<void> {
    return this.csrfRequest(
      'DELETE',
      `/v1/stream-icons/${encodeURIComponent(streamId)}`,
      {},
    );
  }
  /** #352 (ADR-39 §3): the account's own language preference. */
  preferences(): Promise<PreferencesResponse> {
    return this.request('/v1/preferences', {
      signal: AbortSignal.timeout(10000),
    });
  }
  putPreference(language: Language): Promise<PreferencesResponse> {
    return this.csrfRequest('PUT', '/v1/preferences', { language });
  }
  private mutationPost<T>(path: string, body: unknown): Promise<T> {
    return this.csrfRequest('POST', path, body);
  }
  private csrfRequest<T>(
    method: 'POST' | 'PATCH' | 'DELETE' | 'PUT',
    path: string,
    body: unknown,
  ): Promise<T> {
    const csrf = document.cookie
      .split('; ')
      .find((part) => part.startsWith('dream_stream_csrf='))
      ?.slice('dream_stream_csrf='.length);
    return this.request(path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'x-dream-stream-csrf': csrf ? decodeURIComponent(csrf) : '',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
  }
  /** ADR-28: agent tokens of the account (cookie session, validated by the caller). */
  agentTokens(): Promise<unknown> {
    return this.request('/v1/account/agent-tokens', {
      signal: AbortSignal.timeout(10000),
    });
  }
  /** The answer carries the plaintext token exactly once; never stored. */
  createAgentToken(body: AgentTokenCreateRequest): Promise<unknown> {
    return this.csrfRequest('POST', '/v1/account/agent-tokens', body);
  }
  revokeAgentToken(tokenId: string): Promise<unknown> {
    return this.csrfRequest(
      'DELETE',
      `/v1/account/agent-tokens/${encodeURIComponent(tokenId)}`,
      {},
    );
  }
  revokeAllAgentTokens(): Promise<unknown> {
    return this.csrfRequest('POST', '/v1/account/agent-tokens/revoke-all', {});
  }
  /** ADR-25: preview data for one link, fetched by the Pi. */
  linkPreview(url: string): Promise<LinkPreviewResponse> {
    return this.csrfRequest('POST', '/v1/link-preview', { url });
  }
  streams(): Promise<{ streams: Stream[] }> {
    return this.request('/v1/streams', { signal: AbortSignal.timeout(10000) });
  }
  /**
   * #232: ask for creators until the server rejects the opt-in with 400
   * while the plain scoped read succeeds; from then on the plain scoped
   * read, for the page's lifetime. A 400 the plain read shares (or any
   * other failure) keeps the opt-in. A server that ignores the parameter
   * answers the plain page (nothing marked).
   */
  private creatorsOptIn = true;
  /** Validated by the caller (`readFreshPage`): classic, scoped or attributed. */
  async entries(
    id: string,
  ): Promise<
    EntryPage | ScopedStreamEntriesResponse | AttributedStreamEntriesResponse
  > {
    const stream = encodeURIComponent(id);
    if (this.scopedRoutes && this.creatorsOptIn)
      try {
        return await this.request<AttributedStreamEntriesResponse>(
          `/v1/streams/${stream}/scoped-entries?include=creators`,
          { signal: AbortSignal.timeout(10000) },
        );
      } catch (error) {
        if (!(error instanceof ApiFailure)) throw error;
        if (error.status === 404) this.scopedRoutes = false;
        else if (error.status === 400) {
          // Only a plain read that succeeds shows the opt-in itself was
          // rejected; its failure goes to the caller, the opt-in stays.
          const page = await this.request<ScopedStreamEntriesResponse>(
            `/v1/streams/${stream}/scoped-entries`,
            { signal: AbortSignal.timeout(10000) },
          );
          this.creatorsOptIn = false;
          return page;
        } else throw error;
      }
    if (this.scopedRoutes)
      try {
        return await this.request<ScopedStreamEntriesResponse>(
          `/v1/streams/${stream}/scoped-entries`,
          { signal: AbortSignal.timeout(10000) },
        );
      } catch (error) {
        if (!(error instanceof ApiFailure && error.status === 404)) throw error;
        this.scopedRoutes = false;
      }
    return this.request(`/v1/streams/${stream}/entries`, {
      signal: AbortSignal.timeout(10000),
    });
  }
  /** ADR-30: sharing overview of the account (validated by the caller). */
  sharing(): Promise<unknown> {
    return this.request('/v1/sharing', { signal: AbortSignal.timeout(10000) });
  }
  /** The answer carries the plaintext link token exactly once; never stored. */
  createInvitation(streamId: string): Promise<unknown> {
    return this.csrfRequest(
      'POST',
      `/v1/streams/${encodeURIComponent(streamId)}/invitations`,
      {},
    );
  }
  revokeInvitation(streamId: string, invitationId: string): Promise<void> {
    return this.csrfRequest(
      'DELETE',
      `/v1/streams/${encodeURIComponent(streamId)}/invitations/${encodeURIComponent(invitationId)}`,
      {},
    );
  }
  /** The link token only ever travels in the POST body, never in a URL. */
  invitation(
    action: 'preview' | 'accept' | 'decline',
    token: string,
  ): Promise<unknown> {
    return this.csrfRequest('POST', `/v1/invitations/${action}`, { token });
  }
  removeMember(
    streamId: string,
    username: string,
    revokeOpenInvitations: boolean,
  ): Promise<void> {
    return this.csrfRequest(
      'DELETE',
      `/v1/streams/${encodeURIComponent(streamId)}/members/${encodeURIComponent(username)}${revokeOpenInvitations ? '?revokeOpenInvitations=1' : ''}`,
      {},
    );
  }
  leaveStream(streamId: string): Promise<void> {
    return this.csrfRequest(
      'POST',
      `/v1/streams/${encodeURIComponent(streamId)}/leave`,
      {},
    );
  }
  /**
   * #262 (ADR-33 §3): the own personal reminders of one stream (opt-in
   * route; an older server answers 404). Validated by the caller.
   */
  personalReminders(streamId: string): Promise<unknown> {
    return this.request(
      `/v1/streams/${encodeURIComponent(streamId)}/personal-reminders`,
      { signal: AbortSignal.timeout(10000) },
    );
  }
  putPersonalReminder(
    streamId: string,
    entryId: string,
    body: PersonalReminderBody,
  ): Promise<unknown> {
    return this.csrfRequest(
      'PUT',
      `/v1/streams/${encodeURIComponent(streamId)}/entries/${encodeURIComponent(entryId)}/personal-reminder`,
      body,
    );
  }
  deletePersonalReminder(streamId: string, entryId: string): Promise<void> {
    return this.csrfRequest(
      'DELETE',
      `/v1/streams/${encodeURIComponent(streamId)}/entries/${encodeURIComponent(entryId)}/personal-reminder`,
      {},
    );
  }
  /** ADR-33 §5: VAPID public key, if this server sends push at all. */
  pushConfig(): Promise<unknown> {
    return this.request('/v1/push/config', {
      signal: AbortSignal.timeout(10000),
    });
  }
  /** #358 (ADR-33 §5): endpoints of this session's own registered devices. */
  pushSubscriptions(): Promise<unknown> {
    return this.request('/v1/account/push-subscriptions', {
      signal: AbortSignal.timeout(10000),
    });
  }
  /** The endpoint (a capability URL) only ever travels in a body. */
  registerPushDevice(body: PushSubscriptionRequest): Promise<unknown> {
    return this.csrfRequest('PUT', '/v1/account/push-subscriptions', body);
  }
  removePushDevice(endpoint: string): Promise<void> {
    return this.csrfRequest('POST', '/v1/account/push-subscriptions/remove', {
      endpoint,
    });
  }
  testPushDevice(endpoint: string): Promise<unknown> {
    return this.csrfRequest('POST', '/v1/account/push-subscriptions/test', {
      endpoint,
    });
  }
  /** ADR-27: content search across all own streams (validated by the caller). */
  search(query: string, archive?: SearchArchiveMode): Promise<unknown> {
    const mode = archive ? `&archive=${archive}` : '';
    return this.request(`/v1/search?q=${encodeURIComponent(query)}${mode}`, {
      signal: AbortSignal.timeout(10000),
    });
  }
  private post<T>(path: string, body: unknown): Promise<T> {
    return this.request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
}
