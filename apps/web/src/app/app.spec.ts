import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { App } from './app';

describe('bootstrap shell', () => {
  it('renders the project heading and the bootstrap-only boundary', async () => {
    await TestBed.configureTestingModule({
      imports: [App],
    }).compileComponents();
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const element: HTMLElement = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('h1')?.textContent).toBe('Dream Stream');
    expect(element.textContent).toContain(
      'Entwicklungsgrundlage – keine Produktfunktionen.',
    );
  });
});
