import type { Static, TSchema } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import {
  agentStreamStateResponseSchema,
  agentWhoamiResponseSchema,
  apiErrorSchema,
  imageApiErrorSchema,
  imageIndexResponseSchema,
  noContentResponseSchema,
  onlineResultSchema,
  personalReminderResponseSchema,
  personalRemindersResponseSchema,
  reminderApiErrorSchema,
  searchResponseSchema,
  streamEntriesResponseSchema,
  streamsListResponseSchema,
  type AgentStreamStateResponse,
  type AgentWhoamiResponse,
  type ImageIndexResponse,
  type ImageVariant,
  isImageId,
  type OnlineMutationRequest,
  type OnlineResult,
  type PersonalReminder,
  type PersonalReminderBody,
  type PersonalRemindersResponse,
  type SearchResponse,
  type StreamEntriesResponse,
  type StreamsListResponse,
} from '@dream-stream/contracts';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/**
 * The three ways an agent request can end. `rejected` is a definite answer
 * of the API (4xx, nothing was executed); `unclear` covers everything whose
 * outcome cannot be derived from the response: network error, timeout, 5xx,
 * 408, no JSON or a body that does not match the contract (ADR-18, ADR-28 §8).
 * For mutation requests that includes a 4xx without a valid API error body
 * (e.g. an HTML 413 from a proxy), except 401 and 429; reads report such a
 * 4xx as `rejected`, since nothing can have been executed.
 */
export type ApiOutcome<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | {
      readonly kind: 'rejected';
      readonly status: number;
      readonly code: string | null;
      readonly message: string | null;
      readonly retryAfterSeconds: number | null;
    }
  | {
      readonly kind: 'unclear';
      readonly reason: 'network' | 'timeout' | 'server' | 'invalid-response';
      readonly status: number | null;
      /** Error code of the transport cause (e.g. a TLS code), never a message. */
      readonly detail: string | null;
    };

export interface AgentApiOptions {
  readonly origin: string;
  readonly token: string;
  readonly fetch?: FetchLike;
  readonly timeoutMilliseconds?: number;
}

export const DEFAULT_TIMEOUT_MILLISECONDS = 15_000;
const streamIdPattern = /^[A-Za-z0-9_-]{1,128}$/u;

/** Client for `/v1/agent/*` only (ADR-28 §8); validates every 2xx body. */
export class AgentApi {
  readonly #origin: string;
  readonly #token: string;
  readonly #fetch: FetchLike;
  readonly #timeout: number;

  constructor(options: AgentApiOptions) {
    this.#origin = options.origin;
    this.#token = options.token;
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.#timeout = options.timeoutMilliseconds ?? DEFAULT_TIMEOUT_MILLISECONDS;
  }

  whoami(): Promise<ApiOutcome<AgentWhoamiResponse>> {
    return this.#get('/v1/agent/whoami', agentWhoamiResponseSchema);
  }

  streams(): Promise<ApiOutcome<StreamsListResponse>> {
    return this.#get('/v1/agent/streams', streamsListResponseSchema);
  }

