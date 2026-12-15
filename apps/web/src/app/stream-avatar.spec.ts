import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { StreamIcon } from '@dream-stream/contracts';
import {
  STREAM_ICON_COLORS,
  defaultStreamIconColor,
} from '@dream-stream/contracts';
import { StreamAvatar } from './stream-avatar';
import { STREAM_ICON_PALETTE, contrastRatio } from './stream-icon-palette';

function render(label: string, streamId: string, icon?: StreamIcon) {
  const fixture = TestBed.createComponent(StreamAvatar);
  fixture.componentRef.setInput('label', label);
  fixture.componentRef.setInput('streamId', streamId);
  fixture.componentRef.setInput('icon', icon);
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
});
