import { TestBed } from '@angular/core/testing';
import type { Entry } from '@dream-stream/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionState } from './session-state';
import {
  DEFAULT_STREAM_FILTER,
  STREAM_FILTER_STORAGE,
  StreamFilterState,
  countHiddenEntries,
  isEntryVisible,
  isStreamFilterActive,
  parseStreamFilter,
  sameStreamFilter,
  serializeStreamFilter,
  streamFilterStorageKey,
} from './stream-filter';

const item = (entryId: string, checked: boolean): Entry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text: entryId, checked },
});
const heading = (entryId: string): Entry => ({
  entryId,
  streamId: 's',
  type: 'heading',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text: entryId },
});
const hideChecked = { showChecked: false } as const;

describe('isEntryVisible (#184)', () => {
  it('shows every entry with the default filter', () => {
    expect(DEFAULT_STREAM_FILTER).toEqual({ showChecked: true });
    expect(
      isEntryVisible(item('a', true), DEFAULT_STREAM_FILTER, { checked: true }),
    ).toBe(true);
    expect(isStreamFilterActive(DEFAULT_STREAM_FILTER)).toBe(false);
  });

  it('hides checked items, keeps open items and headings', () => {
    expect(isStreamFilterActive(hideChecked)).toBe(true);
    expect(
      isEntryVisible(item('a', true), hideChecked, { checked: true }),
    ).toBe(false);
    expect(
      isEntryVisible(item('b', false), hideChecked, { checked: false }),
    ).toBe(true);
    expect(isEntryVisible(heading('h'), hideChecked, { checked: false })).toBe(
      true,
    );
  });

  it('decides by the effective checked state of the context, not the entry', () => {
    // A queued check change (outbox) wins over the stored entry content.
    expect(
      isEntryVisible(item('a', false), hideChecked, { checked: true }),
    ).toBe(false);
    expect(
      isEntryVisible(item('a', true), hideChecked, { checked: false }),
    ).toBe(true);
  });

  it('keeps a pinned entry (open editor) visible', () => {
    expect(
      isEntryVisible(item('a', true), hideChecked, {
        checked: true,
        pinned: true,
      }),
    ).toBe(true);
  });

  it('compares filters by value', () => {
    expect(sameStreamFilter({ showChecked: false }, hideChecked)).toBe(true);
    expect(sameStreamFilter(DEFAULT_STREAM_FILTER, hideChecked)).toBe(false);
  });

  it('counts hidden entries with the same rule', () => {
    const entries = [item('a', true), item('b', false), heading('h')];
    const context = (entry: Entry) => ({
      checked: entry.type === 'item' && entry.content.checked,
    });
    expect(countHiddenEntries(entries, hideChecked, context)).toBe(1);
    expect(countHiddenEntries(entries, DEFAULT_STREAM_FILTER, context)).toBe(0);
  });
});

describe('stream filter persistence format (#184)', () => {
  it('writes versioned JSON', () => {
    expect(JSON.parse(serializeStreamFilter(hideChecked))).toEqual({
      v: 1,
      showChecked: false,
    });
  });

  it('round-trips a stored filter', () => {
    expect(parseStreamFilter(serializeStreamFilter(hideChecked))).toEqual(
      hideChecked,
    );
  });

  it.each([
    ['nothing stored', null],
    ['corrupt JSON', '{v:1,'],
    ['JSON null', 'null'],
    ['an array', '[1]'],
    ['a number', '7'],
    ['an unknown version', '{"v":2,"showChecked":false}'],
    ['a missing version', '{"showChecked":false}'],
  ])('falls back to the default for %s', (_name, raw) => {
    expect(parseStreamFilter(raw)).toEqual(DEFAULT_STREAM_FILTER);
  });

  it('ignores unknown fields and defaults missing or mistyped ones', () => {
    expect(
      parseStreamFilter('{"v":1,"showChecked":false,"labels":["x"]}'),
    ).toEqual({ showChecked: false });
    expect(parseStreamFilter('{"v":1}')).toEqual(DEFAULT_STREAM_FILTER);
    expect(parseStreamFilter('{"v":1,"showChecked":"no"}')).toEqual(
      DEFAULT_STREAM_FILTER,
    );
  });

  it('uses one storage key per account', () => {
    expect(streamFilterStorageKey('a')).not.toBe(streamFilterStorageKey('b'));
    expect(streamFilterStorageKey('a')).toContain('a');
  });
});

describe('StreamFilterState (#184)', () => {
  const account = (accountId: string) => ({
    accountId,
    defaultStreamId: 's',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  function setup(storage?: Storage | null) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers:
        storage === undefined
          ? []
          : [{ provide: STREAM_FILTER_STORAGE, useValue: () => storage }],
    });
    return {
      session: TestBed.inject(SessionState),
      filters: TestBed.inject(StreamFilterState),
    };
  }
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('navigator', {
      onLine: true,
      locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('starts with the default and persists a change per account', () => {
    const { session, filters } = setup();
    session.account.set(account('a'));
    expect(filters.filter()).toEqual(DEFAULT_STREAM_FILTER);
    filters.update({ showChecked: false });
    expect(filters.filter()).toEqual({ showChecked: false });
    expect(
      JSON.parse(localStorage.getItem(streamFilterStorageKey('a'))!),
    ).toEqual({ v: 1, showChecked: false });
  });

  it('restores the stored value after a reload', () => {
    localStorage.setItem(
      streamFilterStorageKey('a'),
      '{"v":1,"showChecked":false}',
    );
    const { session, filters } = setup();
    session.account.set(account('a'));
    expect(filters.filter()).toEqual({ showChecked: false });
  });

  it('never leaks the preference to another account or past logout', () => {
    const { session, filters } = setup();
    session.account.set(account('a'));
    filters.update({ showChecked: false });
    session.account.set(account('b'));
    expect(filters.filter()).toEqual(DEFAULT_STREAM_FILTER);
    filters.update({ showChecked: true });
    session.account.set(null);
    expect(filters.filter()).toEqual(DEFAULT_STREAM_FILTER);
    session.account.set(account('a'));
    expect(filters.filter()).toEqual({ showChecked: false });
    expect(localStorage.getItem(streamFilterStorageKey('b'))).toContain(
      '"showChecked":true',
    );
  });

  it('ignores changes without an account', () => {
    const { filters } = setup();
    filters.update({ showChecked: false });
    expect(filters.filter()).toEqual(DEFAULT_STREAM_FILTER);
    expect(localStorage.length).toBe(0);
  });

  it('keeps working when storage throws (private mode, quota)', () => {
    const broken = {
      getItem: () => {
        throw new DOMException('denied', 'SecurityError');
      },
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    } as unknown as Storage;
    const { session, filters } = setup(broken);
    session.account.set(account('a'));
    expect(filters.filter()).toEqual(DEFAULT_STREAM_FILTER);
    expect(() => filters.update({ showChecked: false })).not.toThrow();
    // The choice still applies for this page session.
    expect(filters.filter()).toEqual({ showChecked: false });
  });

  it('keeps working without any storage', () => {
    const { session, filters } = setup(null);
    session.account.set(account('a'));
    filters.update({ showChecked: false });
    expect(filters.filter()).toEqual({ showChecked: false });
  });
});
