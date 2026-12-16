import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { StreamIcon } from '@dream-stream/contracts';
import {
  STREAM_ICON_COLORS,
  defaultStreamIconColor,
} from '@dream-stream/contracts';
import { StreamAvatar } from './stream-avatar';
import { STREAM_ICON_PALETTE, contrastRatio } from './stream-icon-palette';

function render(
  label: string,
  streamId: string,
  icon?: StreamIcon,
  imageUrl?: string | null,
) {
  const fixture = TestBed.createComponent(StreamAvatar);
  fixture.componentRef.setInput('label', label);
  fixture.componentRef.setInput('streamId', streamId);
  fixture.componentRef.setInput('icon', icon);
  if (imageUrl !== undefined)
    fixture.componentRef.setInput('imageUrl', imageUrl);
  fixture.detectChanges();
  const span = (fixture.nativeElement as HTMLElement).querySelector('.avatar')!;
  return { fixture, span };
}

describe('StreamAvatar (ADR-38 §4/§5, #327)', () => {
  it('shows the initial letter on the id-derived fallback colour without an icon', () => {
    const { span } = render('Einkauf', 's1');
    expect(span.getAttribute('aria-hidden')).toBe('true');
    expect(span.textContent).toBe('E');
    expect(span.getAttribute('data-color')).toBe(defaultStreamIconColor('s1'));
    expect(span.classList.contains('has-color')).toBe(true);
    expect(span.classList.contains('emoji')).toBe(false);
  });

  it('shows the initial letter on the colour when only a colour is set', () => {
    const icon: StreamIcon = {
      streamId: 's1',
      emoji: null,
      color: 'teal',
      imageId: null,
    };
    const { span } = render('Einkauf', 's1', icon);
    expect(span.textContent).toBe('E');
    expect(span.getAttribute('data-color')).toBe('teal');
    expect(span.classList.contains('emoji')).toBe(false);
  });

  it('shows the emoji on the colour when an emoji is set', () => {
    const icon: StreamIcon = {
      streamId: 's1',
      emoji: '🛒',
      color: 'green',
      imageId: null,
    };
    const { span } = render('Einkauf', 's1', icon);
    expect(span.textContent).toBe('🛒');
    expect(span.getAttribute('data-color')).toBe('green');
    expect(span.classList.contains('emoji')).toBe(true);
  });

  it('defines all eight palette colours with contrast >= 4.5:1 in both modes', () => {
    expect(Object.keys(STREAM_ICON_PALETTE).sort()).toEqual(
      [...STREAM_ICON_COLORS].sort(),
    );
    for (const color of STREAM_ICON_COLORS) {
      const tone = STREAM_ICON_PALETTE[color];
      expect(contrastRatio(tone.lightBg, tone.lightInk)).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(contrastRatio(tone.darkBg, tone.darkInk)).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });

  it('contrastRatio is symmetric and 1:1 for identical colours', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrastRatio('#abcdef', '#abcdef')).toBeCloseTo(1, 5);
  });

  describe('ADR-38 §7: own icon image (#282 PR 2)', () => {
    const icon: StreamIcon = {
      streamId: 's1',
      emoji: '🛒',
      color: 'green',
      imageId: 'image-1',
    };

    it('shows an <img> over the colour background when imageUrl is set, replacing letter/emoji', () => {
      const { fixture, span } = render('Einkauf', 's1', icon, '/thumb.png');
      const img = (fixture.nativeElement as HTMLElement).querySelector('img')!;
      expect(img).not.toBeNull();
      expect(img.getAttribute('src')).toBe('/thumb.png');
      expect(img.getAttribute('alt')).toBe('');
      expect(img.getAttribute('loading')).toBe('lazy');
      expect(img.getAttribute('decoding')).toBe('async');
      expect(span.getAttribute('data-color')).toBe('green');
      expect(span.textContent?.trim()).toBe('');
    });

    it('falls back to the letter/emoji on the colour when the image fails to load', () => {
      const { fixture } = render('Einkauf', 's1', icon, '/broken.png');
      const img = (fixture.nativeElement as HTMLElement).querySelector('img')!;
      img.dispatchEvent(new Event('error'));
      fixture.detectChanges();
      expect(
        (fixture.nativeElement as HTMLElement).querySelector('img'),
      ).toBeNull();
      const span = (fixture.nativeElement as HTMLElement).querySelector(
        '.avatar',
      )!;
      expect(span.textContent).toBe('🛒');
    });

    it('does not retry a failed URL (no flicker loop) until the imageId/url changes', () => {
      const { fixture } = render('Einkauf', 's1', icon, '/broken.png');
      const img = (fixture.nativeElement as HTMLElement).querySelector('img')!;
      img.dispatchEvent(new Event('error'));
      fixture.detectChanges();
      // Re-setting the SAME imageUrl must not bring the <img> back.
      fixture.componentRef.setInput('imageUrl', '/broken.png');
      fixture.detectChanges();
      expect(
        (fixture.nativeElement as HTMLElement).querySelector('img'),
      ).toBeNull();
      // A new URL (new imageId) resets the failure and tries again.
      fixture.componentRef.setInput('imageUrl', '/new-thumb.png');
      fixture.detectChanges();
      expect(
        (fixture.nativeElement as HTMLElement).querySelector('img'),
      ).not.toBeNull();
    });

    it('without imageUrl, behaviour is unchanged (letter/emoji on colour)', () => {
      const { fixture, span } = render('Einkauf', 's1', icon, null);
      expect(
        (fixture.nativeElement as HTMLElement).querySelector('img'),
      ).toBeNull();
      expect(span.textContent).toBe('🛒');
    });
  });

  describe('#339: round avatar without a colour fringe behind a loaded image', () => {
    const icon: StreamIcon = {
      streamId: 's1',
      emoji: '🛒',
      color: 'green',
      imageId: 'image-1',
    };

    it('does not have has-image before the image fires load', () => {
      const { span } = render('Einkauf', 's1', icon, '/thumb.png');
      expect(span.classList.contains('has-image')).toBe(false);
    });

    it('adds has-image once the <img> fires load (colour hidden behind it)', () => {
      const { fixture, span } = render('Einkauf', 's1', icon, '/thumb.png');
      const img = (fixture.nativeElement as HTMLElement).querySelector('img')!;
      img.dispatchEvent(new Event('load'));
      fixture.detectChanges();
      expect(span.classList.contains('has-image')).toBe(true);
    });

    it('removes has-image on a load error, falling back to the colour', () => {
      const { fixture, span } = render('Einkauf', 's1', icon, '/broken.png');
      const img = (fixture.nativeElement as HTMLElement).querySelector('img')!;
      img.dispatchEvent(new Event('load'));
      fixture.detectChanges();
      expect(span.classList.contains('has-image')).toBe(true);
      img.dispatchEvent(new Event('error'));
      fixture.detectChanges();
      expect(span.classList.contains('has-image')).toBe(false);
      expect(
        (fixture.nativeElement as HTMLElement).querySelector('img'),
      ).toBeNull();
    });

    it('resets has-image while a new imageUrl has not loaded yet', () => {
      const { fixture, span } = render('Einkauf', 's1', icon, '/thumb.png');
      const img = (fixture.nativeElement as HTMLElement).querySelector('img')!;
      img.dispatchEvent(new Event('load'));
      fixture.detectChanges();
      expect(span.classList.contains('has-image')).toBe(true);
      fixture.componentRef.setInput('imageUrl', '/new-thumb.png');
      fixture.detectChanges();
      expect(span.classList.contains('has-image')).toBe(false);
    });
  });
});
