import { registerLocaleData } from '@angular/common';
import de from '@angular/common/locales/de';
import { TestBed } from '@angular/core/testing';
import type { Entry } from '@dream-stream/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  StickySectionHeading,
  stickySectionId,
  type SectionRowBox,
} from './sticky-section-heading';

registerLocaleData(de);
const box = (
  id: string,
  top: number,
  bottom: number,
  heading = false,
): SectionRowBox => ({ id, top, bottom, heading });

describe('stickySectionId', () => {
  it('uses the first complete row instead of the clipped previous section', () => {
    const rows = [
      box('a', -80, -40, true),
      box('last-a', 80, 110),
      box('b', 112, 145, true),
      box('first-b', 150, 190),
    ];
    expect(stickySectionId(rows, 100, 300)).toBeNull(); // b is still in its natural place
    expect(
      stickySectionId(
        rows.map((row) => ({
          ...row,
          top: row.top - 35,
          bottom: row.bottom - 35,
        })),
        100,
        300,
      ),
    ).toBe('b');
    expect(stickySectionId(rows, 70, 300)).toBe('a'); // reverse scroll
  });
  it('has no invented heading before the first heading, with no headings or no rows', () => {
    expect(
      stickySectionId(
        [box('lead', 110, 150), box('a', 160, 200, true)],
        100,
        300,
      ),
    ).toBeNull();
    expect(stickySectionId([box('plain', 110, 150)], 100, 300)).toBeNull();
    expect(stickySectionId([], 100, 300)).toBeNull();
    expect(stickySectionId([box('a', 0, 40, true)], 200, 100)).toBeNull();
  });
  it('uses the last consecutive heading and a tall intersecting row when none fits', () => {
    expect(
      stickySectionId(
        [
          box('empty', -80, -40, true),
          box('a', -40, 0, true),
          box('tall', 80, 900),
        ],
        100,
        300,
      ),
    ).toBe('a');
  });
  it('waits until the actual chip has crossed its resting position', () => {
    expect(
      stickySectionId(
        [{ ...box('a', 100, 144, true), chipTop: 109 }, box('i', 150, 190)],
        100,
        300,
      ),
    ).toBeNull();
    expect(
      stickySectionId(
        [{ ...box('a', 98, 142, true), chipTop: 107 }, box('i', 148, 188)],
        100,
        300,
      ),
    ).toBe('a');
  });
});

function view(height = 300) {
  const viewport = document.createElement('div');
  const list = document.createElement('ul');
  viewport.append(list);
  document.body.append(viewport);
  viewport.getBoundingClientRect = () =>
    ({
      top: 100,
      bottom: 100 + height,
      left: 0,
      width: 390,
      height,
    }) as DOMRect;
  const entries: Entry[] = [
    {
      entryId: 'a',
      streamId: 's',
      type: 'heading',
      content: { text: 'Abschnitt a' },
      createdAt: '2026-10-20T08:00:00Z',
    },
    {
      entryId: 'i',
      streamId: 's',
      type: 'item',
      content: { text: 'Eintrag', checked: false },
      createdAt: '2026-10-20T08:00:00Z',
    },
  ];
  const heading = document.createElement('li');
  heading.dataset['entryId'] = 'a';
  const chip = document.createElement('div');
  chip.className = 'heading-content';
  heading.append(chip);
  heading.getBoundingClientRect = chip.getBoundingClientRect = () =>
    ({ top: 20, bottom: 60, height: 40 }) as DOMRect;
  const item = document.createElement('li');
  item.dataset['entryId'] = 'i';
  item.getBoundingClientRect = () =>
    ({ top: 110, bottom: 130, height: 20 }) as DOMRect;
  list.append(heading, item);
  const fixture = TestBed.createComponent(StickySectionHeading);
  fixture.componentRef.setInput('viewport', viewport);
  fixture.componentRef.setInput('entries', entries);
  fixture.componentRef.setInput('sums', new Map());
  return {
    fixture,
    host: fixture.nativeElement as HTMLElement,
    viewport,
    entries,
    chip,
  };
}

describe('StickySectionHeading', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });
  it('clips the floating position to an independently scrolled outer container', async () => {
    const { fixture, host, viewport } = view();
    const outer = document.createElement('main');
    outer.style.overflowY = 'auto';
    outer.getBoundingClientRect = () =>
      ({ top: 200, bottom: 400, height: 200 }) as DOMRect;
    viewport.before(outer);
    outer.append(viewport);
    viewport.querySelector<HTMLElement>(
      'li[data-entry-id="i"]',
    )!.getBoundingClientRect = () =>
      ({ top: 210, bottom: 240, height: 30 }) as DOMRect;
    await fixture.whenStable();
    expect(
      host.querySelector<HTMLElement>('.sticky-section-heading')!.style.top,
    ).toBe('208px');
  });
  it('clips to a shifted and shortened visual viewport', async () => {
    const visual = Object.assign(new EventTarget(), {
      offsetTop: 120,
      height: 160,
    });
    vi.stubGlobal('visualViewport', visual);
    const { fixture, host } = view();
    await fixture.whenStable();
    const overlay = host.querySelector(
      '.sticky-section-heading',
    ) as HTMLElement;
    expect(overlay.style.top).toBe('128px');
    expect(overlay.style.maxHeight).toBe('80px');
  });
  it('does not hide the original chip when the viewport is too short for a companion', async () => {
    const { fixture, host, chip } = view(40);
    await fixture.whenStable();
    expect(host.querySelector('.sticky-section-heading')).toBeNull();
    expect(chip.style.opacity).toBe('');
  });
  it('keeps the original accessible and actionable, with an inert visual companion only', async () => {
    const { fixture, host, chip } = view();
    await fixture.whenStable();
    const overlay = host.querySelector(
      '.sticky-section-heading',
    ) as HTMLElement;
    expect(overlay.textContent).toContain('Abschnitt a');
    expect(overlay.getAttribute('aria-hidden')).toBe('true');
    expect(overlay.hasAttribute('inert')).toBe(true);
    expect(overlay.querySelector('button, a, input, [tabindex]')).toBeNull();
    expect(chip.style.opacity).toBe('0');
    expect(chip.hasAttribute('aria-hidden')).toBe(false);
    fixture.destroy();
    expect(chip.style.opacity).toBe('');
  });
  it('updates renamed headings and sums and removes deleted or switched-out sources', async () => {
    const { fixture, host, entries, chip } = view();
    await fixture.whenStable();
    fixture.componentRef.setInput('entries', [
      { ...entries[0]!, content: { text: 'Neu' } },
      entries[1]!,
    ]);
    fixture.componentRef.setInput(
      'sums',
      new Map([['a', { text: '2,99 €', spoken: '2,99 Euro' }]]),
    );
    await fixture.whenStable();
    expect(host.textContent).toContain('Neu');
    expect(host.textContent).toContain('2,99 €');
    fixture.componentRef.setInput('entries', [entries[1]!]);
    await fixture.whenStable();
    expect(host.querySelector('.sticky-section-heading')).toBeNull();
    expect(chip.style.opacity).toBe('');
    fixture.componentRef.setInput('entries', []);
    await fixture.whenStable();
    expect(host.querySelector('.sticky-section-heading')).toBeNull();
  });
});
