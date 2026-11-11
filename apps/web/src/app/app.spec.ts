import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { App } from './app';

describe('product shell', () => {
  it('does not render the diagnostic spike by default', async () => {
    await TestBed.configureTestingModule({
      imports: [App],
    }).compileComponents();
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const element: HTMLElement = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('h1')?.textContent?.trim()).toBe(
      'Dream Stream List',
    );
    expect(element.textContent).not.toContain('Risikospitze');
    expect(
      element.querySelector('[data-testid="scroll-spike-viewport"]'),
    ).toBeNull();
  });
});
