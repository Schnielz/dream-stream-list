import { describe, expect, it } from 'vitest';
import type { AgentTokenScope, Due, Remind } from '@dream-stream/contracts';
import { AgentApi } from '../src/api-client.js';
import { toolsForScopes } from '../src/tools.js';
import { FakeAgentApi, ORIGIN, STREAM } from './fake-api.js';

/**
 * #262 (ADR-33 §10): agents set, change and clear the shared reminder and
 * their own personal reminder; every tool that rebuilds content keeps the
 * read reminder field by field; nothing sends `remind` unless one is set.
 */

const DAY: Due = { date: '2026-11-20' };
const BERLIN_DAY: Remind = {
  before: { value: 1, unit: 'days' },
  zone: 'Europe/Berlin',
};
const NOW = Date.parse('2026-11-10T10:00:00Z');

function harness(
  scopes: AgentTokenScope[],
  options: { legacy?: boolean; now?: number } = {},
) {
  const fake = new FakeAgentApi(scopes);
  fake.seed(3);
  fake.legacyWithoutRemind = options.legacy ?? false;
  const api = new AgentApi({
    origin: ORIGIN,
    token: fake.token,
    fetch: fake.fetch,
    timeoutMilliseconds: 1_000,
  });
  const tools = toolsForScopes({
    api,
    scopes,
    log: () => undefined,
    now: () => options.now ?? NOW,
  });
  const call = (name: string, args: Record<string, unknown>) => {
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw new Error(`tool ${name} not offered`);
    return tool.run({ streamId: STREAM, ...args });
  };
  const sent = () =>
    fake
      .callsTo('/mutations')
      .map(
        (c) =>
          (c.body as { command: { content?: Record<string, unknown> } }).command
            .content ?? {},
      );
  return { fake, call, sent, tools };
}

const ALL: AgentTokenScope[] = ['read', 'create', 'check', 'edit'];

