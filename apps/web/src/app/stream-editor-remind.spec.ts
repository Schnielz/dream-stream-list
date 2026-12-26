import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { I18n } from './i18n/i18n';
import type {
  AuthResponse,
  Due,
  Entry,
  OnlineCommand,
  Remind,
} from '@dream-stream/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArchivedStreamsState } from './archived-streams-state';
import { DUE_NOW } from './due-clock';
import { deviceTimeZone } from './due-display';
import { OfflineCache } from './offline-cache';
import { PushDevice } from './push-device';
import { ApiFailure, ReadApi, type Stream } from './read-api';
import type { MutationRequest } from './scoped-writes';
import { Reminders } from './reminders';
import { SessionState } from './session-state';
import { StreamEditor } from './stream-editor';

/**
 * #262 (ADR-33 §7): reminder rows in the edit dialog (#271), the save order
 * edit → personal reminder, the bell on the due chip, and that no other
 * path ever sets a reminder.
 */

const account: AuthResponse = {
  accountId: 'a',
  defaultStreamId: 's',
  authenticationGeneration: '1',
  sessionExpiresAt: '2999-01-01T00:00:00Z',
};
const DAY: Due = { date: '2026-11-20' };
const item = (
  entryId: string,
  text: string,
  extras: { due?: Due; remind?: Remind } = {},
): Entry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text, checked: false, ...extras },
});
const stream = (role: 'owner' | 'editor'): Stream => ({
  streamId: 's',
  name: 'Familie',
  createdAt: '2030-01-01T00:00:00Z',
  lastActivityAt: '2030-01-01T00:00:00.000Z',
  role,
  revision: '0',
  orderRevision: '0',
});

class FakeCache extends TransferCacheDouble {
  readImageIndex = vi.fn(() => Promise.resolve(null));
  outboxList = vi.fn(() => Promise.resolve([]));
  noticeList = vi.fn(() => Promise.resolve([]));
  saveEntries = vi.fn(() => Promise.resolve());
  readEntries = vi.fn(() => Promise.resolve(null));
}

class FakeApi {
  entries: Entry[] = [];
  personal: { entryId: string; before: unknown; zone: string }[] = [];
  revision = 1;
  calls: string[] = [];
  personalFails = false;
  sent: OnlineCommand[] = [];
  readonly api = {
    entries: vi.fn(() =>
      Promise.resolve({
        precondition: `p${this.revision}`,
        revision: String(this.revision),
        orderRevision: '1',
        entries: this.entries.map((entry) => structuredClone(entry)),
        order: this.entries.map((entry) => entry.entryId),
      }),
    ),
    linkPreview: vi.fn(() => new Promise(() => undefined)),
    personalReminders: vi.fn(() => {
      this.calls.push('GET personal');
      return Promise.resolve({ reminders: structuredClone(this.personal) });
    }),
    putPersonalReminder: vi.fn(
      (
        _s: string,
        entryId: string,
        body: { before: unknown; zone: string },
      ) => {
        this.calls.push(`PUT ${entryId}`);
        if (this.personalFails) return Promise.reject(new ApiFailure(500));
        this.personal = [
          ...this.personal.filter((p) => p.entryId !== entryId),
          { entryId, ...body },
        ];
        return Promise.resolve({ entryId, ...body });
      },
    ),
    deletePersonalReminder: vi.fn((_s: string, entryId: string) => {
      this.calls.push(`DELETE ${entryId}`);
      this.personal = this.personal.filter((p) => p.entryId !== entryId);
      return Promise.resolve();
    }),
    mutate: vi.fn((_s: string, input: MutationRequest) => {
      this.calls.push('mutate');
      const command = input.command;
      this.sent.push(command);
      if (command.kind === 'edit')
        this.entries = this.entries.map((entry) =>
          entry.entryId === command.entryId
            ? ({ ...entry, content: command.content } as Entry)
            : entry,
        );
      this.revision++;
      return Promise.resolve({
        operationId: input.operationId,
        outcome: 'applied' as const,
        precondition: `p${this.revision}`,
        undo: null,
      });
    }),
  };
}

let now: Date;
let fixture: ComponentFixture<StreamEditor>;
let state: SessionState;
let fake: FakeApi;
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

