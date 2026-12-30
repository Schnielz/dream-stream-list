import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';
import { ShareHandoff } from './share-handoff';
import { ShareView } from './share-view';
import { I18n } from './i18n/i18n';

function mount(search: string, streams = 2) {
  history.replaceState(null, '', `/share${search}`);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn().mockResolvedValue({
            precondition: 'p',
            revision: '0',
            orderRevision: '0',
            entries: [],
            order: [],
          }),
        },
      },
    ],
  });
  const session = TestBed.inject(SessionState);
  const share = TestBed.inject(ShareHandoff);
  TestBed.inject(I18n).setLanguage('de');
  session.account.set({
    accountId: 'a',
    defaultStreamId: 'one',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  session.streams.set(
    [
      { streamId: 'one', name: 'Einkauf' },
      { streamId: 'two', name: 'Arbeit' },
    ]
      .slice(0, streams)
      .map((s) => ({
        ...s,
        createdAt: '2030-01-01T00:00:00Z',
        lastActivityAt: '2030-01-01T00:00:00.000Z',
        role: 'owner' as const,
        revision: '0',
        orderRevision: '0',
      })),
  );
  const fixture = TestBed.createComponent(ShareView);
  document.body.append(fixture.nativeElement as HTMLElement);
  return { fixture, share, root: fixture.nativeElement as HTMLElement };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
  // Spec files share one jsdom: a stored share would open the share view
  // in the next file (seen in app.spec.ts).
  sessionStorage.clear();
  document.body.innerHTML = '';
});

describe('ShareView (#216)', () => {
  it('renders shared markup as text only, with a live region and no preselection', async () => {
    const { fixture, root } = mount(
      '?title=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E&url=https%3A%2F%2Fexample.com%2F',
    );
    await fixture.whenStable();
    expect(root.querySelector('img')).toBeNull();
    const textarea = root.querySelector('textarea');
    expect(textarea?.value).toContain('<img src=x onerror=alert(1)>');
    expect(
      root.querySelector('[role="status"][aria-live="polite"]'),
    ).not.toBeNull();
    const boxes = root.querySelectorAll<HTMLInputElement>(
      'input[type="checkbox"]',
    );
    expect([...boxes].map((box) => box.checked)).toEqual([false, false]);
    const save = [...root.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Speichern',
    );
    expect(save?.disabled).toBe(true);
  });

  it('moves focus into the view and never leaves it on <body>', async () => {
    const { fixture, root } = mount('?text=https%3A%2F%2Fexample.com%2F');
    await fixture.whenStable();
    expect(document.activeElement).toBe(root.querySelector('h2'));
  });

  it('lists streams as checkboxes and names the selection next to the buttons (#404)', async () => {
    const { fixture, root } = mount('?text=Hallo');
    await fixture.whenStable();
    const boxes = [
      ...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ];
    expect(boxes.map((box) => box.checked)).toEqual([false, false]);
    const bar = () => root.querySelector('.bar');
    const save = () =>
      root.querySelector<HTMLButtonElement>('.bar button[type="submit"]');
    expect(bar()?.textContent).toContain('Wähle einen Stream');
    expect(save()?.disabled).toBe(true);
    boxes[0]?.click();
    boxes[1]?.click();
    await fixture.whenStable();
    expect(bar()?.querySelector('.selection')?.textContent?.trim()).toBe(
      'Einkauf, Arbeit',
    );
    expect(save()?.disabled).toBe(false);
  });

  it('lets the preselected only stream be unchecked (#404)', async () => {
    const { fixture, root } = mount('?text=Hallo', 1);
    await fixture.whenStable();
    const box = root.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(box?.checked).toBe(true);
    box?.click();
    await fixture.whenStable();
    expect(box?.checked).toBe(false);
    expect(
      root.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled,
    ).toBe(true);
  });

  it('tells friendly that nothing usable was shared', async () => {
    const { fixture, root } = mount('?url=javascript%3Aalert(1)');
    await fixture.whenStable();
    expect(root.textContent).toContain('kein Link und kein Text');
    expect(root.querySelector('textarea')).toBeNull();
    expect(document.activeElement?.textContent?.trim()).toBe('Zur App');
  });

  it('shows the truncation hint for over-long shares', async () => {
    const { fixture, root } = mount(`?text=${'x'.repeat(2_500)}`);
    await fixture.whenStable();
    expect(root.querySelector('.hint')?.textContent).toContain('gekürzt');
    expect(root.querySelector('textarea')?.value.length).toBe(2_000);
  });
});
