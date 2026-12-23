import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18n } from './i18n/i18n';
import { ShareHandoff } from './share-handoff';
import { ShareView } from './share-view';

function mount(options: { empty?: boolean } = {}) {
  const removeImage = vi.fn();
  const share = {
    state: signal({ kind: options.empty ? 'empty' : 'edit' }),
    content: signal({
      images: [
        { id: 'one', url: 'blob:one', blob: new Blob(), type: 'image/png' },
        { id: 'two', url: 'blob:two', blob: new Blob(), type: 'image/png' },
      ],
      truncated: false,
    }),
    text: signal('Kaffee'),
    message: signal(''),
    hints: signal(options.empty ? ['Die Fotos sind zu groß.'] : []),
    choices: signal([]),
    target: signal('one'),
    blocker: signal(''),
    canConfirm: signal(true),
    dismiss: vi.fn(),
    choose: vi.fn(),
    setText: vi.fn(),
    confirm: vi.fn(),
    openTarget: vi.fn(),
    removeImage,
  } as unknown as ShareHandoff;
  TestBed.configureTestingModule({
    providers: [{ provide: ShareHandoff, useValue: share }],
  });
  TestBed.inject(I18n).setLanguage('de');
  const fixture = TestBed.createComponent(ShareView);
  document.body.append(fixture.nativeElement as HTMLElement);
  return { fixture, root: fixture.nativeElement as HTMLElement, removeImage };
}

afterEach(() => {
  TestBed.resetTestingModule();
  document.body.innerHTML = '';
});

describe('ShareView photo shares (#230 phase 3a)', () => {
  it('renders thumbnails, accessible remove buttons, and hints', async () => {
    const { fixture, root, removeImage } = mount();
    await fixture.whenStable();
    const images = root.querySelectorAll('.shared-photos img');
    expect(images).toHaveLength(2);
    expect(images[0]?.getAttribute('alt')).toBe('Geteiltes Foto 1');
    expect(images[1]?.getAttribute('alt')).toBe('Geteiltes Foto 2');
    const remove = root.querySelectorAll<HTMLButtonElement>('button.remove');
    expect(remove).toHaveLength(2);
    expect(remove[0]?.getAttribute('aria-label')).toBe('Bild entfernen');
    remove[0]?.click();
    expect(removeImage).toHaveBeenCalledWith('one');
  });

  it('shows an error hint instead of the generic empty message', async () => {
    const { fixture, root } = mount({ empty: true });
    await fixture.whenStable();
    expect(root.textContent).toContain('Die Fotos sind zu groß.');
    expect(root.textContent).not.toContain('kein Link und kein Text');
  });
});
