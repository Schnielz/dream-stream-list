import { randomBytes } from 'node:crypto';
import type {
  AgentTokenScope,
  Due,
  OnlineCommand,
  OnlineMutationRequest,
  OnlineResult,
  PersonalReminder,
  Remind,
} from '@dream-stream/contracts';
import type { FetchLike } from '../src/api-client.js';

/** Well-formed, generated at runtime, never issued by any server. */
export const runtimeToken = () =>
  `dsl_at_${randomBytes(32).toString('base64url')}`;

export const ORIGIN = 'https://dream-stream.invalid:8443';
export const STREAM = 'stream_1';

export interface FakeImage {
  readonly entryId: string;
  readonly imageId: string;
  readonly position: number;
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly contentType?: string;
}

interface FakeEntry {
  entryId: string;
  type: 'item' | 'heading';
  text: string;
  checked: boolean;
  due?: Due;
  remind?: Remind;
}

export interface RecordedCall {
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

/**
 * How the next matching request fails. `*-after` variants commit the
 * mutation first and then lose the answer (ACK loss).
 */
export type Failure =
  | 'network-before'
  | 'network-after'
  | 'timeout-after'
  | 'server-error-after'
  | 'invalid-json-after'
  | 'proxy-413-before'
  | 'invalid-request'
  | 'rate-limited'
  | 'unauthenticated';

/**
 * Small in-memory stand-in for `/v1/agent/*` with contract-shaped answers.
 * It is only a unit-test double; the real API is exercised by the
 * integration test.
 */
export class FakeAgentApi {
  readonly calls: RecordedCall[] = [];
  readonly token = runtimeToken();
  scopes: AgentTokenScope[];
  entries: FakeEntry[] = [];
  precondition = 'p0';
  readonly #results = new Map<string, OnlineResult>();
  readonly #deleted = new Map<string, FakeEntry & { index: number }>();
  #counter = 0;
  readonly #failures: {
    route: 'mutate' | 'resolve' | 'read';
    failure: Failure;
  }[] = [];
  /**
   * Behaves like a server before #125: its strict schema rejects any item
   * content with a `due` key (400), and its answers never carry one.
   */
  legacyWithoutDue = false;
  /**
   * Behaves like a server before #262: `remind` in content is a 400 and the
   * personal reminder routes do not exist (Fastify's plain 404).
   */
  legacyWithoutRemind = false;
  /** Attached images of live entries (#382), in any order. */
  images: FakeImage[] = [];
  /** The token owner's personal reminders by entry (#262). */
  readonly personal = new Map<string, Omit<PersonalReminder, 'entryId'>>();
  /** Runs right before a mutation is checked (simulates a concurrent write). */
  beforeMutation: (() => void) | null = null;
  /** Runs right after a mutation commits (simulates a later foreign write). */
  afterMutation: (() => void) | null = null;

  constructor(scopes: AgentTokenScope[]) {
    this.scopes = scopes;
  }

  seed(count: number, text: (index: number) => string = (i) => `Item ${i}`) {
    for (let index = 0; index < count; index += 1)
      this.entries.push({
        entryId: `e${index}`,
        type: 'item',
        text: text(index),
        checked: false,
      });
    this.#rotate();
  }

  failNext(route: 'mutate' | 'resolve' | 'read', failure: Failure) {
    this.#failures.push({ route, failure });
  }

  /** A concurrent writer (e.g. the app) changes the stream. */
  concurrentChange() {
    this.entries.push({
      entryId: `x${(this.#counter += 1)}`,
      type: 'item',
      text: 'Concurrent',
      checked: false,
    });
    this.#rotate();
  }

  /** Another actor deletes an entry (e.g. the app). */
  concurrentDelete(entryId: string) {
    this.entries = this.entries.filter((e) => e.entryId !== entryId);
    this.#rotate();
  }

  callsTo(suffix: string, method = 'POST') {
    return this.calls.filter(
      (call) => call.method === method && call.path.endsWith(suffix),
    );
  }

