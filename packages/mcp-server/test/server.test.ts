import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentTokenScope } from '@dream-stream/contracts';
import { createDreamStreamServer, StartupError } from '../src/server.js';
import { FakeAgentApi, ORIGIN, STREAM } from './fake-api.js';

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

async function connect(scopes: AgentTokenScope[]) {
  const fake = new FakeAgentApi(scopes);
  fake.seed(2);
  const logs: string[] = [];
  const { server } = await createDreamStreamServer({
    config: { origin: ORIGIN, token: fake.token },
    fetch: fake.fetch,
    log: (message) => logs.push(message),
  });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0.0.0' });
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);
  closers.push(async () => {
    await client.close();
    await server.close();
  });
  return { fake, logs, client };
}

describe('MCP server over the SDK protocol', () => {
  it('asks whoami once and lists only the tools of the token scopes', async () => {
    const { fake, client } = await connect(['create', 'check']);
    expect(fake.calls.map((c) => c.path)).toEqual(['/v1/agent/whoami']);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual([
      'list_streams',
      'add_entry',
      'set_checked',
    ]);
    expect(client.getServerCapabilities()?.tools).toEqual({
      listChanged: false,
    });
    const addEntry = tools.find((t) => t.name === 'add_entry')!;
    expect(addEntry.inputSchema.type).toBe('object');
    expect(addEntry.annotations?.readOnlyHint).toBe(false);
  });

  it('sends entry photos as image parts after the text part (#382)', async () => {
    const { fake, client } = await connect(['read', 'images']);
    fake.images = [
      {
        entryId: 'e0',
        imageId: '00000000-0000-4000-8000-0000000000a1',
        position: 0,
        bytes: new Uint8Array([1, 2, 3]),
      },
    ];
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'get_entry_images');
    expect(tool?.annotations?.readOnlyHint).toBe(true);
    const result = await client.callTool({
      name: 'get_entry_images',
      arguments: { streamId: STREAM, entryId: 'e0' },
    });
    expect(result.content).toEqual([
      { type: 'text', text: expect.stringContaining('1 Bild(er)') as string },
      { type: 'image', data: 'AQID', mimeType: 'image/webp' },
    ]);
  });

  it('annotates reads as read-only and overwriting tools as destructive', async () => {
    const { client } = await connect([
      'read',
      'create',
      'check',
      'edit',
      'delete',
    ]);
    const { tools } = await client.listTools();
    const hints = Object.fromEntries(
      tools.map((t) => [
        t.name,
        [t.annotations?.readOnlyHint, t.annotations?.destructiveHint],
      ]),
    );
    expect(hints).toEqual({
      list_streams: [true, false],
      search: [true, false],
      get_stream: [true, false],
      add_entry: [false, false],
      set_checked: [false, false],
      edit_entry: [false, true],
      move_entry: [false, false],
      delete_entry: [false, true],
      restore_entry: [false, false],
      set_personal_reminder: [false, false],
      clear_personal_reminder: [false, true],
    });
  });

  it('runs a tool and refuses tools outside the scopes', async () => {
    const { fake, client } = await connect(['read']);
    const listed = await client.callTool({
      name: 'list_streams',
      arguments: {},
    });
    expect(listed.isError).toBeUndefined();
    expect(JSON.stringify(listed.content)).toContain(STREAM);
    const refused = await client.callTool({
      name: 'add_entry',
      arguments: { streamId: STREAM, text: 'x' },
    });
    expect(refused.isError).toBe(true);
    expect(fake.callsTo('/mutations')).toHaveLength(0);
  });

  it('diagnostics name the token ID and scopes but never the token', async () => {
    const { fake, logs, client } = await connect(['read', 'create']);
    fake.failNext('mutate', 'network-after');
    await client.callTool({
      name: 'add_entry',
      arguments: { streamId: STREAM, text: 'Geheimer Eintrag' },
    });
    const all = logs.join('\n');
    expect(all).toContain('tok_fake');
    expect(all).toContain('resolve');
    expect(all).not.toContain(fake.token);
    expect(all).not.toContain(fake.token.slice('dsl_at_'.length));
    expect(all).not.toContain('Geheimer Eintrag');
  });

  it.each([
    ['unauthenticated', 'Token ungültig oder widerrufen'],
    ['network-before', 'whoami nicht erreichbar (network)'],
  ] as const)(
    'refuses to start when whoami fails: %s',
    async (failure, message) => {
      const fake = new FakeAgentApi(['read']);
      fake.failNext('read', failure);
      const start = createDreamStreamServer({
        config: { origin: ORIGIN, token: fake.token },
        fetch: fake.fetch,
        log: () => undefined,
      });
      await expect(start).rejects.toBeInstanceOf(StartupError);
      await expect(start).rejects.toThrow(message);
      await start.catch((error: Error) => {
        expect(error.message).not.toContain(fake.token);
      });
    },
  );
});
