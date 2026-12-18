import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed } from '@angular/core/testing';
import type { SharedStream } from '@dream-stream/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  InvitationInbox,
  captureInvitationFromLocation,
  resetCapturedInvitation,
} from './invitation-inbox';
import {
  OfflineCache,
  type OutboxItem,
  type OutboxNotice,
} from './offline-cache';
import { Outbox } from './outbox';
import { ReadApi, type Stream } from './read-api';
import { SessionState } from './session-state';
import { SharedMarker } from './shared-marker';
import { SharingAdmin } from './sharing-admin';
import { SharingState } from './sharing-state';
import { StreamAdmin } from './stream-admin';
import { StreamManager } from './stream-manager';
import { StreamNav } from './stream-nav';
import { I18n } from './i18n/i18n';

/** ADR-30 web unit tests: token handling, markers, roles, lost access. */

const token = `dsl_inv_${'x'.repeat(43)}`;
const auth = (accountId: string) => ({
  accountId,
  defaultStreamId: 'home',
  authenticationGeneration: '1',
  sessionExpiresAt: '2999-01-01T00:00:00Z',
});
const stream = (
  streamId: string,
  name: string,
  role: Stream['role'],
): Stream => ({
  streamId,
  name,
  createdAt: '2030-01-01T00:00:00Z',
  lastActivityAt: '2030-01-01T00:00:00.000Z',
  role,
  revision: '0',
  orderRevision: '0',
});

function setup(api: Record<string, unknown> = {}, cache?: unknown) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn((id: string) =>
            Promise.resolve({
              precondition: `p-${id}`,
              revision: '0',
              orderRevision: '0',
              entries: [],
              order: [],
            }),
          ),
          ...api,
        },
      },
      ...(cache ? [{ provide: OfflineCache, useValue: cache }] : []),
    ],
  });
  TestBed.inject(I18n).setLanguage('de');
}

beforeEach(() => {
  localStorage.clear();
  // #271: the stream manager reads the share state (no share left over).
  sessionStorage.clear();
  resetCapturedInvitation();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: {
      request: (_name: string, ...rest: unknown[]) =>
        (rest.at(-1) as (lock: unknown) => Promise<unknown>)({ name: 'x' }),
    },
  });
});
afterEach(() => {
  TestBed.resetTestingModule();
  resetCapturedInvitation();
  vi.unstubAllGlobals();
});

describe('invitation link token (ADR-30 §2)', () => {
  it('takes the token from the fragment and removes it from the address bar at once', () => {
    const replaceState = vi.fn();
    expect(
      captureInvitationFromLocation(
        { pathname: '/einladung', hash: `#${token}` },
        { replaceState },
      ),
    ).toBe(true);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/');
    setup();
    expect(TestBed.inject(InvitationInbox).token()).toBe(token);
    // Never written to any browser storage.
    expect(JSON.stringify({ ...localStorage })).not.toContain(token);
  });

  it('ignores every other path and leaves the address alone', () => {
    const replaceState = vi.fn();
    expect(
      captureInvitationFromLocation(
        { pathname: '/', hash: `#${token}` },
        { replaceState },
      ),
    ).toBe(false);
    expect(replaceState).not.toHaveBeenCalled();
    setup();
    expect(TestBed.inject(InvitationInbox).token()).toBeNull();
  });

  it('keeps the token through a login, drops it on logout and on an account switch', () => {
    for (const end of ['logout', 'switch'] as const) {
      captureInvitationFromLocation(
        { pathname: '/einladung', hash: `#${token}` },
        { replaceState: vi.fn() },
      );
      setup();
      const session = TestBed.inject(SessionState);
      const inbox = TestBed.inject(InvitationInbox);
      TestBed.tick();
      session.account.set(auth('a'));
      TestBed.tick();
      expect(inbox.token(), end).toBe(token);
      if (end === 'logout') session.account.set(null);
      else session.account.set(auth('b'));
      TestBed.tick();
      expect(inbox.token(), end).toBeNull();
    }
  });
});

