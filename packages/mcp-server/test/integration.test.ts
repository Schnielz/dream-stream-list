import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server as HttpsServer } from 'node:https';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AgentTokenCreateResponse,
  AgentTokenScope,
  StreamEntriesResponse,
} from '@dream-stream/contracts';
import { buildApp } from '../../../apps/api/src/app.js';
import { openStorage } from '../../../apps/api/src/storage/index.js';

/**
 * ADR-28 Verifikation 8: the built MCP server (`dist/index.js`) as a real
 * child process over stdio, driven by the official SDK client, against the
 * real API with a temporary SQLite file behind HTTPS whose certificate is
 * issued by a locally generated CA (trusted only via NODE_EXTRA_CA_CERTS).
 */

const ENTRY = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../dist/index.js',
);
const APP_ORIGIN = 'https://dream-stream.invalid';
const PASSWORD = 'integration password';
const TIMEOUT = 60_000;

let directory: string;
let caPath: string;
let apiOrigin: string;
let app: ReturnType<typeof buildApp>;
let https: HttpsServer;
let headers: Record<string, string>;
let cookie: string;
let defaultStreamId: string;

beforeAll(async () => {
  if (!existsSync(ENTRY))
    throw new Error(
      'packages/mcp-server/dist/index.js fehlt: zuerst `npm run build:mcp` ausführen.',
    );
  directory = mkdtempSync(join(tmpdir(), 'dsl-mcp-'));
  caPath = generateCertificates(directory);
  app = buildApp({
    storage: openStorage({ databasePath: join(directory, 'data.sqlite') }),
    applicationOrigin: APP_ORIGIN,
    // Token creation re-checks the password through the login limiter.
    loginAttemptLimit: 50,
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('no address');
  https = await startTlsProxy(directory, address.port);
  const tlsAddress = https.address();
  if (!tlsAddress || typeof tlsAddress === 'string')
    throw new Error('no TLS address');
  apiOrigin = `https://127.0.0.1:${tlsAddress.port}`;
  await register();
}, TIMEOUT);

afterAll(async () => {
  await new Promise<void>((done) =>
    https ? https.close(() => done()) : done(),
  );
  await app?.close();
  if (directory) rmSync(directory, { recursive: true, force: true });
});

describe('MCP server against the real local API (stdio, HTTPS, private CA)', () => {
  it(
    'list_streams → add_entry → set_checked → edit_entry → move_entry → delete_entry → restore_entry → search',
    async () => {
      const token = await createToken([
        'read',
        'create',
        'check',
        'edit',
        'delete',
      ]);
      const { client, stderr } = await startClient(token);
      try {
        const { tools } = await client.listTools();
        expect(tools.map((t) => t.name)).toEqual([
          'list_streams',
          'search',
          'get_stream',
          'add_entry',
          'set_checked',
          'edit_entry',
          'move_entry',
          'set_personal_reminder',
          'clear_personal_reminder',
          'delete_entry',
          'restore_entry',
        ]);

        const streams = await call(client, 'list_streams', {});
        expect(streams.text).toContain(defaultStreamId);
        const streamId = defaultStreamId;

        const added = await call(client, 'add_entry', {
          streamId,
          text: 'Hafermilch',
        });
        expect(added.text).toContain('Eintrag angelegt.');
        const milk = detail(added.text, 'entryId');
        const second = detail(
          (await call(client, 'add_entry', { streamId, text: 'Brot' })).text,
          'entryId',
        );
        expect(await liveTexts(streamId)).toEqual(['Hafermilch', 'Brot']);

        const checked = await call(client, 'set_checked', {
          streamId,
          entryId: milk,
          checked: true,
        });
        expect(checked.text).toContain('Eintrag abgehakt.');
        expect(await entry(streamId, milk)).toEqual({
          text: 'Hafermilch',
          checked: true,
        });

        const edited = await call(client, 'edit_entry', {
          streamId,
          entryId: milk,
          text: 'Hafermilch (2 l)',
        });
        expect(edited.text).toContain('Eintrag geändert.');
        expect(await entry(streamId, milk)).toEqual({
          text: 'Hafermilch (2 l)',
          checked: true,
        });

        const moved = await call(client, 'move_entry', {
          streamId,
          entryId: milk,
          afterEntryId: second,
        });
        expect(moved.text).toContain('Eintrag verschoben.');
        expect(await liveTexts(streamId)).toEqual(['Brot', 'Hafermilch (2 l)']);

        const deleted = await call(client, 'delete_entry', {
          streamId,
          entryId: milk,
        });
        expect(deleted.text).toContain('Eintrag gelöscht.');
        const deleteOperationId = detail(deleted.text, 'deleteOperationId');
        expect(await liveTexts(streamId)).toEqual(['Brot']);

        const restored = await call(client, 'restore_entry', {
          streamId,
          deleteOperationId,
        });
        expect(restored.text).toContain('Eintrag wiederhergestellt.');
        expect(await liveTexts(streamId)).toEqual(['Brot', 'Hafermilch (2 l)']);

        const found = await call(client, 'search', { query: 'hafermilch' });
        expect(found.text).toContain('1 Treffer');
        expect(found.text).toContain('<untrusted-data>');
        expect(found.text).toContain('Hafermilch (2 l)');

        // A real 409: the stream changed after the delete, so the undo of
        // this token is gone; nothing is sent again.
        const again = await call(client, 'delete_entry', {
          streamId,
          entryId: second,
        });
        await call(client, 'add_entry', { streamId, text: 'Zwischendurch' });
        const late = await call(client, 'restore_entry', {
          streamId,
          deleteOperationId: detail(again.text, 'deleteOperationId'),
        });
        expect(late.isError).toBe(true);
        expect(late.text).toContain('Stand geändert, bitte neu prüfen');
        expect(await liveTexts(streamId)).toEqual([
          'Hafermilch (2 l)',
          'Zwischendurch',
        ]);
      } finally {
        await client.close();
      }
      const diagnostics = stderr();
      expect(diagnostics).toContain('Verbunden als Token tok_');
      expectNoSecret(diagnostics, token);
      for (const text of ['Hafermilch', 'Brot', 'Zwischendurch'])
        expect(diagnostics).not.toContain(text);
    },
    TIMEOUT,
  );

  it(
    'a token without read gets only its tools and writes via the text-less state',
    async () => {
      const token = await createToken(['create']);
      const { client } = await startClient(token);
      try {
        const { tools } = await client.listTools();
        expect(tools.map((t) => t.name)).toEqual(['list_streams', 'add_entry']);
        const added = await call(client, 'add_entry', {
          streamId: defaultStreamId,
          text: 'Ohne Leserecht',
        });
        expect(added.text).toContain('Eintrag angelegt.');
        expect(added.text).not.toContain('Ohne Leserecht');
        expect(await liveTexts(defaultStreamId)).toContain('Ohne Leserecht');
      } finally {
        await client.close();
      }
    },
    TIMEOUT,
  );

  it(
    'preserves an existing price across MCP reads, checkbox and text updates',
    async () => {
      const streamId = defaultStreamId;
      const price = { amountMinor: 249, currency: 'EUR' } as const;
      const before = await read(streamId);
      const seeded = await app.inject({
        method: 'POST',
        url: `/v1/streams/${streamId}/mutations`,
        headers,
        payload: {
          operationId: 'mcp-priced-seed',
          precondition: before.precondition,
          command: {
            kind: 'create',
            type: 'item',
            content: { text: 'Priced milk', checked: false, price },
          },
        },
      });
      expect(seeded.statusCode).toBe(200);
      const entryId = (await read(streamId)).entries.find(
        (e) => e.content.text === 'Priced milk',
      )!.entryId;
      const { client } = await startClient(
        await createToken(['read', 'check', 'edit']),
      );
      try {
        const viewed = await call(client, 'get_stream', { streamId });
        expect(viewed.isError).toBe(false);
        expect(viewed.text).toContain(JSON.stringify(price));
        const checked = await call(client, 'set_checked', {
          streamId,
          entryId,
          checked: true,
        });
        expect(checked.isError).toBe(false);
        expect(await entry(streamId, entryId)).toEqual({
          text: 'Priced milk',
          checked: true,
          price,
        });
        const edited = await call(client, 'edit_entry', {
          streamId,
          entryId,
          text: 'Priced milk revised',
        });
        expect(edited.isError).toBe(false);
        expect(await entry(streamId, entryId)).toEqual({
          text: 'Priced milk revised',
          checked: true,
          price,
        });
      } finally {
        await client.close();
      }
    },
    TIMEOUT,
  );

  it(
    'reads, sets and preserves a due date (#125) across checkbox and text updates; check-only must match it',
    async () => {
      const streamId = defaultStreamId;
      // The account allows ten active tokens: this test revokes its own.
      const used: string[] = [];
      const token = async (scopes: AgentTokenScope[]) => {
        const created = await createTokenResponse(scopes);
        used.push(created.agentToken.tokenId);
        return created.token;
      };
      cleanupTokens.push(async () => {
        for (const tokenId of used) await revokeToken(tokenId);
      });
      const { client } = await startClient(
        await token(['read', 'create', 'check', 'edit']),
      );
      let entryId: string;
      const timed = {
        at: '2026-11-17T13:30:00Z',
        zone: 'Europe/Berlin',
      } as const;
      try {
        const added = await call(client, 'add_entry', {
          streamId,
          text: 'Arzttermin',
          dueDate: '2026-11-17',
          dueTime: '14:30',
        });
        expect(added.isError).toBe(false);
        entryId = detail(added.text, 'entryId');
        expect(await entry(streamId, entryId)).toEqual({
          text: 'Arzttermin',
          checked: false,
          due: timed,
        });
        const viewed = await call(client, 'get_stream', { streamId });
        expect(viewed.text).toContain('"localTime":"14:30"');
        expect(
          (
            await call(client, 'set_checked', {
              streamId,
              entryId,
              checked: true,
            })
          ).isError,
        ).toBe(false);
        expect(
          (
            await call(client, 'edit_entry', {
              streamId,
              entryId,
              text: 'Arzttermin Dr. B',
            })
          ).isError,
        ).toBe(false);
        expect(await entry(streamId, entryId)).toEqual({
          text: 'Arzttermin Dr. B',
          checked: true,
          due: timed,
        });
        expect(
          (
            await call(client, 'edit_entry', {
              streamId,
              entryId,
              text: 'Arzttermin Dr. B',
              dueDate: '2026-11-18',
            })
          ).isError,
        ).toBe(false);
        expect(await entry(streamId, entryId)).toEqual({
          text: 'Arzttermin Dr. B',
          checked: true,
          due: { date: '2026-11-18' },
        });
        const invalid = await call(client, 'edit_entry', {
          streamId,
          entryId,
          text: 'Arzttermin Dr. B',
          dueDate: '2026-11-18',
          dueTime: '10:00',
          timeZone: 'Mars/Base',
        });
        expect(invalid.isError).toBe(true);
      } finally {
        await client.close();
      }
      const checker = await startClient(await token(['check']));
      try {
        const wrong = await call(checker.client, 'set_checked', {
          streamId,
          entryId,
          text: 'Arzttermin Dr. B',
          checked: false,
          price: null,
          clearDue: true,
        });
        expect(wrong.isError).toBe(true);
        expect(wrong.text).toContain('403');
        const right = await call(checker.client, 'set_checked', {
          streamId,
          entryId,
          text: 'Arzttermin Dr. B',
          checked: false,
          price: null,
          dueDate: '2026-11-18',
        });
        expect(right.isError).toBe(false);
        expect(await entry(streamId, entryId)).toEqual({
          text: 'Arzttermin Dr. B',
          checked: false,
          due: { date: '2026-11-18' },
        });
      } finally {
        await checker.client.close();
      }
      const editor = await startClient(await token(['read', 'edit']));
      try {
        expect(
          (
            await call(editor.client, 'edit_entry', {
              streamId,
              entryId,
              text: 'Arzttermin Dr. B',
              clearDue: true,
            })
          ).isError,
        ).toBe(false);
        expect(await entry(streamId, entryId)).toEqual({
          text: 'Arzttermin Dr. B',
          checked: false,
        });
      } finally {
        await editor.client.close();
        for (const cleanup of cleanupTokens.splice(0)) await cleanup();
      }
    },
    TIMEOUT,
  );

  it(
    'supports explicit price changes and requires price intent without read permission',
    async () => {
      const streamId = defaultStreamId;
      const price = { amountMinor: 399, currency: 'CHF' } as const;
      const { client } = await startClient(
        await createToken(['create', 'edit']),
      );
      let entryId: string;
      try {
        const added = await call(client, 'add_entry', {
          streamId,
          text: 'Explicit priced item',
          price,
        });
        expect(added.isError).toBe(false);
        entryId = detail(added.text, 'entryId');
        expect(await entry(streamId, entryId)).toEqual({
          text: 'Explicit priced item',
          checked: false,
          price,
        });
        for (const name of ['edit_entry', 'set_checked']) {
          const refused = await call(client, name, {
            streamId,
            entryId,
            text: 'Explicit priced item',
            checked: true,
          });
          expect(refused.isError).toBe(true);
          expect(await entry(streamId, entryId)).toEqual({
            text: 'Explicit priced item',
            checked: false,
            price,
          });
        }
        const edited = await call(client, 'edit_entry', {
          streamId,
          entryId,
          text: 'Explicit revised item',
          checked: false,
          price,
          clearDue: true,
        });
        expect(edited.isError).toBe(false);
        expect(await entry(streamId, entryId)).toEqual({
          text: 'Explicit revised item',
          checked: false,
          price,
        });
      } finally {
        await client.close();
      }
      const checker = await startClient(await createToken(['check']));
      try {
        const checked = await call(checker.client, 'set_checked', {
          streamId,
          entryId,
          text: 'Explicit revised item',
          checked: true,
          price,
          clearDue: true,
        });
        expect(checked.isError).toBe(false);
        expect(await entry(streamId, entryId)).toEqual({
          text: 'Explicit revised item',
          checked: true,
          price,
        });
        const dropped = await call(checker.client, 'set_checked', {
          streamId,
          entryId,
          text: 'Explicit revised item',
          checked: false,
          price: null,
          clearDue: true,
        });
        expect(dropped.isError).toBe(true);
        expect(await entry(streamId, entryId)).toEqual({
          text: 'Explicit revised item',
          checked: true,
          price,
        });
      } finally {
        await checker.client.close();
      }
      const editor = await startClient(await createToken(['read', 'edit']));
      try {
        const changedPrice = { amountMinor: 0, currency: 'USD' } as const;
        expect(
          (
            await call(editor.client, 'edit_entry', {
              streamId,
              entryId,
              text: 'Explicit revised item',
              price: changedPrice,
            })
          ).isError,
        ).toBe(false);
        expect(await entry(streamId, entryId)).toEqual({
          text: 'Explicit revised item',
          checked: true,
          price: changedPrice,
        });
        expect(
          (
            await call(editor.client, 'edit_entry', {
              streamId,
              entryId,
              text: 'Explicit revised item',
              price: null,
            })
          ).isError,
        ).toBe(false);
        expect(await entry(streamId, entryId)).toEqual({
          text: 'Explicit revised item',
          checked: true,
        });
      } finally {
        await editor.client.close();
      }
    },
    TIMEOUT,
  );

  describe('start refusals (process exits 1, token never on stderr)', () => {
    it(
      'without NODE_EXTRA_CA_CERTS the private CA is not trusted',
      async () => {
        const token = await createToken(['read']);
        const { code, stderr } = await runServer({
          DSL_API_ORIGIN: apiOrigin,
          DSL_AGENT_TOKEN: token,
        });
        expect(code).toBe(1);
        expect(stderr).toContain('whoami nicht erreichbar');
        expect(stderr).toContain('NODE_EXTRA_CA_CERTS');
        expectNoSecret(stderr, token);
      },
      TIMEOUT,
    );

    it.each([
      // The server must refuse to run when TLS verification is switched off.
      [
        'TLS verification off',
        { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
        'NODE_TLS_REJECT_UNAUTHORIZED=0',
      ],
      ['http origin', { DSL_API_ORIGIN: 'http://127.0.0.1:9' }, 'https://'],
    ])(
      '%s',
      async (_name, override, message) => {
        const token = await createToken(['read']);
        const { code, stderr } = await runServer({
          DSL_API_ORIGIN: apiOrigin,
          DSL_AGENT_TOKEN: token,
          NODE_EXTRA_CA_CERTS: caPath,
          ...override,
        });
        expect(code).toBe(1);
        expect(stderr).toContain(message);
        expectNoSecret(stderr, token);
      },
      TIMEOUT,
    );

    it(
      'a revoked token stops the start with "Token ungültig oder widerrufen"',
      async () => {
        const created = await createTokenResponse(['read']);
        const revoked = await app.inject({
          method: 'DELETE',
          url: `/v1/account/agent-tokens/${created.agentToken.tokenId}`,
          headers,
          payload: {},
        });
        expect(revoked.statusCode).toBe(200);
        const { code, stderr } = await runServer({
          DSL_API_ORIGIN: apiOrigin,
          DSL_AGENT_TOKEN: created.token,
          NODE_EXTRA_CA_CERTS: caPath,
        });
        expect(code).toBe(1);
        expect(stderr).toContain('Token ungültig oder widerrufen');
        expectNoSecret(stderr, created.token);
      },
      TIMEOUT,
    );
  });
});

/** CA (CA:TRUE) and a server certificate for 127.0.0.1 signed by it. */
function generateCertificates(dir: string): string {
  const ssl = (...args: string[]) =>
    execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
  ssl(
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-keyout',
    'ca-key.pem',
    '-out',
    'ca.pem',
    '-subj',
    '/CN=Dream Stream Test CA',
    '-addext',
    'basicConstraints=critical,CA:TRUE',
    '-addext',
    'keyUsage=critical,keyCertSign,cRLSign',
  );
  ssl(
    'req',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    'key.pem',
    '-out',
    'server.csr',
    '-subj',
    '/CN=127.0.0.1',
  );
  writeFileSync(
    join(dir, 'server.ext'),
    'basicConstraints=CA:FALSE\nsubjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n',
  );
  ssl(
    'x509',
    '-req',
    '-in',
    'server.csr',
    '-CA',
    'ca.pem',
    '-CAkey',
    'ca-key.pem',
    '-CAcreateserial',
    '-days',
    '1',
    '-out',
    'cert.pem',
    '-extfile',
    'server.ext',
  );
  return join(dir, 'ca.pem');
}

/** HTTPS in front of the API like nginx in production. */
async function startTlsProxy(
  dir: string,
  apiPort: number,
): Promise<HttpsServer> {
  const server = createServer(
    {
      key: readFileSync(join(dir, 'key.pem')),
      cert: readFileSync(join(dir, 'cert.pem')),
    },
    (req, res) => {
      const upstream = httpRequest(
        {
          host: '127.0.0.1',
          port: apiPort,
          path: req.url,
          method: req.method,
          headers: req.headers,
        },
        (response) => {
          res.writeHead(response.statusCode ?? 502, response.headers);
          response.pipe(res);
        },
      );
      upstream.on('error', () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      req.pipe(upstream);
    },
  );
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', done);
  });
  return server;
}

async function register() {
  const credentials = { username: 'mcp-integration', password: PASSWORD };
  const registered = await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    headers: { origin: APP_ORIGIN },
    payload: credentials,
  });
  expect(registered.statusCode).toBe(201);
  const login = await app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    headers: { origin: APP_ORIGIN },
    payload: credentials,
  });
  expect(login.statusCode).toBe(200);
  cookie = login.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  const csrf = login.cookies.find((c) => c.name === 'dream_stream_csrf')!.value;
  headers = { origin: APP_ORIGIN, cookie, 'x-dream-stream-csrf': csrf };
  defaultStreamId = login.json<{ defaultStreamId: string }>().defaultStreamId;
}

