import { TestBed } from '@angular/core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { ImageOperationStatus } from './image-operation-status';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';

afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
});
it('keeps a composer selection visible and deliberately discardable after losing the initiating view', async () => {
  localStorage.clear();
  URL.createObjectURL = vi.fn(() => 'blob:orphan');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn().mockResolvedValue({
            precondition: 'p1',
            revision: '0',
            orderRevision: '0',
            epoch: 'epoch1',
            orderPrecondition: 'o1',
            entryPreconditions: {},
            order: [],
            entries: [],
          }),
        },
      },
    ],
  });
  const state = TestBed.inject(SessionState);
  state.account.set({
    accountId: 'a',
    defaultStreamId: 's',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  state.streams.set(
    ['s', 'other'].map((streamId) => ({
      streamId,
      name: streamId,
      role: 'owner',
      createdAt: '2030-01-01T00:00:00Z',
      revision: '0',
      orderRevision: '0',
    })),
  );
  await state.select('s');
  const batch = state.imageOperations.stage('s');
  batch.add(new Blob(['photo']));
  state.composerImagesPending.set(true);
  await state.select('other');
  expect(state.composerImagesPending()).toBe(false);
  const fixture = TestBed.createComponent(ImageOperationStatus);
  fixture.autoDetectChanges();
  await fixture.whenStable();
  const host = fixture.nativeElement as HTMLElement;
  expect(host.textContent).toContain('Noch nicht gesendet');
  const discard = [...host.querySelectorAll('button')].find((button) =>
    button.textContent?.includes('Auswahl verwerfen'),
  );
  expect(discard).toBeDefined();
  discard!.click();
  expect(batch.files()).toHaveLength(0);
});