  /** Synchronous throws become rejections, like a real `fetch`. */
  readonly fetch: FetchLike = (url, init) =>
    new Promise((resolve) => resolve(this.#respond(url, init)));

  #respond(url: string, init: RequestInit): Response {
    const parsed = new URL(url);
    const method = init.method ?? 'GET';
    const headers = Object.fromEntries(
      Object.entries((init.headers ?? {}) as Record<string, string>).map(
        ([key, value]) => [key.toLowerCase(), value],
      ),
    );
    const body: unknown =
      typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    this.calls.push({
      method,
      path: parsed.pathname + parsed.search,
      headers,
      body,
    });
    if (parsed.origin !== ORIGIN) throw new Error('unexpected origin');
    if (headers['authorization'] !== `Bearer ${this.token}`)
      return json(401, error('UNAUTHENTICATED', 'Authentication required'));
    const path = parsed.pathname;
    const route = path.endsWith('/mutations')
      ? 'mutate'
      : path.endsWith('/resolve')
        ? 'resolve'
        : 'read';
    const index = this.#failures.findIndex((f) => f.route === route);
    const failure =
      index === -1 ? null : this.#failures.splice(index, 1)[0]!.failure;
    if (failure === 'network-before') throw new TypeError('fetch failed');
    if (failure === 'proxy-413-before')
      // A proxy in front of the API answers without reaching it (no JSON).
      return new Response('<html>413 Request Entity Too Large</html>', {
        status: 413,
        headers: { 'content-type': 'text/html' },
      });
    if (failure === 'invalid-request')
      return json(400, error('INVALID_REQUEST', 'Invalid request'));
    if (failure === 'rate-limited')
      return json(429, error('RATE_LIMITED', 'Too many requests'), {
        'retry-after': '7',
      });
    if (failure === 'unauthenticated')
      return json(401, error('UNAUTHENTICATED', 'Authentication required'));
    const response = this.#handle(method, path, parsed, body);
    switch (failure) {
      case 'network-after':
        throw new TypeError('fetch failed');
      case 'timeout-after':
        throw new DOMException('timed out', 'TimeoutError');
      case 'server-error-after':
        return new Response('upstream', { status: 502 });
      case 'invalid-json-after':
        return new Response('<html>', { status: 200 });
      default:
        return response;
    }
  }

  #handle(method: string, path: string, url: URL, body: unknown): Response {
    if (method === 'GET' && path === '/v1/agent/whoami')
      return json(200, {
        tokenId: 'tok_fake',
        name: 'Hermann',
        scopes: this.scopes,
        streamIds: null,
        expiresAt: null,
      });
    if (method === 'GET' && path === '/v1/agent/streams')
      return json(200, {
        streams: [
          {
            streamId: STREAM,
            name: 'Einkauf',
            createdAt: '2026-11-13T10:00:00.000Z',
            lastActivityAt: '2026-11-13T10:00:00.000Z',
            role: 'owner',
            revision: '1',
            orderRevision: '1',
          },
        ],
      });
    if (method === 'GET' && path === `/v1/agent/streams/${STREAM}/entries`) {
      if (!this.scopes.includes('read'))
        return json(403, error('FORBIDDEN', 'Scope required: read'));
      return json(200, {
        revision: '1',
        precondition: this.precondition,
        orderRevision: '1',
        order: this.entries.map((e) => e.entryId),
        entries: this.entries.map((e) =>
          e.type === 'item'
            ? {
                entryId: e.entryId,
                streamId: STREAM,
                type: 'item',
                createdAt: '2026-11-13T10:00:00.000Z',
                content: {
                  text: e.text,
                  checked: e.checked,
                  ...(e.due ? { due: e.due } : {}),
                  ...(e.remind ? { remind: e.remind } : {}),
                },
              }
            : {
                entryId: e.entryId,
                streamId: STREAM,
                type: 'heading',
                createdAt: '2026-11-13T10:00:00.000Z',
                content: { text: e.text },
              },
        ),
      });
    }
    if (method === 'GET' && path === `/v1/agent/streams/${STREAM}/state`)
      return json(200, {
        precondition: this.precondition,
        entries: this.entries.map((e) => ({
          entryId: e.entryId,
          type: e.type,
        })),
      });
    const image = /^\/v1\/agent\/streams\/([^/]+)\/images(?:\/([^/]+))?$/u.exec(
      path,
    );
    if (method === 'GET' && image) return this.#images(image[2]);
    if (method === 'GET' && path === '/v1/agent/search') {
      const query = (url.searchParams.get('q') ?? '').toLowerCase();
      return json(200, {
        hits: this.entries
          .filter((e) => e.text.toLowerCase().includes(query))
          .slice(0, 50)
          .map((e) => ({
            streamId: STREAM,
            streamName: 'Einkauf',
            entryId: e.entryId,
            type: 'item',
            checked: e.checked,
            text: e.text,
          })),
        truncated: false,
      });
    }
    if (method === 'POST' && path === `/v1/agent/streams/${STREAM}/mutations`)
      return this.#mutate(body as OnlineMutationRequest);
    const personal =
      /^\/v1\/agent\/streams\/([^/]+)\/(?:personal-reminders|entries\/([^/]+)\/personal-reminder)$/u.exec(
        path,
      );
    if (personal) return this.#personal(method, personal[2], body);
    if (
      method === 'POST' &&
      path === `/v1/agent/streams/${STREAM}/mutations/resolve`
    ) {
      const { operationId } = body as { operationId: string };
      const known = this.#results.get(operationId);
      if (known) return json(200, known);
      const sealed: OnlineResult = {
        operationId,
        outcome: 'cancelled',
        precondition: this.precondition,
        undo: null,
      };
      this.#results.set(operationId, sealed);
      return json(200, sealed);
    }
    return json(404, error('INVALID_REQUEST', 'Not found'));
  }