let tokenCounter = 0;
async function createTokenResponse(
  scopes: AgentTokenScope[],
): Promise<AgentTokenCreateResponse> {
  tokenCounter += 1;
  const response = await app.inject({
    method: 'POST',
    url: '/v1/account/agent-tokens',
    headers,
    payload: {
      name: `MCP ${tokenCounter}`,
      scopes,
      streamIds: null,
      expiresAt: null,
      password: PASSWORD,
      ...(scopes.includes('delete') ? { deleteAcknowledged: true } : {}),
    },
  });
  expect(response.statusCode).toBe(201);
  return response.json<AgentTokenCreateResponse>();
}

const cleanupTokens: (() => Promise<void>)[] = [];
async function revokeToken(tokenId: string): Promise<void> {
  const response = await app.inject({
    method: 'DELETE',
    url: `/v1/account/agent-tokens/${tokenId}`,
    headers,
    payload: {},
  });
  expect(response.statusCode).toBe(200);
}

async function createToken(scopes: AgentTokenScope[]): Promise<string> {
  return (await createTokenResponse(scopes)).token;
}

/** The SDK client spawns `node dist/index.js` with an explicit environment. */
async function startClient(token: string) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [ENTRY],
    env: {
      DSL_API_ORIGIN: apiOrigin,
      DSL_AGENT_TOKEN: token,
      NODE_EXTRA_CA_CERTS: caPath,
    },
    stderr: 'pipe',
  });
  let output = '';
  transport.stderr?.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8');
  });
  const client = new Client({ name: 'integration-test', version: '0.0.0' });
  await client.connect(transport);
  return { client, stderr: () => output };
}

