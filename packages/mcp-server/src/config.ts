import { AGENT_TOKEN_LIMITS } from '@dream-stream/contracts';

/** ADR-28 §8: the MCP server is configured through the environment only. */
export interface McpConfig {
  /** Normalized `https://host[:port]` without path, query or credentials. */
  readonly origin: string;
  readonly token: string;
}

/** Start refusal; the message never contains the token. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const tokenPattern = new RegExp(AGENT_TOKEN_LIMITS.plaintextPattern, 'u');

export function readConfig(
  env: Readonly<Record<string, string | undefined>>,
): McpConfig {
  // TLS verification is never switched off (ADR-28 §8).
  if (env['NODE_TLS_REJECT_UNAUTHORIZED'] === '0')
    throw new ConfigError(
      'NODE_TLS_REJECT_UNAUTHORIZED=0 ist gesetzt: TLS-Prüfung abgeschaltet, Start verweigert. Für die private CA NODE_EXTRA_CA_CERTS setzen.',
    );
  const origin = parseOrigin(env['DSL_API_ORIGIN']);
  const token = env['DSL_AGENT_TOKEN'];
  if (token === undefined || !tokenPattern.test(token))
    throw new ConfigError(
      'DSL_AGENT_TOKEN fehlt oder hat kein gültiges Format (dsl_at_…).',
    );
  return { origin, token };
}

function parseOrigin(value: string | undefined): string {
  if (value === undefined || value === '')
    throw new ConfigError(
      'DSL_API_ORIGIN fehlt (z. B. https://dream-stream.example.com:8443).',
    );
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError('DSL_API_ORIGIN ist keine gültige URL.');
  }
  if (url.protocol !== 'https:')
    throw new ConfigError('DSL_API_ORIGIN muss mit https:// beginnen.');
  if (
    url.username !== '' ||
    url.password !== '' ||
    url.pathname !== '/' ||
    url.search !== '' ||
    url.hash !== ''
  )
    throw new ConfigError(
      'DSL_API_ORIGIN darf nur Schema, Host und Port enthalten (kein Pfad, keine Zugangsdaten).',
    );
  return url.origin;
}
