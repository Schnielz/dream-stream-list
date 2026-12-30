import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  OnlineMutationRequest,
  StreamEntriesResponse,
} from '@dream-stream/contracts';
import { ArchivedStreamsState } from './archived-streams-state';
import { ApiFailure, ReadApi, type Stream } from './read-api';
import { SessionState } from './session-state';
import { SHARE_STORAGE_KEY, ShareHandoff } from './share-handoff';
import { StreamIconState } from './stream-icon-state';
import { StreamNav } from './stream-nav';
import { I18n } from './i18n/i18n';

const page: StreamEntriesResponse = {
  precondition: 'p1',
  revision: '0',
  orderRevision: '0',
  entries: [],
  order: [],
};
const stream = (streamId: string, name: string): Stream => ({
  streamId,
  name,
  createdAt: '2030-01-01T00:00:00Z',
  lastActivityAt: '2030-01-01T00:00:00.000Z',
  role: 'owner',
  revision: '0',
  orderRevision: '0',
});
const account = (accountId: string) => ({
  accountId,
  defaultStreamId: 'one',
  authenticationGeneration: '1',
  sessionExpiresAt: '2999-01-01',
});
const applied = (_stream: string, input: OnlineMutationRequest) =>
  Promise.resolve({
    operationId: input.operationId,
    outcome: 'applied',
    precondition: 'p2',
    undo: null,
  });
const SHARE_URL =
  '/share?title=Kuchen&text=https%3A%2F%2Fexample.com%2Fkuchen&url=';

function setup(
  options: {
    url?: string | null;
    streams?: number;
    loggedIn?: boolean;
    mutate?: ReturnType<typeof vi.fn>;
  } = {},
) {
  if (options.url !== null)
    history.replaceState(null, '', options.url ?? SHARE_URL);
  TestBed.resetTestingModule();
  const mutate = options.mutate ?? vi.fn(applied);
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn().mockResolvedValue(page),
          mutate,
          putStreamIcon: vi.fn(
            (
              streamId: string,
              emoji: string | null,
              color: string,
              imageId: string | null = null,
            ) => Promise.resolve({ streamId, emoji, color, imageId }),
          ),
        },
      },
    ],
  });
  const session = TestBed.inject(SessionState);
  const share = TestBed.inject(ShareHandoff);
  const nav = TestBed.inject(StreamNav);
  TestBed.inject(I18n).setLanguage('de');
  if (options.loggedIn !== false) session.account.set(account('a'));
  session.streams.set(
    [stream('one', 'Einkauf'), stream('two', 'Arbeit')].slice(
      0,
      options.streams ?? 2,
    ),
  );
  TestBed.tick();
  return { session, share, nav, mutate };
}

const ids = (share: ShareHandoff) =>
  share.targets().map((target) => target.streamId);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
  // Spec files share one jsdom: a stored share would open the share view
  // in the next file (seen in app.spec.ts).
  sessionStorage.clear();
});

describe('ADR-40 (#284): archived streams are no share target', () => {
  function archive(session: SessionState, ids: string[]) {
    const state = TestBed.inject(ArchivedStreamsState);
    Object.assign(TestBed.inject(ReadApi), {
      archivedStreams: vi.fn(() => Promise.resolve({ streamIds: ids })),
    });
    state.setAccount(session.account()!.accountId);
    return state.refresh(session.account()!.accountId);
  }

  it('leaves them out, keeps the fallback names and drops an earlier choice', async () => {
    const { session, share } = setup();
    session.streams.set([
      stream('one', 'Einkauf'),
      stream('two', 'Arbeit'),
      stream('three', ''),
    ]);
    share.choose('two');
    expect(ids(share)).toEqual(['two']);
    await archive(session, ['two']);
    expect(share.choices().map((c) => c.label)).toEqual([
      'Einkauf',
      'Stream 3',
    ]);
    expect(ids(share)).toEqual([]);
    expect(share.canConfirm()).toBe(false);
  });

  it('offers every stream when nothing is archived', async () => {
    const { session, share } = setup();
    await archive(session, []);
    expect(share.choices().map((c) => c.streamId)).toEqual(['one', 'two']);
  });
});

