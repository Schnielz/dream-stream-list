import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadApi, type Stream } from './read-api';
import { OfflineCache } from './offline-cache';
import { SessionState } from './session-state';
import { StreamManager } from './stream-manager';
import { StreamNav } from './stream-nav';
import { TransferCacheDouble } from './transfer-cache-double.spec-helper';

const stream = (streamId: string, name: string): Stream => ({
  streamId,
  name,
  createdAt: '2030-01-01T00:00:00Z',
  lastActivityAt: '2030-01-01T00:00:00.000Z',
  role: 'owner',
  revision: '0',
  orderRevision: '0',
});

async function setup(view: 'list' | 'stream') {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn(() =>
            Promise.resolve({
              precondition: 'p',
              revision: '0',
              orderRevision: '0',
              entries: [],
              order: [],
            }),
          ),
          sharing: vi.fn(() => Promise.resolve({ streams: [] })),
        },
      },
      { provide: OfflineCache, useValue: new TransferCacheDouble() },
    ],
  });
  const session = TestBed.inject(SessionState);
  session.account.set({
    accountId: 'a',
    defaultStreamId: 'home',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  session.streams.set([stream('home', 'Filme'), stream('garden', 'Garten')]);
  await session.select('home');
  TestBed.inject(StreamNav).view.set(view);
  const fixture = TestBed.createComponent(StreamManager);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const field = (name: 'rename' | 'create') =>
    host.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  return { fixture, host, session, field, type };
}

// jsdom has no modal dialog; open/close are enough here.
beforeEach(() => {
  const prototype = HTMLDialogElement.prototype;
  if (!('showModal' in prototype))
    Object.assign(prototype, {
      showModal(this: HTMLDialogElement) {
        this.setAttribute('open', '');
      },
      close(this: HTMLDialogElement) {
        this.removeAttribute('open');
      },
    });
  vi.stubGlobal('navigator', { onLine: true });
});
afterEach(() => vi.unstubAllGlobals());

// #380: input that arrives before the next render must meet the final value,
// so no assertion here may wait for a render after `open()`.
describe('StreamManager prefill when the dialog opens', () => {
  it('has the current name in the rename field as soon as open() returns', async () => {
    const t = await setup('stream');
    t.fixture.componentInstance.open();
    expect(t.field('rename')?.value).toBe('Filme');
  });

  it('shows the other stream’s name when reopened for it', async () => {
    const t = await setup('stream');
    t.fixture.componentInstance.open();
    t.type(t.field('rename')!, 'unsaved');
    t.fixture.detectChanges();
    t.host.querySelector<HTMLButtonElement>('button.close')!.click();
    await t.session.select('garden');
    t.fixture.componentInstance.open();
    expect(t.field('rename')?.value).toBe('Garten');
  });

  it('has an empty create field as soon as it is reopened', async () => {
    const t = await setup('list');
    t.fixture.componentInstance.open();
    t.type(t.field('create')!, 'Reisen');
    t.fixture.detectChanges();
    t.host.querySelector<HTMLButtonElement>('button.close')!.click();
    t.fixture.componentInstance.open();
    expect(t.field('create')?.value).toBe('');
  });
});

// ADR-46 (#432): the overview settings belong to „Stream bearbeiten“ only.
describe('StreamManager overview settings', () => {
  const settings = async (view: 'list' | 'stream', role: Stream['role']) => {
    const t = await setup(view);
    t.session.streams.set([{ ...stream('home', 'Filme'), role }]);
    t.fixture.componentInstance.open();
    t.fixture.detectChanges();
    // The defer block loads its chunk first.
    await vi
      .waitFor(() => {
        t.fixture.detectChanges();
        expect(
          t.host.querySelector('app-stream-overview-settings'),
        ).not.toBeNull();
      })
      .catch(() => undefined);
    return t.host.querySelector('app-stream-overview-settings');
  };

  it.each(['owner', 'editor', 'viewer'] as const)(
    'offers them to a %s',
    async (role) => {
      expect(await settings('stream', role)).not.toBeNull();
    },
  );

  it('does not offer them when creating a stream', async () => {
    expect(await settings('list', 'owner')).toBeNull();
  });
});