  #images(imageId: string | undefined): Response {
    if (!this.scopes.includes('read') || !this.scopes.includes('images'))
      return json(403, error('FORBIDDEN', 'Scope required: images'));
    if (imageId === undefined)
      return json(200, {
        revision: '1',
        images: this.images.map(({ entryId, imageId, position }) => ({
          entryId,
          imageId,
          position,
          width: 64,
          height: 48,
        })),
      });
    const found = this.images.find((i) => i.imageId === imageId);
    if (!found) return json(404, error('NOT_FOUND', 'Image not found.'));
    return new Response(found.bytes, {
      status: 200,
      headers: {
        'content-type': found.contentType ?? 'image/webp',
        'content-length': String(found.bytes.length),
      },
    });
  }

  #personal(method: string, entryId: string | undefined, body: unknown) {
    if (this.legacyWithoutRemind)
      return json(404, {
        message: `Route ${method}:/v1/agent/... not found`,
        error: 'Not Found',
        statusCode: 404,
      });
    if (method === 'GET' && entryId === undefined) {
      if (!this.scopes.includes('read'))
        return json(403, error('FORBIDDEN', 'Scope required: read'));
      return json(200, {
        reminders: [...this.personal].map(([id, value]) => ({
          entryId: id,
          ...value,
        })),
      });
    }
    if (entryId === undefined) return json(404, error('NOT_FOUND', 'x'));
    if (!this.scopes.includes('edit'))
      return json(403, error('FORBIDDEN', 'Scope required: edit'));
    const entry = this.entries.find((e) => e.entryId === entryId);
    if (!entry) return json(404, error('NOT_FOUND', 'Entry not found.'));
    if (method === 'DELETE') {
      this.personal.delete(entryId);
      return new Response(null, { status: 204 });
    }
    if (!entry.due)
      return json(
        400,
        error('INVALID_REQUEST', 'A reminder requires a due date.'),
      );
    const value = body as Omit<PersonalReminder, 'entryId'>;
    this.personal.set(entryId, value);
    return json(200, { entryId, ...value });
  }

  #mutate(request: OnlineMutationRequest): Response {
    const { command } = request;
    if (
      this.legacyWithoutDue &&
      'content' in command &&
      'due' in command.content
    )
      return json(400, error('INVALID_REQUEST', 'body/command must match'));
    if (
      this.legacyWithoutRemind &&
      'content' in command &&
      'remind' in command.content
    )
      return json(400, error('INVALID_REQUEST', 'body/command must match'));
    const known = this.#results.get(request.operationId);
    if (known) return json(200, known);
    this.beforeMutation?.();
    this.beforeMutation = null;
    if (request.precondition !== this.precondition)
      return json(409, error('CONFLICT', 'Stale precondition'));
    const undo = this.#apply(request.command, request.operationId);
    if (undo === 'conflict')
      return json(409, error('CONFLICT', 'Undo unavailable'));
    this.#rotate();
    const result: OnlineResult = {
      operationId: request.operationId,
      outcome: 'applied',
      precondition: this.precondition,
      undo,
    };
    this.#results.set(request.operationId, result);
    this.afterMutation?.();
    this.afterMutation = null;
    return json(200, result);
  }

  #apply(
    command: OnlineCommand,
    operationId: string,
  ): OnlineResult['undo'] | 'conflict' {
    switch (command.kind) {
      case 'create':
        this.entries.push({
          entryId: `n${(this.#counter += 1)}`,
          type: command.type,
          text: command.content.text,
          checked: command.type === 'item' ? command.content.checked : false,
          ...(command.type === 'item' && command.content.due
            ? { due: command.content.due }
            : {}),
          ...(command.type === 'item' && command.content.remind
            ? { remind: command.content.remind }
            : {}),
        });
        return null;
      case 'edit': {
        const entry = this.entries.find((e) => e.entryId === command.entryId)!;
        entry.text = command.content.text;
        if (command.type === 'item') {
          entry.checked = command.content.checked;
          // An edit replaces the whole content: no due means none (ADR-18).
          if (command.content.due) entry.due = command.content.due;
          else delete entry.due;
          if (command.content.remind) entry.remind = command.content.remind;
          else delete entry.remind;
        }
        return null;
      }
      case 'reorder':
        this.entries = command.order.map((id) =>
          this.entries.find((e) => e.entryId === id)!,
        );
        return null;
      case 'delete': {
        const index = this.entries.findIndex(
          (e) => e.entryId === command.entryId,
        );
        const [entry] = this.entries.splice(index, 1);
        this.#deleted.set(operationId, { ...entry!, index });
        return {
          deleteOperationId: operationId,
          expiresAt: new Date(Date.now() + 5_000).toISOString(),
        };
      }
      case 'undo': {
        const deleted = this.#deleted.get(command.deleteOperationId);
        if (!deleted) return 'conflict';
        this.#deleted.delete(command.deleteOperationId);
        const { index, ...entry } = deleted;
        this.entries.splice(index, 0, entry);
        return null;
      }
      default:
        return 'conflict';
    }
  }

  #rotate() {
    this.precondition = `p${(this.#counter += 1)}`;
  }
}

function json(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function error(code: string, message: string) {
  return { error: { code, message } };
}