describe('shared reminder (content.remind)', () => {
  it('add_entry sets it with timeZone or Europe/Berlin; a reminder without due is refused unsent', async () => {
    const h = harness(ALL);
    const berlin = await h.call('add_entry', {
      text: 'Arzt',
      dueDate: '2026-11-20',
      remindBefore: 1,
      remindUnit: 'days',
    });
    expect(berlin.isError).toBe(false);
    expect(berlin.text).toContain(
      'Erinnerung 1 Tag vorher (für alle) → Do 19.11.2026 09:00 Europe/Berlin (2026-11-19T08:00:00Z)',
    );
    await h.call('add_entry', {
      text: 'LA',
      dueDate: '2026-11-20',
      remindBefore: 0,
      remindUnit: 'minutes',
      timeZone: 'america/los_angeles',
    });
    expect(h.sent().map((c) => c['remind'])).toEqual([
      BERLIN_DAY,
      { before: { value: 0, unit: 'minutes' }, zone: 'America/Los_Angeles' },
    ]);
    for (const args of [
      { remindBefore: 1, remindUnit: 'days' },
      { dueDate: '2026-11-20', remindBefore: 0, remindUnit: 'hours' },
      { dueDate: '2026-11-20', remindBefore: 366, remindUnit: 'days' },
      { dueDate: '2026-11-20', remindBefore: 1 },
      { dueDate: '2026-11-20', remindUnit: 'days' },
      { dueDate: '2026-11-20', timeZone: 'Europe/Berlin' },
      {
        dueDate: '2026-11-20',
        remindBefore: 1,
        remindUnit: 'days',
        timeZone: 'Mars/Base',
      },
      {
        dueDate: '2026-11-20',
        remindBefore: 1,
        remindUnit: 'days',
        clearRemind: true,
      },
    ]) {
      const answer = await h.call('add_entry', { text: 'x', ...args });
      expect(answer.isError, JSON.stringify(args)).toBe(true);
      expect(answer.text).toContain('nichts gesendet');
    }
    expect(h.sent()).toHaveLength(2);
    expect(
      (
        await h.call('add_entry', {
          text: 'Kopf',
          type: 'heading',
          clearRemind: true,
        })
      ).isError,
    ).toBe(true);
  });

  it('edit_entry sets, changes and clears it; clearDue clears both; unchanged sends nothing', async () => {
    const h = harness(ALL);
    const edit = (args: Record<string, unknown>) =>
      h.call('edit_entry', { entryId: 'e0', text: 'Item 0', ...args });
    expect(
      (
        await edit({
          dueDate: '2026-11-20',
          remindBefore: 1,
          remindUnit: 'days',
        })
      ).isError,
    ).toBe(false);
    expect(h.fake.entries[0]!.remind).toEqual(BERLIN_DAY);
    expect(
      (await edit({ remindBefore: 1, remindUnit: 'days' })).text,
    ).toContain('Inhalt unverändert');
    // Same span, other zone: a real change.
    await edit({ remindBefore: 1, remindUnit: 'days', timeZone: 'UTC' });
    expect(h.fake.entries[0]!.remind?.zone).toBe('UTC');
    // A new due keeps the reminder as read.
    await edit({ dueDate: '2026-11-21' });
    expect(h.fake.entries[0]!.remind).toEqual({ ...BERLIN_DAY, zone: 'UTC' });
    await edit({ clearRemind: true });
    expect(h.fake.entries[0]!.remind).toBeUndefined();
    expect(h.fake.entries[0]!.due).toEqual({ date: '2026-11-21' });
    await edit({ remindBefore: 2, remindUnit: 'hours' });
    const cleared = await edit({ clearDue: true });
    expect(cleared.isError).toBe(false);
    expect(h.fake.entries[0]!.due).toBeUndefined();
    expect(h.fake.entries[0]!.remind).toBeUndefined();
    expect(
      (await edit({ clearDue: true, remindBefore: 1, remindUnit: 'days' }))
        .isError,
    ).toBe(true);
    expect(
      (await edit({ remindBefore: 1, remindUnit: 'days' })).text,
    ).toContain('braucht eine Fälligkeit');
  });

  it('keeps the read reminder field by field on text edits and set_checked', async () => {
    const h = harness(ALL);
    const remind: Remind = {
      before: { value: 30, unit: 'minutes' },
      zone: 'America/Los_Angeles',
    };
    Object.assign(h.fake.entries[1]!, { due: DAY, remind });
    await h.call('edit_entry', { entryId: 'e1', text: 'Neu' });
    await h.call('set_checked', { entryId: 'e1', checked: true });
    expect(h.sent()).toEqual([
      { text: 'Neu', checked: false, due: DAY, remind },
      { text: 'Neu', checked: true, due: DAY, remind },
    ]);
  });

  it('without read: edit_entry and set_checked need an explicit reminder', async () => {
    const h = harness(['edit', 'check']);
    const missing = await h.call('edit_entry', {
      entryId: 'e0',
      text: 'Item 0',
      checked: false,
      price: null,
      dueDate: '2026-11-20',
    });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain('Erinnerung explizit');
    const explicit = await h.call('edit_entry', {
      entryId: 'e0',
      text: 'Item 0',
      checked: false,
      price: null,
      dueDate: '2026-11-20',
      remindBefore: 1,
      remindUnit: 'days',
    });
    expect(explicit.isError).toBe(false);
    expect(h.fake.entries[0]!.remind).toEqual(BERLIN_DAY);
    const tick = await h.call('set_checked', {
      entryId: 'e0',
      checked: true,
      text: 'Item 0',
      price: null,
      dueDate: '2026-11-20',
    });
    expect(tick.text).toContain('Erinnerung explizit');
    await h.call('set_checked', {
      entryId: 'e0',
      checked: true,
      text: 'Item 0',
      price: null,
      dueDate: '2026-11-20',
      remindBefore: 1,
      remindUnit: 'days',
    });
    expect(h.sent().at(-1)).toEqual({
      text: 'Item 0',
      checked: true,
      due: DAY,
      remind: BERLIN_DAY,
    });
    // clearDue implies no reminder.
    await h.call('edit_entry', {
      entryId: 'e0',
      text: 'Item 0',
      checked: false,
      price: null,
      clearDue: true,
    });
    expect(h.sent().at(-1)).toEqual({ text: 'Item 0', checked: false });
  });

  it('shows the reminder in get_stream and marks past fire times', async () => {
    const h = harness(ALL, { now: Date.parse('2026-11-19T12:00:00Z') });
    Object.assign(h.fake.entries[0]!, { due: DAY, remind: BERLIN_DAY });
    const answer = await h.call('get_stream', {});
    expect(answer.text).toContain(
      'Erinnerung 1 Tag vorher (für alle) → Do 19.11.2026 09:00 Europe/Berlin (2026-11-19T08:00:00Z) – liegt in der Vergangenheit – keine Benachrichtigung',
    );
  });

  it('is never sent to an older server unless set; setting it there is reported as rejected', async () => {
    const h = harness(ALL, { legacy: true });
    expect(
      (await h.call('add_entry', { text: 'x', dueDate: '2026-11-20' })).isError,
    ).toBe(false);
    expect(
      (await h.call('set_checked', { entryId: 'e0', checked: true })).isError,
    ).toBe(false);
    expect(h.sent().every((c) => !('remind' in c))).toBe(true);
    const rejected = await h.call('add_entry', {
      text: 'y',
      dueDate: '2026-11-20',
      remindBefore: 1,
      remindUnit: 'days',
    });
    expect(rejected.isError).toBe(true);
    expect(rejected.text).toContain('400');
    // get_stream works without personal reminders.
    const read = await h.call('get_stream', {});
    expect(read.isError).toBe(false);
    expect(read.text).not.toContain('nicht lesbar');
  });
});