  entries(streamId: string): Promise<ApiOutcome<StreamEntriesResponse>> {
    return this.#get(
      `/v1/agent/streams/${streamPath(streamId)}/entries`,
      streamEntriesResponseSchema,
    );
  }

  state(streamId: string): Promise<ApiOutcome<AgentStreamStateResponse>> {
    return this.#get(
      `/v1/agent/streams/${streamPath(streamId)}/state`,
      agentStreamStateResponseSchema,
    );
  }

  search(query: string): Promise<ApiOutcome<SearchResponse>> {
    return this.#get(
      `/v1/agent/search?q=${encodeURIComponent(query)}`,
      searchResponseSchema,
    );
  }

  async mutate(
    streamId: string,
    request: OnlineMutationRequest,
  ): Promise<ApiOutcome<OnlineResult>> {
    return matchingOperation(
      await this.#mutation(
        `/v1/agent/streams/${streamPath(streamId)}/mutations`,
        request,
        onlineResultSchema,
      ),
      request.operationId,
    );
  }

  async resolve(
    streamId: string,
    operationId: string,
  ): Promise<ApiOutcome<OnlineResult>> {
    return matchingOperation(
      await this.#mutation(
        `/v1/agent/streams/${streamPath(streamId)}/mutations/resolve`,
        { operationId },
        onlineResultSchema,
      ),
      operationId,
    );
  }

  /**
   * #262 (ADR-33 §3): the token owner's personal reminders (opt-in route;
   * a server before #262 answers 404 without an error code).
   */
  personalReminders(
    streamId: string,
  ): Promise<ApiOutcome<PersonalRemindersResponse>> {
    return this.#get(
      `/v1/agent/streams/${streamPath(streamId)}/personal-reminders`,
      personalRemindersResponseSchema,
    );
  }

  putPersonalReminder(
    streamId: string,
    entryId: string,
    body: PersonalReminderBody,
  ): Promise<ApiOutcome<PersonalReminder>> {
    return this.#send(
      `/v1/agent/streams/${streamPath(streamId)}/entries/${streamPath(entryId)}/personal-reminder`,
      {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      personalReminderResponseSchema,
      true,
    );
  }

  deletePersonalReminder(
    streamId: string,
    entryId: string,
  ): Promise<ApiOutcome<null>> {
    return this.#send(
      `/v1/agent/streams/${streamPath(streamId)}/entries/${streamPath(entryId)}/personal-reminder`,
      { method: 'DELETE' },
      noContentResponseSchema,
      true,
    );
  }

  /** #382: attached images of live entries (scopes `read` and `images`). */
  images(streamId: string): Promise<ApiOutcome<ImageIndexResponse>> {
    return this.#get(
      `/v1/agent/streams/${streamPath(streamId)}/images`,
      imageIndexResponseSchema,
    );
  }

  /**
   * The WebP bytes of one image, never more than `maxBytes`: a larger body
   * is dropped unfinished and reported as `too-large`.
   */
  async image(
    streamId: string,
    imageId: string,
    variant: ImageVariant,
    maxBytes: number,
  ): Promise<ApiOutcome<Uint8Array | 'too-large'>> {
    if (!isImageId(imageId)) throw new Error('Invalid image id.');
    const path = `/v1/agent/streams/${streamPath(streamId)}/images/${imageId}?variant=${variant}`;
    try {
      const response = await this.#request(path, {
        method: 'GET',
        headers: { accept: 'image/webp' },
      });
      if (response.status !== 200)
        return failure(response, await response.text(), false);
      if (response.headers.get('content-type') !== 'image/webp') {
        await response.body?.cancel();
        return invalidResponse(response.status);
      }
      const bytes = await readAtMost(response, maxBytes);
      return { kind: 'ok', value: bytes ?? 'too-large' };
    } catch (error: unknown) {
      return transportFailure(error);
    }
  }

  #request(
    path: string,
    init: { method: string; headers?: Record<string, string>; body?: string },
  ): Promise<Response> {
    return this.#fetch(`${this.#origin}${path}`, {
      ...init,
      headers: {
        accept: 'application/json',
        ...init.headers,
        authorization: `Bearer ${this.#token}`,
      },
      cache: 'no-store',
      // A redirect could carry the request elsewhere: treat as failure.
      redirect: 'error',
      signal: AbortSignal.timeout(this.#timeout),
    });
  }

  #get<T extends TSchema>(path: string, schema: T) {
    return this.#send<T>(path, { method: 'GET' }, schema, false);
  }

  /** POST of a mutation or `resolve`: an unproven 4xx counts as unclear. */
  #mutation<T extends TSchema>(path: string, body: unknown, schema: T) {
    return this.#send<T>(
      path,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      schema,
      true,
    );
  }

  async #send<T extends TSchema>(
    path: string,
    init: { method: string; headers?: Record<string, string>; body?: string },
    schema: T,
    mutation: boolean,
  ): Promise<ApiOutcome<Static<T>>> {
    let response: Response;
    let text: string;
    try {
      response = await this.#request(path, init);
      text = await response.text();
    } catch (error: unknown) {
      return transportFailure(error);
    }
    const status = response.status;
    // A 204 has no body; it only counts where the contract says null.
    if (status === 204 && text === '' && Value.Check(schema, null))
      return { kind: 'ok', value: null };
    if (status >= 200 && status < 300) {
      const body = parseJson(text);
      if (body.ok && Value.Check(schema, body.value))
        return { kind: 'ok', value: body.value };
      return invalidResponse(status);
    }
    return failure(response, text, mutation);
  }
}