async function setup(
  entries: Entry[],
  role: 'owner' | 'editor' = 'owner',
  pushStatus: 'hidden' | 'off' | 'on' = 'hidden',
): Promise<HTMLElement> {
  fake = new FakeApi();
  fake.entries = entries;
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: fake.api },
      { provide: OfflineCache, useValue: new FakeCache() },
      { provide: DUE_NOW, useValue: () => now },
    ],
  });
  state = TestBed.inject(SessionState);
  state.account.set(account);
  state.streams.set([stream(role)]);
  await state.select('s');
  TestBed.inject(I18n).setLanguage('de');
  fixture = TestBed.createComponent(StreamEditor);
  fixture.autoDetectChanges();
  await settle();
  // No service worker in unit tests: set the device state directly.
  TestBed.inject(PushDevice).status.set(pushStatus);
  await settle();
  return fixture.nativeElement as HTMLElement;
}

async function editing(entry: Entry, role: 'owner' | 'editor' = 'owner') {
  const host = await setup([entry], role);
  return openEditor(host);
}
async function openEditor(host: HTMLElement) {
  state.beginEdit(state.entries()[0]!);
  await settle();
  const q = <T extends Element>(selector: string) =>
    host.querySelector<T>(selector);
  const row = (kind: 'shared' | 'personal') =>
    q<HTMLElement>(`[data-testid="remind-${kind}"]`);
  const choose = async (kind: 'shared' | 'personal', unit: string) => {
    const select = q<HTMLSelectElement>(`#remind-${kind}-unit`)!;
    select.value = unit;
    select.dispatchEvent(new Event('change'));
    await settle();
  };
  const type = async (kind: 'shared' | 'personal', value: string) => {
    const input = q<HTMLInputElement>(`#remind-${kind}-value`)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle();
  };
  const save = async () => {
    q<HTMLFormElement>('dialog.edit-dialog form.edit-form')!.dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await settle();
  };
  return { host, q, row, choose, type, save };
}

beforeEach(() => {
  localStorage.clear();
  now = new Date('2026-11-10T10:00:00Z');
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: {
      request: (_name: string, callback: () => Promise<unknown>) => callback(),
    },
  });
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});

