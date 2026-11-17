import { describe, expect, it } from 'vitest';
import type { AgentTokenScope, Due } from '@dream-stream/contracts';
import { AgentApi } from '../src/api-client.js';
import { toolsForScopes } from '../src/tools.js';
import { FakeAgentApi, ORIGIN, STREAM } from './fake-api.js';

/**
 * #125 (ADR-32 §4, E5 = A): agents read and set the due date; every tool
 * that rebuilds content carries it unchanged; nothing ever sends `due`
 * unless one is set, so the same build works against a server before #125.
 */

const DAY: Due = { date: '2026-11-17' };
const TIMED: Due = { at: '2026-11-17T13:30:00Z', zone: 'Europe/Berlin' };

function harness(scopes: AgentTokenScope[], legacy = false) {
  const fake = new FakeAgentApi(scopes);
  fake.seed(3);
  fake.legacyWithoutDue = legacy;
  const api = new AgentApi({
    origin: ORIGIN,
    token: fake.token,
    fetch: fake.fetch,
    timeoutMilliseconds: 1_000,
  });
  const tools = toolsForScopes({ api, scopes, log: () => undefined });
  const call = (name: string, args: Record<string, unknown>) => {
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw new Error(`tool ${name} not offered`);
    return tool.run({ streamId: STREAM, ...args });
  };
  const sent = () =>
    fake
      .callsTo('/mutations')
      .map((c) => (c.body as { command: Record<string, unknown> }).command);
  return { fake, call, sent };
}

const ALL: AgentTokenScope[] = ['read', 'create', 'check', 'edit'];

describe('setting a due', () => {
  it('add_entry sends a pure day, or a local time converted to UTC with its zone (default Europe/Berlin)', async () => {
    const h = harness(ALL);
    await h.call('add_entry', { text: 'Tag', dueDate: '2026-11-17' });
    await h.call('add_entry', {
      text: 'Termin',
      dueDate: '2026-11-17',
      dueTime: '14:30',
    });
    await h.call('add_entry', {
      text: 'New York',
      dueDate: '2026-11-17',
      dueTime: '09:30',
      timeZone: 'America/New_York',
    });
    await h.call('add_entry', {
      text: 'Lücke',
      dueDate: '2027-03-28',
      dueTime: '02:30',
    });
    expect(h.sent().map((c) => (c['content'] as { due?: Due }).due)).toEqual([
      DAY,
      TIMED,
      { at: '2026-11-17T14:30:00Z', zone: 'America/New_York' },
      // Nonexistent DST time resolves forward (03:30 CEST).
      { at: '2027-03-28T01:30:00Z', zone: 'Europe/Berlin' },
    ]);
  });

  it('edit_entry sets, changes and removes (clearDue) a due; a due-only change is sent, an equal one is not', async () => {
    const h = harness(ALL);
    const edit = (args: Record<string, unknown>) =>
      h.call('edit_entry', { entryId: 'e0', text: 'Item 0', ...args });
    expect((await edit({ dueDate: '2026-11-17' })).isError).toBe(false);
    expect(h.fake.entries[0]!.due).toEqual(DAY);
    const same = await edit({ dueDate: '2026-11-17' });
    expect(same.text).toContain('Inhalt unverändert');
    expect(
      (await edit({ dueDate: '2026-11-17', dueTime: '14:30' })).isError,
    ).toBe(false);
    expect(h.fake.entries[0]!.due).toEqual(TIMED);
    expect((await edit({ clearDue: true })).isError).toBe(false);
    expect(h.fake.entries[0]!.due).toBeUndefined();
    expect(h.sent()).toHaveLength(3);
  });
});

describe('keeping a due (content is rebuilt field by field)', () => {
  it('set_checked with read sends the read due unchanged', async () => {
    const h = harness(['read', 'check']);
    h.fake.entries[1]!.due = TIMED;
    expect(
      (await h.call('set_checked', { entryId: 'e1', checked: true })).isError,
    ).toBe(false);
    expect(h.sent()[0]).toEqual({
      kind: 'edit',
      entryId: 'e1',
      type: 'item',
      content: { text: 'Item 1', checked: true, due: TIMED },
    });
    expect(h.fake.entries[1]!.due).toEqual(TIMED);
  });

  it('edit_entry of text or checkbox alone keeps the read due', async () => {
    const h = harness(['read', 'edit']);
    h.fake.entries[0]!.due = DAY;
    await h.call('edit_entry', { entryId: 'e0', text: 'Neu' });
    await h.call('edit_entry', { entryId: 'e0', text: 'Neu', checked: true });
    expect(h.fake.entries[0]).toMatchObject({
      text: 'Neu',
      checked: true,
      due: DAY,
    });
  });

  it('get_stream shows the day, or UTC instant, zone and local wall time', async () => {
    const h = harness(['read']);
    h.fake.entries[0]!.due = DAY;
    h.fake.entries[1]!.due = TIMED;
    const answer = await h.call('get_stream', {});
    expect(answer.text).toContain('"due":{"date":"2026-11-17"}');
    expect(answer.text).toContain(
      '"due":{"at":"2026-11-17T13:30:00Z","zone":"Europe/Berlin","localDate":"2026-11-17","localTime":"14:30"}',
    );
  });
});

