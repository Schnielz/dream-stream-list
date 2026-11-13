#!/usr/bin/env node
import process from 'node:process';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ConfigError, readConfig } from './config.js';
import { createDreamStreamServer, StartupError } from './server.js';

/**
 * Dream Stream MCP server (ADR-28 §8): stdio transport, configuration from
 * the environment only. stdout belongs to the MCP protocol; diagnostics go
 * to stderr and never contain the token or entry texts.
 */
function log(message: string): void {
  process.stderr.write(`dream-stream-mcp: ${message}\n`);
}

async function main(): Promise<void> {
  const config = readConfig(process.env);
  const { server } = await createDreamStreamServer({ config, log });
  await server.connect(new StdioServerTransport());
}

main().catch((error: unknown) => {
  log(
    error instanceof ConfigError || error instanceof StartupError
      ? error.message
      : `Start fehlgeschlagen (${error instanceof Error ? error.name : 'unbekannt'}).`,
  );
  process.exitCode = 1;
});
