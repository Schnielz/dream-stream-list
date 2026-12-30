import {
  DOCUMENT,
  DestroyRef,
  Injectable,
  inject,
  signal,
} from '@angular/core';
import {
  BACKGROUND_STORAGE_KEY,
  DEFAULT_BACKGROUND,
  parseBackgrounds,
  readStoredBackgrounds,
  storeBackgrounds,
  withBackground,
  type BackgroundChoices,
  type BackgroundId,
} from './background';
import { isStorageArea, safeStorage } from './safe-storage';

/** The device's background choices, also kept in step with other tabs. */
@Injectable({ providedIn: 'root' })
export class BackgroundState {
  private readonly choices = signal<BackgroundChoices>(
    readStoredBackgrounds(safeStorage),
  );

  constructor() {
    const view = inject(DOCUMENT).defaultView;
    if (!view) return;
    const onStorage = (event: StorageEvent) => {
      // key null: the other tab cleared the storage.
      if (event.key !== null && event.key !== BACKGROUND_STORAGE_KEY) return;
      if (event.storageArea && !isStorageArea(event.storageArea, safeStorage))
        return;
      this.choices.set(parseBackgrounds(event.newValue));
    };
    view.addEventListener('storage', onStorage);
    inject(DestroyRef).onDestroy(() =>
      view.removeEventListener('storage', onStorage),
    );
  }

  of(streamId: string): BackgroundId {
    return this.choices().get(streamId) ?? DEFAULT_BACKGROUND;
  }

  select(streamId: string, id: BackgroundId): void {
    this.choices.set(withBackground(this.choices(), streamId, id));
    // Not storable (private mode, quota): the choice holds for this page.
    storeBackgrounds(safeStorage, this.choices());
  }
}
