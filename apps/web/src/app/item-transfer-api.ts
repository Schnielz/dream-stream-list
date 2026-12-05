import { Injectable } from '@angular/core';
import {
  isImageIndexResponse,
  isItemTransferPrepareResponse,
  isItemTransferResult,
  isItemTransferTargetsResponse,
  type ItemTransferPrepareRequest,
  type ItemTransferPrepareResponse,
  type ItemTransferResult,
  type ItemTransferTargetsResponse,
} from '@dream-stream/contracts';
import { ApiFailure, NetworkFailure } from './read-api';

/** The answer was 2xx but not the contract: its outcome is unknown. */
export class UnreadableAnswer extends Error {
  constructor() {
    super('Unreadable transfer answer');
  }
}

/**
 * #273 (ADR-34 §3): the item transfer routes. Same transport rules as
 * `ReadApi` (no service worker, no HTTP cache, CSRF double submit); every
 * answer is checked strictly against the shared contracts.
 */
@Injectable({ providedIn: 'root' })
export class ItemTransferApi {
  private async call(
    path: string,
    init: RequestInit,
    timeoutMilliseconds: number,
  ): Promise<unknown> {
    const headers = new Headers(init.headers);
    headers.set('ngsw-bypass', 'true');
    let response: Response;
    try {
      response = await fetch(path, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.timeout(timeoutMilliseconds),
        ...init,
        headers,
      });
    } catch (error) {
      if (error instanceof DOMException) throw error;
      throw new NetworkFailure(error);
    }
    if (!response.ok) throw new ApiFailure(response.status, response);
    try {
      return (await response.json()) as unknown;
    } catch {
      throw new UnreadableAnswer();
    }
  }

  private post(
    path: string,
    body: unknown,
    timeoutMilliseconds = 20_000,
  ): Promise<unknown> {
    const csrf = document.cookie
      .split('; ')
      .find((part) => part.startsWith('dream_stream_csrf='))
      ?.slice('dream_stream_csrf='.length);
    return this.call(
      path,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-dream-stream-csrf': csrf ? decodeURIComponent(csrf) : '',
        },
        body: JSON.stringify(body),
      },
      timeoutMilliseconds,
    );
  }

  private base(sourceStreamId: string): string {
    return `/v1/streams/${encodeURIComponent(sourceStreamId)}/item-transfers`;
  }

  async targets(sourceStreamId: string): Promise<ItemTransferTargetsResponse> {
    const body = await this.call(
      `${this.base(sourceStreamId)}/targets`,
      {},
      10_000,
    );
    if (!isItemTransferTargetsResponse(body)) throw new UnreadableAnswer();
    return body;
  }

  /** IDs of entries with attached images (for the quota hint only). */
  async imageEntries(streamId: string): Promise<ReadonlySet<string>> {
    const body = await this.call(
      `/v1/streams/${encodeURIComponent(streamId)}/images`,
      {},
      10_000,
    );
    if (!isImageIndexResponse(body)) throw new UnreadableAnswer();
    return new Set(body.images.map((image) => image.entryId));
  }

  /** Copies images on the server, so it may take a while (2 min bound). */
  async prepare(
    sourceStreamId: string,
    request: ItemTransferPrepareRequest,
  ): Promise<ItemTransferPrepareResponse> {
    const body = await this.post(
      `${this.base(sourceStreamId)}/prepare`,
      request,
      120_000,
    );
    if (
      !isItemTransferPrepareResponse(body) ||
      body.operationId !== request.operationId
    )
      throw new UnreadableAnswer();
    return body;
  }

  commit(
    sourceStreamId: string,
    operationId: string,
    prepareToken: string,
  ): Promise<ItemTransferResult> {
    return this.result(sourceStreamId, 'commit', operationId, {
      operationId,
      prepareToken,
    });
  }

  resolve(
    sourceStreamId: string,
    operationId: string,
  ): Promise<ItemTransferResult> {
    return this.result(sourceStreamId, 'resolve', operationId, {
      operationId,
    });
  }

  abort(
    sourceStreamId: string,
    operationId: string,
  ): Promise<ItemTransferResult> {
    return this.result(sourceStreamId, 'abort', operationId, { operationId });
  }

  private async result(
    sourceStreamId: string,
    action: 'commit' | 'resolve' | 'abort',
    operationId: string,
    payload: unknown,
  ): Promise<ItemTransferResult> {
    const body = await this.post(
      `${this.base(sourceStreamId)}/${action}`,
      payload,
    );
    if (!isItemTransferResult(body) || body.operationId !== operationId)
      throw new UnreadableAnswer();
    return body;
  }
}