describe('editor reminder rows', () => {
  for (const kind of ['shared', 'personal'] as const) {
    for (const [unit, expected] of [
      ['days', '1'],
      ['minutes', '15'],
      ['hours', '1'],
    ] as const) {
      it(`${kind}: a real change to ${unit} defaults to ${expected}, replacing a typed value`, async () => {
        const { choose, type, q } = await editing(
          item('e1', 'Arzt', { due: DAY }),
          'editor',
        );
        await choose(kind, 'none');
        await choose(kind, unit);
        expect(q<HTMLInputElement>(`#remind-${kind}-value`)!.value).toBe(
          expected,
        );
        await type(kind, '42');
        await choose(kind, unit === 'days' ? 'hours' : 'days');
        await choose(kind, unit);
        expect(q<HTMLInputElement>(`#remind-${kind}-value`)!.value).toBe(
          expected,
        );
      });
    }

    it(`${kind}: same-unit setters preserve typed values and None → back reapplies the default`, async () => {
      const { choose, type, q } = await editing(
        item('e1', 'Arzt', { due: DAY }),
        'editor',
      );
      await choose(kind, 'minutes');
      for (const typed of ['42', '', 'abc', '0']) {
        await type(kind, typed);
        if (kind === 'shared') state.setRemindUnit('minutes');
        else TestBed.inject(Reminders).setUnit('minutes');
        await settle();
        expect(q<HTMLInputElement>(`#remind-${kind}-value`)!.value).toBe(typed);
      }
      await choose(kind, 'none');
      await choose(kind, 'minutes');
      expect(q<HTMLInputElement>(`#remind-${kind}-value`)!.value).toBe('15');
      expect(fake.sent).toEqual([]);
      expect(fake.api.putPersonalReminder).not.toHaveBeenCalled();
    });

    it(`${kind}: opening a stored reminder preserves its value and zone`, async () => {
      const remind: Remind = {
        before: { value: 37, unit: 'minutes' },
        zone: 'America/Los_Angeles',
      };
      const host = await setup(
        [
          item('e1', 'Arzt', {
            due: DAY,
            ...(kind === 'shared' ? { remind } : {}),
          }),
        ],
        'editor',
      );
      if (kind === 'personal') {
        fake.personal = [{ entryId: 'e1', ...remind }];
        document.dispatchEvent(new Event('visibilitychange'));
        await settle();
      }
      const { q } = await openEditor(host);
      expect(q<HTMLInputElement>(`#remind-${kind}-value`)!.value).toBe('37');
      if (kind === 'shared') {
        state.setRemindUnit('minutes');
        expect(state.draft()?.content).toMatchObject({ remind });
      } else {
        const reminders = TestBed.inject(Reminders);
        reminders.setUnit('minutes');
        expect(reminders.mine().get('e1')).toEqual(remind);
        expect(reminders.pendingChange('e1')).toBeUndefined();
      }
      expect(fake.sent).toEqual([]);
      expect(fake.api.putPersonalReminder).not.toHaveBeenCalled();
    });
  }

  it('is disabled without a due and says so', async () => {
    const { q } = await editing(item('e1', 'Arzt'));
    const fieldset = q<HTMLFieldSetElement>('[data-testid="edit-remind"]')!;
    expect(fieldset.disabled).toBe(true);
    expect(q('[data-testid="remind-needs-due"]')?.textContent).toContain(
      'Erst eine Fälligkeit setzen',
    );
  });

  it('private stream: one row „Erinnerung“ that sets the personal reminder after the edit', async () => {
    const { row, choose, type, save, q } = await editing(
      item('e1', 'Arzt', { due: DAY }),
    );
    expect(row('shared')).toBeNull();
    expect(row('personal')?.textContent).toContain('Erinnerung');
    await choose('personal', 'hours');
    await type('personal', '2');
    expect(
      q('[data-testid="remind-personal-preview"]')?.textContent?.trim(),
    ).toContain('Erinnerung');
    // Only the personal reminder changed: no content write at all.
    await save();
    expect(fake.calls).toEqual(['GET personal', 'PUT e1', 'GET personal']);
    expect(fake.api.putPersonalReminder).toHaveBeenCalledWith('s', 'e1', {
      before: { value: 2, unit: 'hours' },
      zone: deviceTimeZone(),
    });
    expect(state.draft()).toBeNull();
    expect(fake.sent).toEqual([]);
  });

  it('shared stream: two rows; the shared one travels in the content with the device zone, then the personal one', async () => {
    const { row, choose, type, save } = await editing(
      item('e1', 'Arzt', { due: DAY }),
      'editor',
    );
    expect(row('shared')?.textContent).toContain('Für alle Mitglieder');
    expect(row('personal')?.textContent).toContain('Nur für mich');
    await choose('shared', 'days');
    await choose('personal', 'minutes');
    await type('personal', '30');
    await save();
    expect(fake.calls.filter((c) => c !== 'GET personal')).toEqual([
      'mutate',
      'PUT e1',
    ]);
    expect(fake.sent[0]).toMatchObject({
      kind: 'edit',
      content: {
        text: 'Arzt',
        due: DAY,
        remind: { before: { value: 1, unit: 'days' }, zone: deviceTimeZone() },
      },
    });
  });

  it('an unchanged save keeps the stored shared reminder byte for byte (zone included)', async () => {
    const remind: Remind = {
      before: { value: 1, unit: 'days' },
      zone: 'America/Los_Angeles',
    };
    const { save, q } = await editing(
      item('e1', 'Arzt', { due: DAY, remind }),
      'editor',
    );
    const text = q<HTMLTextAreaElement>('textarea')!;
    text.value = 'Arzt anrufen';
    text.dispatchEvent(new Event('input'));
    await settle();
    await save();
    expect(fake.sent[0]).toMatchObject({
      content: { text: 'Arzt anrufen', due: DAY, remind },
    });
  });

  it('removing the due removes the shared reminder visibly', async () => {
    const remind: Remind = {
      before: { value: 1, unit: 'days' },
      zone: 'Europe/Berlin',
    };
    const { host, save, q } = await editing(
      item('e1', 'Arzt', { due: DAY, remind }),
      'editor',
    );
    // #271: the × in the date field („Fälligkeit entfernen“).
    q<HTMLButtonElement>('button[aria-label="Fälligkeit entfernen"]')!.click();
    await settle();
    expect(host.textContent).toContain('Gemeinsame Erinnerung entfernt');
    expect(state.draft()?.content).toEqual({ text: 'Arzt', checked: false });
    await save();
    expect(fake.sent[0]).toMatchObject({
      content: { text: 'Arzt', checked: false },
    });
    expect('remind' in (fake.sent[0] as { content: object }).content).toBe(
      false,
    );
  });

  it('invalid spans show an error, mark the field and save nothing', async () => {
    const { choose, type, save, q } = await editing(
      item('e1', 'Arzt', { due: DAY }),
      'editor',
    );
    await choose('shared', 'hours');
    await type('shared', '0');
    const input = q<HTMLInputElement>('#remind-shared-value')!;
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(q('#remind-shared-error')?.textContent).toContain(
      'Stunden: 1 bis 999',
    );
    await save();
    expect(fake.sent).toEqual([]);
    expect(state.writeMessage()).toContain('Nicht gespeichert');
  });

  it('says when the fire time is already past (no notification afterwards)', async () => {
    now = new Date('2026-11-19T12:00:00Z');
    const { choose, q } = await editing(item('e1', 'Arzt', { due: DAY }));
    await choose('personal', 'days');
    expect(q('[data-testid="remind-personal-preview"]')?.textContent).toContain(
      'liegt in der Vergangenheit',
    );
  });

  it('a failed personal step reopens the editor with the intended value', async () => {
    const host = await setup([item('e1', 'Arzt', { due: DAY })], 'editor');
    fake.personalFails = true;
    const { choose, type, save, q } = await openEditor(host);
    await choose('shared', 'days');
    await choose('personal', 'hours');
    await type('personal', '3');
    await save();
    expect(fake.calls.filter((c) => c !== 'GET personal')).toEqual([
      'mutate',
      'PUT e1',
    ]);
    expect(state.draft()?.kind).toBe('edit');
    expect(state.writeMessage()).toContain(
      'Persönliche Erinnerung nicht gespeichert',
    );
    expect(q<HTMLInputElement>('#remind-personal-value')?.value).toBe('3');
    // #271 review: the page behind the modal dialog is inert, so the reason
    // is shown (and announced) inside the dialog, once, as an alert.
    expect(q('dialog.edit-dialog [role="alert"]')?.textContent?.trim()).toBe(
      'Persönliche Erinnerung nicht gespeichert – erneut versuchen.',
    );
    expect(q('dialog.edit-dialog [role="status"]')?.textContent?.trim()).toBe(
      '',
    );
    // Retrying sends only the personal reminder (content already saved).
    fake.personalFails = false;
    await save();
    expect(fake.calls.filter((c) => c !== 'GET personal')).toEqual([
      'mutate',
      'PUT e1',
      'PUT e1',
    ]);
    expect(state.draft()).toBeNull();
  });

  it('„Keine“ removes the personal reminder', async () => {
    const host = await setup([item('e1', 'Arzt', { due: DAY })]);
    fake.personal = [
      { entryId: 'e1', before: { value: 1, unit: 'hours' }, zone: 'UTC' },
    ];
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    const { choose, save } = await openEditor(host);
    await choose('personal', 'none');
    await save();
    expect(fake.calls).toContain('DELETE e1');
  });

  it('hints when this device gets no notifications', async () => {
    const host = await setup(
      [item('e1', 'Arzt', { due: DAY })],
      'owner',
      'off',
    );
    const { choose, q } = await openEditor(host);
    expect(q('[data-testid="remind-device-off"]')).toBeNull();
    await choose('personal', 'days');
    expect(q('[data-testid="remind-device-off"]')?.textContent).toContain(
      'Auf diesem Gerät sind Benachrichtigungen aus',
    );
  });
});