describe('shared marker (ADR-30 §6)', () => {
  const shared: SharedStream[] = [
    { streamId: 'own', ownerName: 'anna', members: ['ben', 'carla'] },
    { streamId: 'joined', ownerName: 'dora', members: ['anna'] },
    { streamId: 'single', ownerName: 'anna', members: ['ben'] },
    { streamId: 'links', ownerName: 'anna', members: [], openInvitations: [] },
  ];

  it('names the owner of a joined stream and counts the members of an own one', () => {
    setup();
    const sharing = TestBed.inject(SharingState);
    sharing.streams.set(shared);
    expect(sharing.label(stream('own', 'Einkauf', 'owner'))).toBe(
      'mit 2 Personen geteilt',
    );
    expect(sharing.label(stream('single', 'Einkauf', 'owner'))).toBe(
      'mit 1 Person geteilt',
    );
    expect(sharing.label(stream('joined', 'Garten', 'editor'))).toBe(
      'geteilt von dora',
    );
    expect(sharing.label(stream('links', 'Nur Links', 'owner'))).toBe('');
    expect(sharing.label(stream('private', 'Privat', 'owner'))).toBe('');
  });

  it('renders a decorative icon with a visible text alternative', () => {
    setup();
    TestBed.inject(SharingState).streams.set(shared);
    const fixture = TestBed.createComponent(SharedMarker);
    fixture.componentRef.setInput('stream', stream('joined', 'G', 'editor'));
    fixture.detectChanges();
    const marker = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="shared-marker"]',
    )!;
    expect(marker.textContent?.trim()).toBe('geteilt von dora');
    expect(marker.querySelector('svg')?.getAttribute('aria-hidden')).toBe(
      'true',
    );
    fixture.componentRef.setInput('stream', stream('private', 'P', 'owner'));
    fixture.detectChanges();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="shared-marker"]',
      ),
    ).toBeNull();
  });

  it('drops a sharing answer that arrives after an account switch', async () => {
    let answer!: (value: unknown) => void;
    setup({
      sharing: vi.fn(() => new Promise((resolve) => (answer = resolve))),
    });
    const session = TestBed.inject(SessionState);
    const sharing = TestBed.inject(SharingState);
    session.account.set(auth('a'));
    TestBed.tick();
    const late = sharing.refresh();
    session['clear']();
    session.account.set(auth('b'));
    TestBed.tick();
    answer({ streams: shared });
    await late;
    expect(sharing.streams()).toEqual([]);
  });
});

describe('role-gated stream management (ADR-30 §3)', () => {
  async function manager(role: Stream['role']) {
    setup({ sharing: vi.fn(() => Promise.resolve({ streams: [] })) });
    const session = TestBed.inject(SessionState);
    session.account.set(auth('a'));
    session.streams.set([
      stream('home', 'Standardstream', 'owner'),
      stream('shared', 'Einkauf', role),
    ]);
    await session.select('shared');
    TestBed.inject(StreamNav).view.set('stream');
    TestBed.inject(SharingState).streams.set([
      { streamId: 'shared', ownerName: 'anna', members: ['ben', 'carla'] },
    ]);
    const fixture = TestBed.createComponent(StreamManager);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }
  const buttons = (host: HTMLElement) =>
    [...host.querySelectorAll('button')].map((b) => b.textContent?.trim());

  it('offers no rename or delete to a member', async () => {
    const host = await manager('editor');
    expect(buttons(host)).not.toContain('Umbenennen');
    expect(buttons(host)).not.toContain('Stream löschen …');
    expect(host.querySelector('input[name="rename"]')).toBeNull();
  });

  it('offers rename and delete to the owner and names the members on delete', async () => {
    const host = await manager('owner');
    expect(buttons(host)).toContain('Umbenennen');
    const remove = [...host.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Stream löschen …',
    )!;
    expect(remove).toBeDefined();
    remove.click();
    await Promise.resolve();
    TestBed.tick();
    expect(
      host.querySelector('[data-testid="delete-members"]')?.textContent,
    ).toMatch(
      /wird auch für ben und carla gelöscht\. Sie verlieren\s+sofort den Zugriff/u,
    );
  });
});

