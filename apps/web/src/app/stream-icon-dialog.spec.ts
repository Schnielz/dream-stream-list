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
import { I18n } from './i18n/i18n';

/** Minimal valid PNG header bytes (100×100), real enough for `prepareImage`. */
function pngBytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
  bytes.set(
    [...'IHDR'].map((c) => c.charCodeAt(0)),
    12,
  );
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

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
      imageId?: string | null,
    ) => Promise<unknown>;
    deleteStreamIcon?: (streamId: string) => Promise<unknown>;
    uploadImage?: (
      streamId: string,
      imageId: string,
      blob: Blob,
    ) => Promise<unknown>;
  } = {},
) {
  const putStreamIcon = vi.fn(
    options.putStreamIcon ??
      ((streamId: string, emoji: string | null, color: string) =>
        Promise.resolve({ streamId, emoji, color, imageId: null })),
  );
  const deleteStreamIcon = vi.fn(
    options.deleteStreamIcon ?? (() => Promise.resolve()),
  );
  const uploadImage = vi.fn(
    options.uploadImage ?? (() => Promise.resolve(undefined)),
  );
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: { putStreamIcon, deleteStreamIcon, uploadImage },
      },
      { provide: OfflineCache, useValue: new TransferCacheDouble() },
    ],
  });
  const session = TestBed.inject(SessionState);
  TestBed.inject(I18n).setLanguage('de');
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
  return {
    fixture,
    host,
    session,
    putStreamIcon,
    deleteStreamIcon,
    uploadImage,
  };
}

/** Fires a fake `emoji-click` event the way `emoji-picker` would. */
function fakeEmojiClick(host: HTMLElement, unicode: string | undefined): void {
  const el = host.querySelector('emoji-picker');
  if (!el) throw new Error('emoji-picker not found');
  el.dispatchEvent(new CustomEvent('emoji-click', { detail: { unicode } }));
}