describe('archived stream in the edit dialog (ADR-40, #284)', () => {
  async function dialog(archived: string[], language: 'de' | 'en' = 'de') {
    const opened = await editing(item('e1', 'Arzt', { due: DAY }), 'editor');
    Object.assign(fake.api, {
      archivedStreams: vi.fn(() => Promise.resolve({ streamIds: archived })),
    });
    const archive = TestBed.inject(ArchivedStreamsState);
    archive.setAccount('a');
    await archive.refresh('a');
    TestBed.inject(I18n).setLanguage(language);
    await settle();
    return opened;
  }
  const hint = '[data-testid="remind-archived"]';

  it('says that no reminders arrive and keeps the fields usable', async () => {
    const { q, host, choose } = await dialog(['s']);
    expect(host.querySelectorAll(hint)).toHaveLength(1);
    expect(q(hint)!.textContent?.trim()).toBe(
      'Archiviert: Du bekommst aus diesem Stream keine Erinnerungen.',
    );
    expect(q(hint)!.classList).toContain('edit-hint');
    expect(q<HTMLFieldSetElement>('.edit-remind')!.disabled).toBe(false);
    await choose('shared', 'days');
    expect(q<HTMLInputElement>('#remind-shared-value')!.value).toBe('1');
  });

  it('has the English text', async () => {
    const { q } = await dialog(['s'], 'en');
    expect(q(hint)!.textContent?.trim()).toBe(
      "Archived: you won't get reminders from this stream.",
    );
  });

  it('shows nothing for a stream that is not archived', async () => {
    const { q } = await dialog(['other']);
    expect(q(hint)).toBeNull();
  });
});

