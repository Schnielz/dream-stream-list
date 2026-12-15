import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StreamIcon } from '@dream-stream/contracts';
import { ApiFailure, ReadApi } from './read-api';
import { OfflineCache } from './offline-cache';
import { SessionState } from './session-state';
import {
  StreamIconDialog,
  emojiPickerColumns,
  emojiPickerTab,
} from './stream-icon-dialog';
import { TransferCacheDouble } from './transfer-cache-double.spec-helper';

// #333: the picker's grid and category tabs must fit the dialog's inner
// width (measured: 242 px at a 320 px screen, 282 px at 360, 306 px at 384).
describe('emoji picker fitting (#333)', () => {
  it('fits the column count into the available width', () => {
    for (const width of [242, 282, 306, 334]) {
      const columns = emojiPickerColumns(width);
      expect(columns * 38 + 42).toBeLessThanOrEqual(width);
    }
    expect(emojiPickerColumns(242)).toBe(5);
    expect(emojiPickerColumns(380)).toBe(8);
    expect(emojiPickerColumns(2000)).toBe(9);
    expect(emojiPickerColumns(100)).toBe(5);
  });

  it('fits all category tabs into the available width', () => {
    for (const width of [242, 282, 306, 334]) {
      for (const tabs of [9, 10]) {
        const tab = emojiPickerTab(width, tabs);
        expect(tabs * (tab.size + 2 * tab.padding)).toBeLessThanOrEqual(
          width - 2,
        );
      }
    }
    expect(emojiPickerTab(1000, 9)).toEqual({ size: 22, padding: 8 });
  });
});

function setup(
  options: {
    putStreamIcon?: (
      streamId: string,
      emoji: string | null,
      color: string,
    ) => Promise<unknown>;
    deleteStreamIcon?: (streamId: string) => Promise<unknown>;
  } = {},
) {
  const putStreamIcon = vi.fn(
    options.putStreamIcon ??
      ((streamId: string, emoji: string | null, color: string) =>
        Promise.resolve({ streamId, emoji, color })),
  );
  const deleteStreamIcon = vi.fn(
    options.deleteStreamIcon ?? (() => Promise.resolve()),
  );
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: { putStreamIcon, deleteStreamIcon } },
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
  session.streams.set([]);
  const fixture = TestBed.createComponent(StreamIconDialog);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  return { fixture, host, session, putStreamIcon, deleteStreamIcon };
}

/** Fires a fake `emoji-click` event the way `emoji-picker` would. */
function fakeEmojiClick(host: HTMLElement, unicode: string | undefined): void {
  const el = host.querySelector('emoji-picker');
  if (!el) throw new Error('emoji-picker not found');
  el.dispatchEvent(new CustomEvent('emoji-click', { detail: { unicode } }));
}