/** #339: the picker is closed behind „Emoji wählen“; opens it and returns the button. */
function emojiButton(host: HTMLElement): HTMLButtonElement {
  const button = [...host.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === 'Emoji wählen',
  );
  if (!button) throw new Error('„Emoji wählen“ button not found');
  return button;
}
function photoButton(host: HTMLElement): HTMLButtonElement {
  const button = [...host.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === 'Foto wählen',
  );
  if (!button) throw new Error('„Foto wählen“ button not found');
  return button;
}
function openPicker(t: ReturnType<typeof setup>): HTMLButtonElement {
  const button = emojiButton(t.host);
  button.click();
  t.fixture.detectChanges();
  return button;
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

  it('shows „Emoji wählen“ and „Foto wählen“; the picker is closed initially (#339)', () => {
    const t = setup();
    t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
    t.fixture.detectChanges();
    expect(t.host.querySelector('emoji-picker')).toBeNull();
    const emoji = emojiButton(t.host);
    expect(emoji.getAttribute('aria-expanded')).toBe('false');
    expect(photoButton(t.host)).toBeTruthy();
    expect(t.host.querySelector('button.remove')).toBeNull();
  });

  it('an emoji-click with a valid unicode sets the preview and shows the round remove button labelled „Emoji entfernen“', () => {
    const t = setup();
    t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
    t.fixture.detectChanges();
    openPicker(t);
    fakeEmojiClick(t.host, '🛒');
    t.fixture.detectChanges();
    expect(t.fixture.componentInstance['previewIcon']().emoji).toBe('🛒');
    const remove = t.host.querySelector('button.remove')!;
    expect(remove).not.toBeNull();
    expect(remove.getAttribute('aria-label')).toBe('Emoji entfernen');
  });

  it('an emoji-click without a usable unicode (custom emoji) is ignored', () => {
    const t = setup();
    t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
    t.fixture.detectChanges();
    openPicker(t);
    fakeEmojiClick(t.host, undefined);
    t.fixture.detectChanges();
    expect(t.fixture.componentInstance['previewIcon']().emoji).toBeNull();
    expect(t.host.querySelector('button.remove')).toBeNull();
  });

  it('the round remove button clears a chosen emoji back to colour-only', () => {
    const t = setup();
    const icon: StreamIcon = {
      streamId: 's1',
      emoji: '🛒',
      color: 'green',
      imageId: null,
    };
    t.fixture.componentInstance.open('s1', 'Einkauf', icon);
    t.fixture.detectChanges();
    expect(t.host.querySelector('button.remove')).not.toBeNull();
    t.host.querySelector<HTMLButtonElement>('button.remove')!.click();
    t.fixture.detectChanges();
    expect(t.fixture.componentInstance['previewIcon']().emoji).toBeNull();
    expect(t.host.querySelector('button.remove')).toBeNull();
    const submit = t.host.querySelector<HTMLButtonElement>(
      'button[type=submit]',
    )!;
    expect(submit.disabled).toBe(false);
  });

  it('old text buttons „Bild entfernen“/„Kein Emoji“ no longer exist as visible-text buttons (#339)', () => {
    const t = setup();
    const icon: StreamIcon = {
      streamId: 's1',
      emoji: '🛒',
      color: 'green',
      imageId: null,
    };
    t.fixture.componentInstance.open('s1', 'Einkauf', icon);
    t.fixture.detectChanges();
    const texts = [...t.host.querySelectorAll('button')].map((b) =>
      b.textContent?.trim(),
    );
    expect(texts).not.toContain('Bild entfernen');
    expect(texts).not.toContain('Kein Emoji');
    expect(t.host.querySelector('.clear-emoji')).toBeNull();
    expect(t.host.querySelector('.remove-image')).toBeNull();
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
    openPicker(t);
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
    openPicker(t);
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
    openPicker(t);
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
    t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
    t.fixture.detectChanges();
    openPicker(t);
    t.session.offlineSince.set('2030-01-01T00:00:00Z');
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
    openPicker(t);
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
    openPicker(t);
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
    openPicker(t);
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
    expect(emojiButton(t.host).disabled).toBe(false);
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

  describe('ADR-38 §7: own icon image (#282 PR 2)', () => {
    let revokeMock: ReturnType<typeof vi.fn<(url: string) => void>>;
    async function choosePhoto(
      t: ReturnType<typeof setup>,
      name = 'photo.png',
    ): Promise<void> {
      const input =
        t.host.querySelector<HTMLInputElement>('input[type="file"]')!;
      const file = new File([pngBytes(100, 100) as BlobPart], name, {
        type: 'image/png',
      });
      Object.defineProperty(input, 'files', {
        configurable: true,
        value: [file],
      });
      input.dispatchEvent(new Event('change'));
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
      t.fixture.detectChanges();
    }

    beforeEach(() => {
      URL.createObjectURL = vi.fn(() => 'blob:preview');
      revokeMock = vi.fn<(url: string) => void>();
      URL.revokeObjectURL = revokeMock;
      vi.stubGlobal(
        'createImageBitmap',
        vi.fn(() =>
          Promise.resolve({ width: 100, height: 100, close: () => {} }),
        ),
      );
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
        drawImage: () => {},
      } as unknown as CanvasRenderingContext2D);
      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
        (callback) => callback(new Blob(['resized'], { type: 'image/webp' })),
      );
      // Keeps `pickerState` from flipping to 'error' while the test awaits
      // the photo-pick pipeline, so `emoji-picker` stays in the DOM.
      vi.stubGlobal(
        'fetch',
        vi.fn(() =>
          Promise.resolve(
            new Response('{}', {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
          ),
        ),
      );
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it('shows a „Foto wählen“ button opening a hidden file input (no capture)', () => {
      const t = setup();
      t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
      t.fixture.detectChanges();
      const button = [...t.host.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Foto wählen'),
      );
      expect(button).toBeTruthy();
      const input =
        t.host.querySelector<HTMLInputElement>('input[type="file"]')!;
      expect(input.hasAttribute('hidden')).toBe(true);
      expect(input.getAttribute('accept')).toBe(
        'image/jpeg,image/png,image/webp',
      );
      expect(input.hasAttribute('capture')).toBe(false);
    });

    it('photo pick shows the preview and clears the chosen emoji', async () => {
      const t = setup();
      t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
      t.fixture.detectChanges();
      openPicker(t);
      fakeEmojiClick(t.host, '🛒');
      t.fixture.detectChanges();
      await choosePhoto(t);
      const img = t.host.querySelector('img');
      expect(img?.getAttribute('src')).toBe('blob:preview');
      expect(t.fixture.componentInstance['previewIcon']().emoji).toBeNull();
      const remove = t.host.querySelector('button.remove')!;
      expect(remove.getAttribute('aria-label')).toBe('Bild entfernen');
    });

    it('picking an emoji afterwards clears the picked photo', async () => {
      const t = setup();
      t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
      t.fixture.detectChanges();
      await choosePhoto(t);
      expect(t.host.querySelector('img')).not.toBeNull();
      openPicker(t);
      fakeEmojiClick(t.host, '🛒');
      t.fixture.detectChanges();
      expect(t.host.querySelector('img')).toBeNull();
      expect(t.fixture.componentInstance['previewIcon']().emoji).toBe('🛒');
    });

    it('Übernehmen with a picked photo calls setImage (not set) with the resized file, busy while uploading', async () => {
      let resolveUpload!: () => void;
      const t = setup({
        uploadImage: () =>
          new Promise((resolve) => {
            resolveUpload = () => resolve(undefined);
          }),
      });
      t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
      t.fixture.detectChanges();
      await choosePhoto(t);
      const submit = t.host.querySelector<HTMLButtonElement>(
        'button[type=submit]',
      )!;
      expect(submit.disabled).toBe(false);
      t.host
        .querySelector<HTMLFormElement>('form')!
        .dispatchEvent(new Event('submit', { cancelable: true }));
      await Promise.resolve();
      t.fixture.detectChanges();
      expect(submit.disabled).toBe(true);
      expect(t.uploadImage).toHaveBeenCalled();
      expect(t.putStreamIcon).not.toHaveBeenCalled();
      resolveUpload();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      t.fixture.detectChanges();
      expect(t.putStreamIcon).toHaveBeenCalledWith(
        's1',
        null,
        'red',
        expect.any(String) as string,
      );
      expect(t.host.querySelector('dialog')!.open).toBe(false);
    });

    it('an upload error keeps the dialog open with the mapped message', async () => {
      const t = setup({
        uploadImage: () =>
          Promise.reject(
            new ApiFailure(413, new Response(null, { status: 413 })),
          ),
      });
      t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
      t.fixture.detectChanges();
      await choosePhoto(t);
      t.host
        .querySelector<HTMLFormElement>('form')!
        .dispatchEvent(new Event('submit', { cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      t.fixture.detectChanges();
      expect(t.host.querySelector('dialog')!.open).toBe(true);
      expect(t.host.querySelector('.notice')).not.toBeNull();
    });

    it('the round remove button is shown only when an image is set (picked or saved)', async () => {
      const t = setup();
      t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
      t.fixture.detectChanges();
      expect(t.host.querySelector('button.remove')).toBeNull();
      await choosePhoto(t);
      expect(t.host.querySelector('button.remove')).not.toBeNull();
      expect(
        t.host.querySelector('button.remove')!.getAttribute('aria-label'),
      ).toBe('Bild entfernen');

      const withImage: StreamIcon = {
        streamId: 's2',
        emoji: null,
        color: 'blue',
        imageId: 'img-1',
      };
      t.fixture.componentInstance.open('s2', 'Garten', withImage);
      t.fixture.detectChanges();
      expect(t.host.querySelector('button.remove')).not.toBeNull();
    });

    it('the round remove button sets back to no image; Übernehmen then calls set (not setImage)', async () => {
      const withImage: StreamIcon = {
        streamId: 's1',
        emoji: null,
        color: 'blue',
        imageId: 'img-1',
      };
      const t = setup();
      t.fixture.componentInstance.open('s1', 'Einkauf', withImage);
      t.fixture.detectChanges();
      t.host.querySelector<HTMLButtonElement>('button.remove')!.click();
      t.fixture.detectChanges();
      expect(t.host.querySelector('button.remove')).toBeNull();
      const submit = t.host.querySelector<HTMLButtonElement>(
        'button[type=submit]',
      )!;
      expect(submit.disabled).toBe(false);
      t.host
        .querySelector<HTMLFormElement>('form')!
        .dispatchEvent(new Event('submit', { cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(t.putStreamIcon).toHaveBeenCalledWith('s1', null, 'blue', null);
      expect(t.uploadImage).not.toHaveBeenCalled();
    });

    it('revokes the preview object URL on close', async () => {
      const t = setup();
      t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
      t.fixture.detectChanges();
      await choosePhoto(t);
      t.fixture.componentInstance['close']();
      expect(revokeMock).toHaveBeenCalledWith('blob:preview');
    });

    it('disables „Foto wählen“ while offline, like „Icon ändern“', () => {
      const t = setup();
      t.session.offlineSince.set('2030-01-01T00:00:00Z');
      t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
      t.fixture.detectChanges();
      const input =
        t.host.querySelector<HTMLInputElement>('input[type="file"]')!;
      expect(input.disabled).toBe(true);
    });
  });

  describe('#339: emoji picker behind a button', () => {
    it('„Emoji wählen“ toggles the picker open/closed with aria-expanded', () => {
      const t = setup();
      t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
      t.fixture.detectChanges();
      const button = openPicker(t);
      expect(button.getAttribute('aria-expanded')).toBe('true');
      expect(t.host.querySelector('emoji-picker')).not.toBeNull();
      button.click();
      t.fixture.detectChanges();
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(t.host.querySelector('emoji-picker')).toBeNull();
    });

    // #388: an unconfigured picker overflows the dialog and loads its data
    // from the library's third-party default.
    it('configures the picker before its module or data have loaded', () => {
      const t = setup();
      openPicker(t);
      t.fixture.detectChanges();
      const el = t.host.querySelector<HTMLElement & { dataSource?: string }>(
        'emoji-picker',
      )!;
      expect(el.dataSource).toBe('/emoji/de/data.json');
      expect(el.style.getPropertyValue('--num-columns')).not.toBe('');
      expect(el.style.getPropertyValue('--category-emoji-padding')).not.toBe(
        '',
      );
    });

    it('choosing an emoji closes the picker and returns focus to „Emoji wählen“', () => {
      const t = setup();
      t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
      t.fixture.detectChanges();
      const button = openPicker(t);
      const focusSpy = vi.spyOn(button, 'focus');
      fakeEmojiClick(t.host, '🛒');
      t.fixture.detectChanges();
      expect(t.host.querySelector('emoji-picker')).toBeNull();
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(focusSpy).toHaveBeenCalled();
    });

    it('an ignored emoji-click (no usable unicode) leaves the picker open', () => {
      const t = setup();
      t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
      t.fixture.detectChanges();
      const button = openPicker(t);
      fakeEmojiClick(t.host, undefined);
      t.fixture.detectChanges();
      expect(t.host.querySelector('emoji-picker')).not.toBeNull();
      expect(button.getAttribute('aria-expanded')).toBe('true');
    });

    it('„Foto wählen“ closes an open picker', () => {
      const t = setup();
      t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
      t.fixture.detectChanges();
      openPicker(t);
      expect(t.host.querySelector('emoji-picker')).not.toBeNull();
      photoButton(t.host).click();
      t.fixture.detectChanges();
      expect(t.host.querySelector('emoji-picker')).toBeNull();
      expect(emojiButton(t.host).getAttribute('aria-expanded')).toBe('false');
    });

    it('closePicker disconnects an active ResizeObserver (#333)', () => {
      const t = setup();
      t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
      t.fixture.detectChanges();
      const disconnect = vi.fn();
      (
        t.fixture.componentInstance as unknown as {
          pickerResize: ResizeObserver;
        }
      ).pickerResize = {
        disconnect,
        observe: vi.fn(),
      } as unknown as ResizeObserver;
      t.fixture.componentInstance['closePicker']();
      expect(disconnect).toHaveBeenCalled();
    });

    it('re-opening the dialog closes a picker left open from a previous stream', () => {
      const t = setup();
      t.fixture.componentInstance.open('s1', 'Einkauf', undefined);
      t.fixture.detectChanges();
      openPicker(t);
      expect(t.host.querySelector('emoji-picker')).not.toBeNull();
      t.fixture.componentInstance.open('s2', 'Garten', undefined);
      t.fixture.detectChanges();
      expect(t.host.querySelector('emoji-picker')).toBeNull();
      expect(emojiButton(t.host).getAttribute('aria-expanded')).toBe('false');
    });
  });
});
