import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { App } from './app';

describe('scroll spike shell', () => {
  it('renders the German CDK risk-spike boundary with 10,000 stable records', async () => {
    await TestBed.configureTestingModule({
      imports: [App],
    }).compileComponents();
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const element: HTMLElement = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('h1')?.textContent).toBe('Dream Stream');
    expect(element.textContent).toContain(
      'Risikospitze für variable Zeilenhöhen – keine Produktfunktionen.',
    );
    expect(
      element
        .querySelector('[data-testid="scroll-spike-viewport"]')
        ?.getAttribute('data-record-count'),
    ).toBe('10000');
  });
});