beforeEach(() => {
  vi.stubGlobal('navigator', { onLine: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('StreamIconDialog (ADR-38 §4/§5, #327)', () => {
  it('opens with the stream name, no icon pre-filled and no Entfernen button', () => {
    const t = setup();
    t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
    t.fixture.detectChanges();
    expect(t.host.querySelector('h2')!.textContent).toBe('Icon');
    expect(t.host.querySelector('.preview-name')!.textContent).toBe('Einkauf');
    expect(t.host.querySelector('button.danger')).toBeNull();
  });

  it('without a saved icon, the start colour is the id-derived fallback (not a fixed default)', () => {
    const t = setup();
    t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
    t.fixture.detectChanges();
    // defaultStreamIconColor('s1') === 'red' (ADR-38 §5 fixed table).
    expect(
      t.host.querySelector('.swatch.selected')!.getAttribute('aria-label'),
    ).toBe('Rot');
  });

  it('pre-fills a saved icon and shows Entfernen', () => {
    const t = setup();
    const icon: StreamIcon = {
      streamId: 's1',
      emoji: '🛒',
      color: 'green',
      imageId: null,
    };
    t.fixture.componentInstance.open('s1', 'Einkauf', icon);
    t.fixture.detectChanges();
    expect(t.host.querySelector('.preview-name')!.textContent).toBe('Einkauf');
    expect(
      t.host.querySelector('.swatch.selected')!.getAttribute('aria-label'),
    ).toBe('Grün');
    expect(t.host.querySelector('button.danger')).not.toBeNull();
  });

  it('renders the emoji-picker element and no „Kein Emoji“ button without an emoji', () => {
    const t = setup();
    t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
    t.fixture.detectChanges();
    expect(t.host.querySelector('emoji-picker')).not.toBeNull();
    expect(t.host.querySelector('.clear-emoji')).toBeNull();
  });

  it('an emoji-click with a valid unicode sets the preview and shows „Kein Emoji“', () => {
    const t = setup();
    t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
    t.fixture.detectChanges();
    fakeEmojiClick(t.host, '🛒');
    t.fixture.detectChanges();
    expect(t.fixture.componentInstance['previewIcon']().emoji).toBe('🛒');
    expect(t.host.querySelector('.clear-emoji')).not.toBeNull();
  });

  it('an emoji-click without a usable unicode (custom emoji) is ignored', () => {
    const t = setup();
    t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
    t.fixture.detectChanges();
    fakeEmojiClick(t.host, undefined);
    t.fixture.detectChanges();
    expect(t.fixture.componentInstance['previewIcon']().emoji).toBeNull();
    expect(t.host.querySelector('.clear-emoji')).toBeNull();
  });

  it('„Kein Emoji“ clears a chosen emoji back to colour-only', () => {
    const t = setup();
    const icon: StreamIcon = {
      streamId: 's1',
      emoji: '🛒',
      color: 'green',
      imageId: null,
    };
    t.fixture.componentInstance.open('s1', 'Einkauf', icon);
    t.fixture.detectChanges();
    expect(t.host.querySelector('.clear-emoji')).not.toBeNull();
    t.host.querySelector<HTMLButtonElement>('.clear-emoji')!.click();
    t.fixture.detectChanges();
    expect(t.fixture.componentInstance['previewIcon']().emoji).toBeNull();
    expect(t.host.querySelector('.clear-emoji')).toBeNull();
    const submit = t.host.querySelector<HTMLButtonElement>(
      'button[type=submit]',
    )!;
    expect(submit.disabled).toBe(false);
  });

  it('Übernehmen is disabled while nothing changed vs. the saved state', () => {
    const t = setup();
    t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
    t.fixture.detectChanges();
    const submit = t.host.querySelector<HTMLButtonElement>(
      'button[type=submit]',
    )!;
    expect(submit.disabled).toBe(true);
    t.host.querySelectorAll<HTMLButtonElement>('.swatch')[3]!.click();
    t.fixture.detectChanges();
    expect(submit.disabled).toBe(false);
  });

  it('submits emoji and colour via StreamIconState and closes on success', async () => {
    const t = setup();
    t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
    t.fixture.detectChanges();
    fakeEmojiClick(t.host, '🛒');
    t.fixture.detectChanges();
    t.host
      .querySelector<HTMLFormElement>('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(t.putStreamIcon).toHaveBeenCalledWith('s1', '🛒', 'red', null);
    t.fixture.detectChanges();
    expect(t.host.querySelector('dialog')!.open).toBe(false);
  });

  it('removes a saved icon via Entfernen without a confirmation', async () => {
    const t = setup();
    const icon: StreamIcon = {
      streamId: 's1',
      emoji: '🛒',
      color: 'green',
      imageId: null,
    };
    t.fixture.componentInstance.open('s1', 'Einkauf', icon);
    t.fixture.detectChanges();
    t.host.querySelector<HTMLButtonElement>('button.danger')!.click();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(t.deleteStreamIcon).toHaveBeenCalledWith('s1');
    t.fixture.detectChanges();
    expect(t.host.querySelector('dialog')!.open).toBe(false);
  });

  it('shows a short German message on failure and stays open', async () => {
    const t = setup({
      putStreamIcon: () =>
        Promise.reject(
          new ApiFailure(400, new Response(null, { status: 400 })),
        ),
    });
    t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
    t.fixture.detectChanges();
    fakeEmojiClick(t.host, '🛒');
    t.fixture.detectChanges();
    t.host
      .querySelector<HTMLFormElement>('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    t.fixture.detectChanges();
    expect(t.host.querySelector('.notice')!.textContent).toContain(
      'nicht geklappt',
    );
    expect(t.host.querySelector('dialog')!.open).toBe(true);
  });

  it('shows the owner-only message on a 403', async () => {
    const t = setup({
      putStreamIcon: () =>
        Promise.reject(
          new ApiFailure(403, new Response(null, { status: 403 })),
        ),
    });
    t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
    t.fixture.detectChanges();
    fakeEmojiClick(t.host, '🛒');
    t.fixture.detectChanges();
    t.host
      .querySelector<HTMLFormElement>('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    t.fixture.detectChanges();
    expect(t.host.querySelector('.notice')!.textContent).toBe(
      'Nur der Eigentümer kann das Icon ändern.',
    );
  });

  it('disables the picker area while offline', () => {
    const t = setup();
    t.session.offlineSince.set('2030-01-01T00:00:00Z');
    t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
    t.fixture.detectChanges();
    expect(
      t.host.querySelector('.picker-wrap')!.classList.contains('disabled'),
    ).toBe(true);
  });

  it('a picker load failure shows a short German message and keeps colour editing enabled', async () => {
    const original = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );
    const t = setup();
    t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
    t.fixture.detectChanges();
    await vi.waitFor(() => {
      t.fixture.detectChanges();
      expect(t.fixture.componentInstance['pickerState']()).toBe('error');
    });
    t.fixture.detectChanges();
    expect(t.host.querySelector('emoji-picker')).toBeNull();
    expect(t.host.textContent).toContain(
      'Die Emoji-Auswahl ist gerade nicht verfügbar.',
    );
    t.host.querySelectorAll<HTMLButtonElement>('.swatch')[3]!.click();
    t.fixture.detectChanges();
    const submit = t.host.querySelector<HTMLButtonElement>(
      'button[type=submit]',
    )!;
    expect(submit.disabled).toBe(false);
    vi.stubGlobal('fetch', original);
  });

  it('an HTML fallback instead of the emoji data counts as unavailable (#327 review)', async () => {
    const original = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response('<!doctype html>', {
            status: 200,
            headers: { 'content-type': 'text/html' },
          }),
        ),
      ),
    );
    const t = setup();
    t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
    t.fixture.detectChanges();
    await vi.waitFor(() => {
      t.fixture.detectChanges();
      expect(t.fixture.componentInstance['pickerState']()).toBe('error');
    });
    vi.stubGlobal('fetch', original);
  });

  it('ignores a stale response after a stream switch while pending', async () => {
    let resolveFn!: (icon: StreamIcon) => void;
    const t = setup({
      putStreamIcon: (streamId: string, emoji: string | null, color: string) =>
        new Promise((resolve) => {
          resolveFn = () => resolve({ streamId, emoji, color });
        }),
    });
    t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
    t.fixture.detectChanges();
    fakeEmojiClick(t.host, '🛒');
    t.fixture.detectChanges();
    t.host
      .querySelector<HTMLFormElement>('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await Promise.resolve();
    // Account/session changed while the write is still pending.
    t.session.account.set({
      accountId: 'b',
      defaultStreamId: 'home',
      authenticationGeneration: '1',
      sessionExpiresAt: '2999-01-01',
    });
    resolveFn({ streamId: 's1', emoji: '🛒', color: 'blue', imageId: null });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    t.fixture.detectChanges();
    // The dialog must not silently close over the new account's state.
    expect(t.host.querySelector('dialog')!.open).toBe(true);
    // #282 review: reopening after an abandoned write starts enabled.
    t.fixture.componentInstance.open('s2', 'Garten', undefined);
    t.fixture.detectChanges();
    expect(
      t.host.querySelector('.picker-wrap')!.classList.contains('disabled'),
    ).toBe(false);
  });

  it('exposes the colours as a radio group with aria-checked', () => {
    const t = setup();
    t.fixture.componentInstance.open('s1', 'Einkauf', {
      streamId: 's1',
      emoji: null,
      color: 'teal',
      imageId: null,
    });
    t.fixture.detectChanges();
    const radios = t.host.querySelectorAll(
      '[role="radiogroup"] [role="radio"]',
    );
    expect(radios.length).toBe(8);
    const checked = t.host.querySelectorAll(
      '[role="radio"][aria-checked="true"]',
    );
    expect(checked.length).toBe(1);
    expect(checked[0]!.getAttribute('aria-label')).toBe('Türkis');
  });
});