type Failed = Exclude<ApiOutcome<never>, { kind: 'ok' }>;

/** Every answer that is not a usable 2xx. */
function failure(response: Response, text: string, mutation: boolean): Failed {
  const status = response.status;
  if (status >= 500 || status === 408)
    return { kind: 'unclear', reason: 'server', status, detail: null };
  if (status < 400) return invalidResponse(status);
  const body = parseJson(text);
  // The reminder and image routes add own codes; the envelope is the same.
  const error =
    body.ok &&
    (Value.Check(apiErrorSchema, body.value) ||
      Value.Check(reminderApiErrorSchema, body.value) ||
      Value.Check(imageApiErrorSchema, body.value))
      ? body.value.error
      : null;
  // Without the API's error body the 4xx may come from something in
  // between (proxy); whether the mutation ran is not proven (ADR-28 §8).
  if (error === null && mutation && status !== 401 && status !== 429)
    return invalidResponse(status);
  return {
    kind: 'rejected',
    status,
    code: error?.code ?? null,
    message: error?.message ?? null,
    retryAfterSeconds: retryAfter(response.headers.get('retry-after')),
  };
}

function invalidResponse(status: number): Failed {
  return { kind: 'unclear', reason: 'invalid-response', status, detail: null };
}

function transportFailure(error: unknown): Failed {
  return {
    kind: 'unclear',
    reason: isTimeout(error) ? 'timeout' : 'network',
    status: null,
    detail: transportCode(error),
  };
}

/** The whole body, or `null` as soon as it exceeds `maxBytes`. */
async function readAtMost(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = response.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

function streamPath(streamId: string): string {
  // Tool schemas already enforce this; never build a path from anything else.
  if (!streamIdPattern.test(streamId)) throw new Error('Invalid stream id.');
  return streamId;
}

function matchingOperation(
  outcome: ApiOutcome<OnlineResult>,
  operationId: string,
): ApiOutcome<OnlineResult> {
  if (outcome.kind === 'ok' && outcome.value.operationId !== operationId)
    return {
      kind: 'unclear',
      reason: 'invalid-response',
      status: 200,
      detail: null,
    };
  return outcome;
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

function isTimeout(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'TimeoutError' || error.name === 'AbortError')
  );
}

/** Only an upper-case code such as `SELF_SIGNED_CERT_IN_CHAIN`, never a message. */
function transportCode(error: unknown): string | null {
  const cause: unknown = error instanceof Error ? error.cause : undefined;
  const code: unknown =
    typeof cause === 'object' && cause !== null && 'code' in cause
      ? cause.code
      : undefined;
  return typeof code === 'string' && /^[A-Z0-9_]{1,64}$/u.test(code)
    ? code
    : null;
}

function retryAfter(value: string | null): number | null {
  if (value === null) return null;
  if (/^\d{1,6}$/u.test(value.trim())) return Number(value.trim());
  const date = Date.parse(value);
  if (Number.isNaN(date)) return null;
  return Math.max(0, Math.ceil((date - Date.now()) / 1_000));
}