describe('ShareHandoff (#216)', () => {
  it('takes over the parameters once and removes them from the address bar', () => {
    const { share } = setup();
    expect(location.pathname + location.search).toBe('/');
    expect(share.state()).toEqual({ kind: 'edit' });
    expect(share.text()).toBe('Kuchen\nhttps://example.com/kuchen');
  });

  it('shows a friendly state for unusable shares and creates nothing', () => {
    const { share, mutate } = setup({
      url: '/share?url=javascript%3Aalert(1)',
    });
    expect(share.state()).toEqual({ kind: 'empty' });
    expect(share.canConfirm()).toBe(false);
    void share.confirm();
    expect(mutate).not.toHaveBeenCalled();
    share.dismiss();
    expect(share.visible()).toBe(false);
    expect(sessionStorage.getItem(SHARE_STORAGE_KEY)).toBeNull();
  });

  it('preselects nothing among several streams, the only one otherwise', async () => {
    const { share, mutate } = setup();
    expect(ids(share)).toEqual([]);
    expect(share.canConfirm()).toBe(false);
    await share.confirm();
    expect(mutate).not.toHaveBeenCalled();
    share.choose('two');
    expect(share.canConfirm()).toBe(true);
    const single = setup({ streams: 1 });
    expect(ids(single.share)).toEqual(['one']);
    expect(single.share.canConfirm()).toBe(true);
  });

  it('carries each choice\u2019s stream icon (ADR-38 \u00a74, shared share-view avatar)', async () => {
    const { share } = setup();
    expect(share.choices().every((choice) => choice.icon === undefined)).toBe(
      true,
    );
    const iconState = TestBed.inject(StreamIconState);
    iconState.setAccount('a');
    await iconState.set('a', 'one', '\ud83d\uded2', 'green');
    expect(share.choices().find((c) => c.streamId === 'one')?.icon).toEqual({
      streamId: 'one',
      emoji: '\ud83d\uded2',
      color: 'green',
      imageId: null,
    });
  });

  it('creates the entry only after confirming, once, and opens the stream', async () => {
    const { share, session, nav, mutate } = setup();
    share.choose('two');
    share.setText('Kuchen backen\nhttps://example.com/kuchen');
    expect(mutate).not.toHaveBeenCalled();
    const first = share.confirm();
    // A second tap while saving must not create a second entry.
    void share.confirm();
    await first;
    expect(mutate).toHaveBeenCalledOnce();
    const [streamId, input] = mutate.mock.calls[0] as [
      string,
      OnlineMutationRequest,
    ];
    expect(streamId).toBe('two');
    expect(input.command).toMatchObject({
      kind: 'create',
      type: 'item',
      content: { text: 'Kuchen backen\nhttps://example.com/kuchen' },
    });
    expect(sessionStorage.getItem(SHARE_STORAGE_KEY)).toBeNull();
    expect(session.draft()).toBeNull();
    expect(share.visible()).toBe(false);
    expect(nav.view()).toBe('stream');
    expect(session.selected()).toBe('two');
  });

  it('keeps the shared content while offline and does not create silently', async () => {
    const { share, session, mutate } = setup({ streams: 1 });
    session.online.set(false);
    TestBed.tick();
    expect(share.blocker()).toContain('Offline');
    expect(share.canConfirm()).toBe(false);
    await share.confirm();
    expect(mutate).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(SHARE_STORAGE_KEY)).not.toBeNull();
    session.online.set(true);
    TestBed.tick();
    expect(share.canConfirm()).toBe(true);
  });

  it('shows an unclear outcome and never sends again by itself', async () => {
    const mutate = vi.fn().mockRejectedValue(new Error('ACK lost'));
    const { share, session } = setup({ streams: 1, mutate });
    await share.confirm();
    expect(mutate).toHaveBeenCalledOnce();
    expect(share.state()).toMatchObject({ kind: 'problem' });
    expect(share.message()).toContain('Ausgang unklar');
    expect(share.message()).not.toContain('Gespeichert');
    expect(session.draft()?.content.text).toContain('example.com/kuchen');
    await share.confirm();
    expect(mutate).toHaveBeenCalledOnce();
  });

  it('keeps the text as a reviewable draft when the server rejects it', async () => {
    const mutate = vi.fn().mockRejectedValue(new ApiFailure(409));
    const { share, session } = setup({ streams: 1, mutate });
    await share.confirm();
    expect(share.state()).toMatchObject({ kind: 'problem' });
    expect(share.message()).toContain('Nicht gespeichert');
    expect(session.draft()).not.toBeNull();
  });

  it('discards a late answer after the session ended (logout, 401)', async () => {
    let release: (() => void) | undefined;
    const mutate = vi.fn(
      (stream: string, input: OnlineMutationRequest) =>
        new Promise((resolve) => {
          release = () => resolve(applied(stream, input));
        }),
    );
    const { share, session } = setup({ streams: 1, mutate });
    const pending = share.confirm();
    await vi.waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(share.state()).toEqual({ kind: 'saving' });
    // The session ends while the request is in flight (a 401 elsewhere).
    expect(session.rejectSession(session.sessionGeneration())).toBe(true);
    TestBed.tick();
    release?.();
    await pending;
    expect(share.state()).toBeNull();
    expect(share.message()).toBe('');
    expect(session.account()).toBeNull();
  });

  it('discards a late answer after an account switch', async () => {
    let release: (() => void) | undefined;
    const mutate = vi.fn(
      (stream: string, input: OnlineMutationRequest) =>
        new Promise((resolve) => {
          release = () => resolve(applied(stream, input));
        }),
    );
    const { share, session } = setup({ streams: 1, mutate });
    const pending = share.confirm();
    await vi.waitFor(() => expect(mutate).toHaveBeenCalled());
    session.account.set(account('b'));
    TestBed.tick();
    expect(share.state()).toBeNull();
    release?.();
    await pending;
    expect(share.state()).toBeNull();
    expect(share.message()).toBe('');
  });

  it('a 401 on the create ends the session and shows no success', async () => {
    const mutate = vi.fn().mockRejectedValue(new ApiFailure(401));
    const { share, session } = setup({ streams: 1, mutate });
    await share.confirm();
    TestBed.tick();
    expect(session.account()).toBeNull();
    expect(share.state()).toBeNull();
    expect(share.message()).not.toContain('Gespeichert');
  });

  it('waits for the login and keeps the content until then', () => {
    const { share, session } = setup({ loggedIn: false });
    expect(share.visible()).toBe(true);
    expect(share.canConfirm()).toBe(false);
    session.account.set(account('a'));
    TestBed.tick();
    expect(share.state()).toEqual({ kind: 'edit' });
    expect(share.text()).toContain('example.com/kuchen');
  });

  it('drops an adopted share on logout, so another account never sees it', () => {
    const { share, session } = setup();
    expect(share.state()).toEqual({ kind: 'edit' });
    session.account.set(null);
    TestBed.tick();
    expect(share.state()).toBeNull();
    expect(share.content()).toBeNull();
    expect(sessionStorage.getItem(SHARE_STORAGE_KEY)).toBeNull();
    session.account.set(account('b'));
    TestBed.tick();
    expect(share.visible()).toBe(false);
    expect(share.text()).toBe('');
  });

  it('drops an adopted share on a direct account switch', () => {
    const { share, session } = setup();
    session.account.set(account('b'));
    TestBed.tick();
    expect(share.visible()).toBe(false);
    expect(sessionStorage.getItem(SHARE_STORAGE_KEY)).toBeNull();
  });

  it('drops a share adopted after login once that account logs out', () => {
    const { share, session } = setup({ loggedIn: false });
    session.account.set(account('a'));
    TestBed.tick();
    expect(share.state()).toEqual({ kind: 'edit' });
    session.account.set(null);
    TestBed.tick();
    session.account.set(account('b'));
    TestBed.tick();
    expect(share.visible()).toBe(false);
    expect(sessionStorage.getItem(SHARE_STORAGE_KEY)).toBeNull();
  });

  it('shows a logged-out share to whichever account logs in', () => {
    const { share, session } = setup({ loggedIn: false });
    session.account.set(account('b'));
    TestBed.tick();
    expect(share.state()).toEqual({ kind: 'edit' });
  });

  it('treats /share/ with a trailing slash like /share', () => {
    const { share } = setup({
      url: '/share/?text=https%3A%2F%2Fexample.com%2Fkuchen',
    });
    expect(location.pathname + location.search).toBe('/');
    expect(share.state()).toEqual({ kind: 'edit' });
  });

  it('survives a reload through sessionStorage until cancelled', () => {
    setup();
    const again = setup({ url: null });
    expect(again.share.state()).toEqual({ kind: 'edit' });
    expect(again.share.text()).toContain('example.com/kuchen');
    again.share.dismiss();
    expect(sessionStorage.getItem(SHARE_STORAGE_KEY)).toBeNull();
    expect(setup({ url: null }).share.visible()).toBe(false);
  });

  it('ignores tampered stored data', () => {
    sessionStorage.setItem(SHARE_STORAGE_KEY, '{"text":42}');
    expect(setup({ url: null }).share.visible()).toBe(false);
    expect(sessionStorage.getItem(SHARE_STORAGE_KEY)).toBeNull();
  });

  it('cancel creates nothing', async () => {
    const { share, mutate } = setup({ streams: 1 });
    share.dismiss();
    await share.confirm();
    expect(mutate).not.toHaveBeenCalled();
    expect(share.visible()).toBe(false);
  });
});