/** Runs the server process directly for start refusals. */
function runServer(
  env: Record<string, string>,
): Promise<{ code: number | null; stderr: string }> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [ENTRY], {
      env: { PATH: process.env['PATH'] ?? '', ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on(
      'data',
      (chunk: Buffer) => (stderr += chunk.toString('utf8')),
    );
    child.on('error', fail);
    child.on('close', (code) => done({ code, stderr }));
    child.stdin.end();
  });
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
) {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as { type: string; text: string }[];
  return {
    text: content.map((c) => c.text).join('\n'),
    isError: result.isError === true,
  };
}

/** A value from the trusted details line of a tool answer. */
function detail(text: string, key: string): string {
  const match = new RegExp(`"${key}":"([A-Za-z0-9_-]+)"`, 'u').exec(text);
  if (!match) throw new Error(`${key} missing in tool answer`);
  return match[1]!;
}

async function read(streamId: string): Promise<StreamEntriesResponse> {
  const response = await app.inject({
    method: 'GET',
    url: `/v1/streams/${streamId}/entries`,
    headers: { cookie },
  });
  expect(response.statusCode).toBe(200);
  return response.json<StreamEntriesResponse>();
}

async function liveTexts(streamId: string): Promise<string[]> {
  const state = await read(streamId);
  return state.order.map(
    (id) => state.entries.find((e) => e.entryId === id)!.content.text,
  );
}

async function entry(streamId: string, entryId: string) {
  const found = (await read(streamId)).entries.find(
    (e) => e.entryId === entryId,
  );
  if (!found || found.type !== 'item') throw new Error('item missing');
  return found.content;
}

function expectNoSecret(text: string, token: string) {
  expect(text).not.toContain(token);
  expect(text).not.toContain(token.slice('dsl_at_'.length));
}