describe('personal reminders', () => {
  it('set_personal_reminder and clear_personal_reminder need edit and belong to the token owner', async () => {
    expect(harness(['read', 'check']).tools.map((t) => t.name)).not.toContain(
      'set_personal_reminder',
    );
    const h = harness(ALL);
    Object.assign(h.fake.entries[0]!, { due: DAY });
    const set = await h.call('set_personal_reminder', {
      entryId: 'e0',
      remindBefore: 2,
      remindUnit: 'hours',
    });
    expect(set.isError).toBe(false);
    expect(set.text).toContain(
      'Erinnerung 2 Stunden vorher (nur für dich) → Fr 20.11.2026 07:00 Europe/Berlin (2026-11-20T06:00:00Z)',
    );
    expect(h.fake.personal.get('e0')).toEqual({
      before: { value: 2, unit: 'hours' },
      zone: 'Europe/Berlin',
    });
    const read = await h.call('get_stream', {});
    expect(read.text).toContain('personalReminder');
    expect(read.text).toContain('nur für dich');
    // No due: refused by the server.
    const noDue = await h.call('set_personal_reminder', {
      entryId: 'e1',
      remindBefore: 1,
      remindUnit: 'days',
    });
    expect(noDue.isError).toBe(true);
    expect(noDue.text).toContain('requires a due');
    expect(
      (
        await h.call('set_personal_reminder', {
          entryId: 'nope',
          remindBefore: 1,
          remindUnit: 'days',
        })
      ).text,
    ).toContain('Eintrag nicht gefunden');
    expect(
      (
        await h.call('set_personal_reminder', {
          entryId: 'e0',
          remindBefore: 0,
          remindUnit: 'days',
        })
      ).isError,
    ).toBe(true);
    expect(
      (await h.call('clear_personal_reminder', { entryId: 'e0' })).isError,
    ).toBe(false);
    expect(h.fake.personal.size).toBe(0);
  });

  it('reports an older server as not supporting personal reminders', async () => {
    const h = harness(ALL, { legacy: true });
    for (const [name, args] of [
      [
        'set_personal_reminder',
        { entryId: 'e0', remindBefore: 1, remindUnit: 'days' },
      ],
      ['clear_personal_reminder', { entryId: 'e0' }],
    ] as const) {
      const answer = await h.call(name, args);
      expect(answer.isError).toBe(true);
      expect(answer.text).toContain('vom Server nicht unterstützt');
    }
  });
});