describe('several targets (#404)', () => {
  const posted = (mutate: ReturnType<typeof vi.fn>) =>
    (mutate.mock.calls as [string, OnlineMutationRequest][]).map(([id]) => id);

  it('creates one entry per chosen stream and shows the overview', async () => {
    const { share, nav, mutate } = setup();
    share.choose('one');
    share.choose('two');
    await share.confirm();
    expect(posted(mutate)).toEqual(['one', 'two']);
    expect(share.visible()).toBe(false);
    expect(nav.view()).toBe('list');
    expect(sessionStorage.getItem(SHARE_STORAGE_KEY)).toBeNull();
  });

  it('opens the only chosen stream without a result view', async () => {
    const { share, nav, session } = setup();
    share.choose('two');
    await share.confirm();
    expect(share.visible()).toBe(false);
    expect(nav.view()).toBe('stream');
    expect(session.selected()).toBe('two');
  });

  it('lets a chosen stream be deselected again', async () => {
    const { share, mutate } = setup();
    share.choose('one');
    share.choose('two');
    share.choose('one');
    await share.confirm();
    expect(posted(mutate)).toEqual(['two']);
  });

  it('keeps the share for the missing stream only, so a retry never duplicates', async () => {
    const { share, nav, mutate } = setup();
    const entries = vi.spyOn(TestBed.inject(ReadApi), 'entries');
    let broken = true;
    entries.mockImplementation((id: string) =>
      broken && id === 'two'
        ? Promise.reject(new ApiFailure(500))
        : Promise.resolve(page),
    );
    share.choose('one');
    share.choose('two');
    await share.confirm();
    expect(posted(mutate)).toEqual(['one']);
    expect(share.state()).toEqual({ kind: 'edit' });
    expect(share.message()).toContain('Gespeichert in: Einkauf.');
    expect(share.message()).toContain('Nicht gespeichert in: Arbeit.');
    expect(nav.view()).toBe('list');
    expect(sessionStorage.getItem(SHARE_STORAGE_KEY)).not.toBeNull();
    broken = false;
    await share.confirm();
    expect(posted(mutate)).toEqual(['one', 'two']);
    expect(share.visible()).toBe(false);
  });

  it('stops on a rejected write and names the streams not attempted', async () => {
    const mutate = vi
      .fn(applied)
      .mockImplementationOnce(applied)
      .mockImplementationOnce(() => Promise.reject(new ApiFailure(409)));
    const { share, session, nav } = setup({ mutate });
    session.streams.set([
      stream('one', 'Einkauf'),
      stream('two', 'Arbeit'),
      stream('three', 'Garten'),
    ]);
    share.choose('one');
    share.choose('two');
    share.choose('three');
    const [first, second, third] = share.targets();
    await share.confirm();
    expect(posted(mutate)).toEqual([first?.streamId, second?.streamId]);
    expect(share.state()).toEqual({
      kind: 'problem',
      streamId: second?.streamId,
    });
    expect(share.message()).toContain(`Gespeichert in: ${first?.label}.`);
    expect(share.message()).toContain(`${second?.label}: Nicht gespeichert.`);
    expect(share.message()).toContain(`Noch nicht versucht: ${third?.label}.`);
    expect(nav.view()).toBe('list');
  });

  it('stops silently when the account changes between two targets', async () => {
    let release: (() => void) | undefined;
    const mutate = vi.fn(
      (id: string, input: OnlineMutationRequest) =>
        new Promise((resolve) => {
          release = () => resolve(applied(id, input));
        }),
    );
    const { share, session, nav } = setup({ mutate });
    share.choose('one');
    share.choose('two');
    const pending = share.confirm();
    await vi.waitFor(() => expect(mutate).toHaveBeenCalled());
    session.account.set(account('b'));
    TestBed.tick();
    release?.();
    await pending;
    expect(mutate).toHaveBeenCalledOnce();
    expect(share.state()).toBeNull();
    expect(share.message()).toBe('');
    expect(nav.view()).toBe('list');
  });
});
