import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StreamAdmin } from './stream-admin';
import { StreamManager } from './stream-manager';
import { StreamNav } from './stream-nav';

// #297: after „Anlegen“ the opener is gone; the focus goes to the new
// stream's title button (rendered by the app shell, faked here).
let title: HTMLButtonElement;
let other: HTMLInputElement;
beforeEach(() => {
  localStorage.clear();
  title = document.createElement('button');
  title.className = 'title-button';
  other = document.createElement('input');
  document.body.append(title, other);
});
afterEach(() => {
  TestBed.resetTestingModule();
  title.remove();
  other.remove();
});

async function create(created: boolean, shown = () => {}) {
  TestBed.configureTestingModule({
    providers: [
      {
        provide: StreamAdmin,
        useValue: {
          create: vi.fn().mockResolvedValue(created),
          message: signal(''),
          pending: signal(false),
          needsRefresh: signal(false),
        },
      },
      {
        provide: StreamNav,
        useValue: {
          view: signal('list'),
          show: vi.fn(shown),
          currentFolderId: () => null,
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(StreamManager);
  fixture.autoDetectChanges();
  await fixture.whenStable();
  await (
    fixture.componentInstance as unknown as {
      create(event: Event): Promise<void>;
    }
  ).create(new Event('submit'));
  await fixture.whenStable();
}

it('#297: focuses the title button of the created stream', async () => {
  await create(true);
  expect(document.activeElement).toBe(title);
});

it('#297: leaves a focus the user already moved elsewhere', async () => {
  await create(true, () => queueMicrotask(() => other.focus()));
  expect(document.activeElement).toBe(other);
});

it('#297: moves no focus when nothing was created', async () => {
  await create(false);
  expect(document.activeElement).toBe(document.body);
});