describe('#293 stream dialogs', () => {
  beforeEach(() => {
    // jsdom has no modal dialog; open/close are enough here.
    const prototype = HTMLDialogElement.prototype as Partial<
      Pick<HTMLDialogElement, 'showModal' | 'close'>
    > & { open: boolean };
    if (!('showModal' in HTMLDialogElement.prototype))
      prototype.showModal = function (this: { open: boolean }) {
        this.open = true;
      };
    if (!('close' in HTMLDialogElement.prototype))
      prototype.close = function (this: { open: boolean }) {
        this.open = false;
      };
  });
  async function dialog(view: 'list' | 'stream') {
    const fresh = stream('fresh', 'Filme', 'owner');
    const createStream = vi.fn(() => Promise.resolve({ stream: fresh }));
    setup({
      sharing: vi.fn(() => Promise.resolve({ streams: [] })),
      createStream,
    });
    const session = TestBed.inject(SessionState);
    session.account.set(auth('a'));
    session.streams.set([
      stream('home', 'Standardstream', 'owner'),
      stream('garden', 'Garten', 'owner'),
    ]);
    await session.select('garden');
    const nav = TestBed.inject(StreamNav);
    nav.view.set(view);
    const fixture = TestBed.createComponent(StreamManager);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    fixture.componentInstance.open();
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;
    return { host, session, nav, createStream, fixture };
  }
  const labels = (host: HTMLElement) =>
    [...host.querySelectorAll('button')].map((b) => b.textContent?.trim());

  it('„Stream bearbeiten“ offers no way to create another stream', async () => {
    const { host, fixture } = await dialog('stream');
    expect(fixture.componentInstance.title()).toBe('Stream bearbeiten');
    expect(host.querySelector('input[name="create"]')).toBeNull();
    expect(labels(host)).not.toContain('Anlegen');
    expect(host.textContent).not.toContain('Neuer Stream');
  });

  it('labels the delete action „Stream löschen“ and names the stream in the question', async () => {
    const { host, fixture } = await dialog('stream');
    expect(labels(host)).toContain('Stream löschen …');
    expect(host.textContent).not.toMatch(/aktive[nr]? Stream löschen/iu);
    [...host.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Stream löschen …')!
      .click();
    await fixture.whenStable();
    expect(host.querySelector('#delete-question')?.textContent).toMatch(
      /^\s*Stream „Garten“ mit 0 Einträgen\s+wirklich löschen\?/u,
    );
  });

  it('on the list the dialog is titled „Neuer Stream“ (#328) and creating a stream closes it and shows the new stream', async () => {
    const { host, session, nav, createStream, fixture } = await dialog('list');
    expect(fixture.componentInstance.title()).toBe('Neuer Stream');
    const input = host.querySelector<HTMLInputElement>('input[name="create"]')!;
    input.value = 'Filme';
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    host
      .querySelector<HTMLInputElement>('input[name="create"]')!
      .form!.requestSubmit();
    await vi.waitFor(() => expect(createStream).toHaveBeenCalledWith('Filme'));
    await vi.waitFor(() => expect(session.selected()).toBe('fresh'));
    await fixture.whenStable();
    expect(nav.view()).toBe('stream');
    expect(host.querySelector('dialog')?.open).toBe(false);
  });
});

describe('invitation link shown once (ADR-30 §2, review #212 P3-1)', () => {
  const link = {
    streamId: 'shared',
    url: `https://app.example/einladung#${token}`,
    expiresAt: '2030-01-15T00:00:00.000Z',
  };
  async function owner(api: Record<string, unknown> = {}) {
    setup({ sharing: vi.fn(() => Promise.resolve({ streams: [] })), ...api });
    const session = TestBed.inject(SessionState);
    session.account.set(auth('a'));
    session.setConfirmedStreams([
      stream('home', 'Standardstream', 'owner'),
      stream('shared', 'Einkauf', 'owner'),
    ]);
    await session.select('shared');
    TestBed.inject(StreamNav).view.set('stream');
    return { session, admin: TestBed.inject(SharingAdmin) };
  }
  const shownLink = (host: HTMLElement) =>
    host.querySelector<HTMLInputElement>('.created input')?.value ?? null;

  it('drops the link when the stream manager closes and never shows it again', async () => {
    const { admin } = await owner();
    const fixture = TestBed.createComponent(StreamManager);
    const manager = fixture.componentInstance;
    const host = fixture.nativeElement as HTMLElement;
    manager['opened'].set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    admin.created.set(link);
    fixture.detectChanges();
    expect(shownLink(host)).toBe(link.url);
    manager['closed']();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(admin.created()).toBeNull();
    manager['opened'].set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(host.querySelector('app-sharing-section')).not.toBeNull();
    expect(shownLink(host)).toBeNull();
  });

  it('drops the link on logout and on an account switch', async () => {
    const { session, admin } = await owner();
    TestBed.tick();
    admin.created.set(link);
    session['clear']();
    TestBed.tick();
    expect(admin.created()).toBeNull();
    session.account.set(auth('a'));
    TestBed.tick();
    admin.created.set(link);
    session['clear']();
    session.account.set(auth('b'));
    TestBed.tick();
    expect(admin.created()).toBeNull();
  });

  it('does not keep a link whose answer arrives after the dialog closed', async () => {
    let answer!: (value: unknown) => void;
    const { admin } = await owner({
      createInvitation: vi.fn(
        () => new Promise((resolve) => (answer = resolve)),
      ),
    });
    admin.attach();
    const created = admin.createLink('shared');
    admin.detach();
    answer({
      invitation: {
        invitationId: 'inv_example',
        createdAt: '2030-01-01T00:00:00.000Z',
        expiresAt: link.expiresAt,
      },
      token,
    });
    await created;
    expect(admin.created()).toBeNull();
    expect(TestBed.inject(StreamAdmin).message()).toMatch(
      /nicht mehr angezeigt/u,
    );
  });
});

describe('queue on lost access (ADR-30 §7)', () => {
  it('sorts never-sent changes into „Nicht übernommen“ and sent ones into „Ausgang unklar“', async () => {
    const items: OutboxItem[] = [
      {
        seq: 1,
        v: 1,
        accountId: 'a',
        streamId: 'shared',
        createdAt: '2030-01-01T00:00:00Z',
        phase: 'pending',
        kind: 'create',
        command: {
          kind: 'create',
          type: 'item',
          content: { text: 'Milch', checked: false },
        },
      },
      {
        seq: 2,
        v: 1,
        accountId: 'a',
        streamId: 'shared',
        createdAt: '2030-01-01T00:00:00Z',
        phase: 'inflight',
        operationId: 'op-create',
        kind: 'create',
        command: {
          kind: 'create',
          type: 'item',
          content: { text: 'Brot', checked: false },
        },
      },
      {
        seq: 3,
        v: 1,
        accountId: 'a',
        streamId: 'shared',
        createdAt: '2030-01-01T00:00:00Z',
        phase: 'inflight',
        operationId: 'op-check',
        kind: 'check',
        entryId: 'e1',
        text: 'Käse',
        from: false,
        to: true,
      },
    ];
    const notices: OutboxNotice[] = [];
    const cache = {
      ...new TransferCacheDouble(),
      outboxList: vi.fn(() => Promise.resolve([...items])),
      noticeList: vi.fn(() => Promise.resolve([...notices])),
      outboxSwap: vi.fn(
        (
          _a: string,
          seq: number,
          check: (item: OutboxItem | undefined) => boolean,
          _next: OutboxItem | null,
          notice?: OutboxNotice,
        ) => {
          const index = items.findIndex((item) => item.seq === seq);
          if (!check(items[index])) return Promise.resolve(false);
          items.splice(index, 1);
          if (notice) notices.push({ ...notice, id: notices.length + 1 });
          return Promise.resolve(true);
        },
      ),
    };
    setup({}, cache);
    const outbox = TestBed.inject(Outbox);
    await outbox.attach({
      accountId: 'a',
      isCurrent: () => true,
      streamName: () => 'Einkauf',
    });
    await outbox.streamGone('shared');
    expect(items).toEqual([]);
    expect(outbox.notices()).toEqual([
      expect.objectContaining({
        text: 'Milch',
        reason: 'kein Zugriff mehr auf ‚Einkauf‘',
        command: expect.objectContaining({ kind: 'create' }) as unknown,
      }),
      expect.objectContaining({
        text: 'Brot',
        unclear: true,
        reason:
          'Kein Zugriff mehr auf ‚Einkauf‘ – ob die Änderung angekommen ist, lässt sich nicht mehr prüfen',
      }),
      expect.objectContaining({ text: 'Abhaken: Käse', unclear: true }),
    ]);
    // Neither sent change can be added again (duplicate risk).
    expect(outbox.notices()[1]).not.toHaveProperty('command');
    expect(outbox.notices()[2]).not.toHaveProperty('command');
  });
});