describe('without read: due intent must be explicit', () => {
  it.each(['edit_entry', 'set_checked'])(
    '%s refuses without dueDate/clearDue and sends nothing',
    async (name) => {
      const h = harness(['edit']);
      const answer = await h.call(name, {
        entryId: 'e0',
        text: 'Item 0',
        checked: true,
        price: null,
      });
      expect(answer.isError).toBe(true);
      expect(answer.text).toContain('Fälligkeit');
      expect(h.sent()).toHaveLength(0);
    },
  );

  it('sends the zone in its canonical spelling (the server accepts no variants)', async () => {
    const h = harness(ALL);
    await h.call('add_entry', {
      text: 'Termin',
      dueDate: '2026-11-17',
      dueTime: '14:30',
      timeZone: 'europe/berlin',
    });
    expect(h.sent()[0]).toMatchObject({ content: { due: TIMED } });
  });

  it('set_checked sends the supplied due so a check-only token can match it', async () => {
    const h = harness(['check']);
    await h.call('set_checked', {
      entryId: 'e0',
      text: 'Item 0',
      checked: true,
      price: null,
      dueDate: '2026-11-17',
      dueTime: '14:30',
      timeZone: 'Europe/Berlin',
    });
    expect(h.sent()[0]).toMatchObject({ content: { due: TIMED } });
  });
});

describe('invalid due arguments send nothing', () => {
  it.each([
    ['dueTime without dueDate', { dueTime: '14:30' }],
    ['timeZone without dueTime', { dueDate: '2026-11-17', timeZone: 'UTC' }],
    ['clearDue with dueDate', { clearDue: true, dueDate: '2026-11-17' }],
    ['30 February', { dueDate: '2026-02-30' }],
    ['year 1999', { dueDate: '1999-12-31' }],
    ['24:00', { dueDate: '2026-11-17', dueTime: '24:00' }],
    [
      'unknown zone',
      { dueDate: '2026-11-17', dueTime: '10:00', timeZone: 'Mars/Base' },
    ],
    [
      'offset instead of a zone',
      { dueDate: '2026-11-17', dueTime: '10:00', timeZone: '+01' },
    ],
    ['malformed date', { dueDate: '17.11.2026' }],
    ['seconds', { dueDate: '2026-11-17', dueTime: '14:30:00' }],
    ['clearDue false', { clearDue: false }],
  ])('%s', async (_name, args) => {
    const h = harness(ALL);
    for (const [tool, base] of [
      ['add_entry', { text: 'Neu' }],
      ['edit_entry', { entryId: 'e0', text: 'Item 0' }],
    ] as const) {
      const answer = await h.call(tool, { ...base, ...args });
      expect(answer.isError).toBe(true);
    }
    expect(h.sent()).toHaveLength(0);
  });

  it('refuses a due on a heading', async () => {
    const h = harness(ALL);
    h.fake.entries[0]!.type = 'heading';
    for (const [tool, args] of [
      ['add_entry', { text: 'Kopf', type: 'heading', dueDate: '2026-11-17' }],
      ['edit_entry', { entryId: 'e0', text: 'Kopf', clearDue: true }],
    ] as const)
      expect((await h.call(tool, args)).text).toContain('Fälligkeit');
    expect(h.sent()).toHaveLength(0);
  });
});

describe('backward compatible with a server before #125', () => {
  it('reads, creates, checks and edits text and price without ever sending due', async () => {
    const h = harness(ALL, true);
    expect((await h.call('get_stream', {})).isError).toBe(false);
    expect((await h.call('add_entry', { text: 'Neu' })).isError).toBe(false);
    expect(
      (await h.call('set_checked', { entryId: 'e0', checked: true })).isError,
    ).toBe(false);
    expect(
      (
        await h.call('edit_entry', {
          entryId: 'e1',
          text: 'Milch',
          price: { amountMinor: 199, currency: 'EUR' },
        })
      ).isError,
    ).toBe(false);
    expect(h.sent()).toHaveLength(3);
    expect(JSON.stringify(h.sent())).not.toContain('due');
  });

  it('reports an explicit due as rejected (400) and writes nothing', async () => {
    const h = harness(ALL, true);
    const answer = await h.call('edit_entry', {
      entryId: 'e0',
      text: 'Item 0',
      dueDate: '2026-11-17',
    });
    expect(answer.isError).toBe(true);
    expect(answer.text).toContain('400');
    expect(h.fake.callsTo('/resolve')).toHaveLength(0);
    expect(h.fake.entries[0]!.due).toBeUndefined();
  });
});
