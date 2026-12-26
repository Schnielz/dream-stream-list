import { TestBed } from '@angular/core/testing';
import { afterEach, expect, it } from 'vitest';
import { ImageDraftStrip } from './image-draft-strip';

afterEach(() => TestBed.resetTestingModule());

const files = ['one', 'two'].map((id) => ({
  id,
  blob: new Blob([id]),
  preview: 'blob:test',
  phase: 'ready' as const,
}));

async function render() {
  const fixture = TestBed.createComponent(ImageDraftStrip);
  fixture.componentRef.setInput('files', files);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

it('#297: every remove button keeps its name and says which image it removes', async () => {
  const hosts = [await render(), await render()];
  const ids: string[] = [];
  for (const host of hosts) {
    const buttons = [...host.querySelectorAll('button.remove')];
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Bild entfernen',
      'Bild entfernen',
    ]);
    ids.push(...buttons.map((b) => b.getAttribute('aria-describedby') ?? ''));
    expect(
      buttons.map((b) =>
        host
          .querySelector(`[id="${b.getAttribute('aria-describedby')}"]`)
          ?.textContent?.trim(),
      ),
    ).toEqual(['Bild 1 von 2', 'Bild 2 von 2']);
  }
  expect(new Set(ids).size).toBe(4);
});
