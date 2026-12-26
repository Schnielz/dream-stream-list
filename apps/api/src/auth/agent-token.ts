import { createHash, randomBytes } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import {
  AGENT_TOKEN_CREATABLE_SCOPES,
  AGENT_TOKEN_LIMITS,
  AGENT_TOKEN_RESERVED_SCOPE,
  AGENT_TOKEN_SCOPES,
  AGENT_TOKEN_SCOPE_REQUIREMENTS,
  type AgentTokenScope,
} from '@dream-stream/contracts';

/** ADR-28 §2: bearer tokens are valid only below this prefix (with slash). */
export const AGENT_PATH_PREFIX = '/v1/agent/';
const AGENT_TOKEN_PREFIX = 'dsl_at_';
const BEARER_PATTERN = /^Bearer (dsl_at_[A-Za-z0-9_-]{43})$/u;

/** 400 with a message that names the problem but never echoes secrets. */
export class InvalidRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidRequestError';
  }
}

/** Uniform 401 for every unusable token (ADR-28 §7). */
export class AgentUnauthenticatedError extends Error {
  constructor() {
    super('Authentication is required.');
    this.name = 'AgentUnauthenticatedError';
  }
}

export class AgentRateLimitedError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super('Too many requests.');
    this.name = 'AgentRateLimitedError';
  }
}

/**
 * 256 random bits behind a prefix that secret scanners recognize. Shared by
 * agent tokens (`dsl_at_`, ADR-28 §1) and invitation links (`dsl_inv_`,
 * ADR-30 §2).
 */
export function createPrefixedSecret(prefix: string): string {
  return `${prefix}${randomBytes(32).toString('base64url')}`;
}

export function createAgentTokenPlaintext(): string {
  return createPrefixedSecret(AGENT_TOKEN_PREFIX);
}

/** Public, non-secret identifier. */
export function createAgentTokenId(): string {
  return `tok_${randomBytes(16).toString('base64url')}`;
}

/**
 * Same scheme as sessions: SHA-256, base64url; no slow hash for 256 bits.
 * Used for agent tokens and invitation links alike.
 */
export function hashAgentToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}

export function isAgentPath(path: string): boolean {
  return path.startsWith(AGENT_PATH_PREFIX);
}

/**
 * Exactly one `Authorization: Bearer dsl_at_<43>` header; anything else
 * (other scheme, extra spaces, duplicates, wrong length) is no token.
 */
export function readBearerToken(request: FastifyRequest): string | undefined {
  const raw = request.raw.rawHeaders;
  let count = 0;
  for (let index = 0; index < raw.length; index += 2)
    if (raw[index]?.toLowerCase() === 'authorization') count += 1;
  if (count !== 1) return undefined;
  const header = request.headers.authorization;
  if (typeof header !== 'string') return undefined;
  return BEARER_PATTERN.exec(header)?.[1];
}

/**
 * Scopes a create request may ask for. Reserved (and, should a later scope
 * be added before it is enabled, not yet available) scopes produce a clear
 * 400 instead of a silent downgrade.
 */
export function assertCreatableScopes(
  scopes: readonly string[],
): AgentTokenScope[] {
  if (scopes.includes(AGENT_TOKEN_RESERVED_SCOPE))
    throw new InvalidRequestError(
      `Scope is reserved: ${AGENT_TOKEN_RESERVED_SCOPE}`,
    );
  const known = new Set<string>(AGENT_TOKEN_SCOPES);
  const creatable = new Set<string>(AGENT_TOKEN_CREATABLE_SCOPES);
  for (const scope of scopes) {
    if (!known.has(scope)) throw new InvalidRequestError('Invalid request.');
    if (!creatable.has(scope))
      throw new InvalidRequestError(`Scope not available yet: ${scope}`);
  }
  for (const scope of AGENT_TOKEN_SCOPES) {
    const required = AGENT_TOKEN_SCOPE_REQUIREMENTS[scope];
    if (required && scopes.includes(scope) && !scopes.includes(required))
      throw new InvalidRequestError(`Scope ${scope} requires ${required}.`);
  }
  // Store in the canonical order of the scope list.
  return AGENT_TOKEN_SCOPES.filter((scope) => scopes.includes(scope));
}

/**
 * ADR-28 §5 (Variante A): `delete` only with the confirmed warning that
 * agent deletions can be undone by the agent itself for 5 s and otherwise
 * only by a backup restore. The API enforces what the UI asks for.
 */
export function assertDeleteAcknowledged(
  scopes: readonly AgentTokenScope[],
  acknowledged: boolean | undefined,
): void {
  if (scopes.includes('delete') && acknowledged !== true)
    throw new InvalidRequestError('Delete scope requires acknowledgement.');
}

export interface AgentRequestLimiterOptions {
  readonly clock: { now(): Date };
  readonly requestsPerMinute?: number;
  readonly mutationsPerMinute?: number;
}

/**
 * In-memory per-token limit (ADR-28 §7), consulted only after the token was
 * verified, so failed guesses never consume a valid token's budget.
 */
export class AgentRequestLimiter {
  private readonly requests = new Map<string, number[]>();
  private readonly mutations = new Map<string, number[]>();
  private readonly requestLimit: number;
  private readonly mutationLimit: number;

  constructor(private readonly options: AgentRequestLimiterOptions) {
    this.requestLimit =
      options.requestsPerMinute ?? AGENT_TOKEN_LIMITS.requestsPerMinute;
    this.mutationLimit =
      options.mutationsPerMinute ?? AGENT_TOKEN_LIMITS.mutationsPerMinute;
  }

  consume(tokenId: string, kind: 'read' | 'mutation'): void {
    const now = this.options.clock.now().getTime();
    const cutoff = now - 60_000;
    prune(this.requests, cutoff);
    prune(this.mutations, cutoff);
    const requests = this.requests.get(tokenId) ?? [];
    const mutations = this.mutations.get(tokenId) ?? [];
    if (requests.length >= this.requestLimit)
      throw new AgentRateLimitedError(retryAfter(requests, now));
    if (kind === 'mutation' && mutations.length >= this.mutationLimit)
      throw new AgentRateLimitedError(retryAfter(mutations, now));
    requests.push(now);
    this.requests.set(tokenId, requests);
    if (kind === 'mutation') {
      mutations.push(now);
      this.mutations.set(tokenId, mutations);
    }
  }
}

function prune(windows: Map<string, number[]>, cutoff: number): void {
  for (const [key, stamps] of windows) {
    const current = stamps.filter((stamp) => stamp > cutoff);
    if (current.length === 0) windows.delete(key);
    else if (current.length !== stamps.length) windows.set(key, current);
  }
}

/** Seconds until the oldest counted request leaves the one-minute window. */
function retryAfter(stamps: readonly number[], now: number): number {
  const oldest = stamps[0] ?? now;
  return Math.max(1, Math.ceil((oldest + 60_000 - now) / 1_000));
}