describe('bell on the due chip', () => {
  const bell = (host: HTMLElement, id: string) =>
    host
      .querySelector(`li[data-entry-id="${id}"]`)
      ?.querySelector('[data-testid="reminder-bell"]');
  it('shows for a shared or own personal reminder, with a spoken label', async () => {
    const remind: Remind = {
      before: { value: 1, unit: 'days' },
      zone: 'Europe/Berlin',
    };
    const host = await setup([
      item('shared', 'A', { due: DAY, remind }),
      item('mine', 'B', { due: DAY }),
      item('none', 'C', { due: DAY }),
    ]);
    fake.personal = [
      { entryId: 'mine', before: { value: 1, unit: 'hours' }, zone: 'UTC' },
      {
        entryId: 'shared',
        before: { value: 30, unit: 'minutes' },
        zone: 'UTC',
      },
    ];
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(bell(host, 'shared')?.getAttribute('aria-hidden')).toBe('true');
    expect(bell(host, 'mine')).not.toBeNull();
    expect(bell(host, 'none')).toBeNull();
    const spoken = (id: string) =>
      [
        ...host
          .querySelector(`li[data-entry-id="${id}"] [data-testid="due-badge"]`)!
          .querySelectorAll('.sr-only'),
      ]
        .map((el) => el.textContent)
        .join('');
    expect(spoken('shared')).toContain(
      'Erinnerungen: für alle 1 Tag vorher, für dich 30 Minuten vorher',
    );
    expect(spoken('mine')).toContain('Erinnerung 1 Stunde vorher');
  });

  it('a personal reminder without a due shows no bell (resting)', async () => {
    const host = await setup([item('e1', 'Arzt')]);
    fake.personal = [
      { entryId: 'e1', before: { value: 1, unit: 'hours' }, zone: 'UTC' },
    ];
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(bell(host, 'e1')).toBeFalsy();
  });

  it('a second save while the personal-only save runs sends nothing more (#271)', async () => {
    const host = await setup([item('e1', 'Arzt', { due: DAY })]);
    let release = () => {};
    fake.api.putPersonalReminder.mockImplementationOnce(
      (
        _s: string,
        entryId: string,
        body: { before: unknown; zone: string },
      ) => {
        fake.calls.push(`PUT ${entryId}`);
        return new Promise((resolve) => {
          release = () => resolve({ entryId, ...body });
        });
      },
    );
    const { choose, save, q } = await openEditor(host);
    await choose('personal', 'hours');
    void save();
    await settle();
    expect(fake.calls.filter((c) => c !== 'GET personal')).toEqual(['PUT e1']);
    // Speichern again, Escape, a tap beside the dialog: all ignored.
    await save();
    const dialog = q<HTMLDialogElement>('dialog.edit-dialog')!;
    dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await settle();
    expect(state.draft()?.kind).toBe('edit');
    const buttons = [...dialog.querySelectorAll('button')];
    const named = (name: string) =>
      buttons.find((b) => b.textContent?.trim() === name)!;
    expect(named('Speichern').disabled).toBe(true);
    expect(named('Abbrechen').disabled).toBe(true);
    expect(fake.calls.filter((c) => c !== 'GET personal')).toEqual(['PUT e1']);
    release();
    await settle();
    expect(state.draft()).toBeNull();
    expect(fake.calls.filter((c) => c !== 'GET personal')).toEqual(['PUT e1']);
  });

  it('a private stream without personal reminders says they are unavailable (#271)', async () => {
    const host = await setup([item('e1', 'Arzt', { due: DAY })]);
    fake.api.personalReminders.mockRejectedValue(new ApiFailure(404));
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    const { row, q } = await openEditor(host);
    expect(row('personal')).toBeNull();
    expect(row('shared')).toBeNull();
    expect(q('[data-testid="remind-unavailable"]')?.textContent?.trim()).toBe(
      'Erinnerungen sind gerade nicht verfügbar.',
    );
    expect(q('[data-testid="remind-needs-due"]')).toBeNull();
  });

  it('an older server without personal reminders (404) is no error and hides the personal row', async () => {
    const host = await setup([item('e1', 'Arzt', { due: DAY })], 'editor');
    fake.api.personalReminders.mockRejectedValue(new ApiFailure(404));
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    const { row } = await openEditor(host);
    expect(row('personal')).toBeNull();
    expect(row('shared')).not.toBeNull();
    expect(state.message()).toBe('');
  });
});
