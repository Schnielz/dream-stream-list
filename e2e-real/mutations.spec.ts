import type {
  StreamsListResponse,
  StreamEntriesResponse,
  OnlineMutationRequest,
} from '@dream-stream/contracts';
import { expect, test, type Page, type Locator } from '@playwright/test';
import { openStreamEditor } from './helpers/stream-editor.js';
import { reloadAndWaitComposerIdle } from './sync.js';
import { openOnlyStream } from './open.js';
import { composerAction } from './composer.js';
// The app writes over `scoped-mutations` (ADR-30 Phase 2) and only
// falls back to `mutations` against an older server; both are writes.
const MUTATIONS = /\/v1\/streams\/[^/]+\/(?:scoped-)?mutations$/u;
async function enter(page: Page, username: string) {
  await page.goto('/');
  await page.getByLabel('Benutzername').fill(username);
  await page.getByLabel('Passwort').fill('test password');
  await page.getByRole('button', { name: 'Registrieren' }).click();
  await expect(page.getByRole('status')).toContainText(
    'Registrierung erfolgreich',
  );
  await page.getByLabel('Passwort').fill('test password');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await openOnlyStream(page);
  await expect(
    page.getByText('Keine Einträge.', { exact: true }),
  ).toBeVisible();
}
async function create(page: Page, text: string, heading = false) {
  const composer = page.getByRole('region', { name: 'Composer' });
  if (heading) {
    await (await composerAction(composer, 'Überschrift hinzufügen')).click();
  }
  const input = composer.locator('textarea');
  await input.fill(text);
  await composer.locator('.composer-add').click();
  // #311: write-status can still show the previous write's „Gespeichert“
  // until Angular renders this one, so it alone does not prove this save;
  // wait for the confirmed row/heading this exact write produces first.
  await expect(
    heading
      ? page.getByRole('heading', { name: text, exact: true })
      : page
          .getByRole('list', { name: 'Bestätigte Einträge' })
          .getByRole('listitem')
          .filter({ hasText: text }),
  ).toBeVisible();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
}
async function beginEdit(rowLocator: Locator) {
  await rowLocator.getByRole('button', { name: /^Menü für/ }).click();
  await rowLocator
    .page()
    .getByRole('group', { name: 'Eintragsaktionen' })
    .getByRole('button', { name: 'Bearbeiten', exact: true })
    .click();
}
async function deleteRow(rowLocator: Locator) {
  await rowLocator.getByRole('button', { name: /^Menü für/ }).click();
  await rowLocator
    .page()
    .getByRole('group', { name: 'Eintragsaktionen' })
    .getByRole('button', { name: 'Löschen', exact: true })
    .click();
}
// ADR-24 phase 2: an unclear create or tick moves into the queue with its
// operation id and is resolved there; it must exist exactly once afterwards.
test('lost commit ACK is resolved by the queue exactly once; undo stays explicit', async ({
  page,
}) => {
  await enter(page, 'B2LostAck');
  await page.route(MUTATIONS, async (route) => {
    await route.fetch();
    await route.abort('failed');
  });
  const composer = page.getByRole('region', { name: 'Composer' });
  const input = composer.locator('textarea');
  const confirmed = page.getByRole('list', { name: 'Bestätigte Einträge' });
  const waiting = page.getByRole('list', { name: 'Wartende Einträge' });
  await input.fill('ACK example');
  await composer.locator('.composer-add').click();
  await expect(page.getByTestId('write-status')).toContainText(
    'Verbindung unterbrochen',
  );
  // The stream is not locked: the composer is free again.
  await expect(input).toHaveValue('');
  // Resolve (not matched by the route) proves "applied": no second POST.
  const row = confirmed
    .getByRole('listitem')
    .filter({ hasText: 'ACK example' });
  await expect(row).toHaveCount(1);
  await expect(waiting).toHaveCount(0);
  // A lost ACK on a tick: queued, resolved, checked once.
  await row.locator('input[type="checkbox"][aria-label]').click();
  await expect(row.locator('input[type="checkbox"][aria-label]')).toBeChecked();
  await expect(row.getByText('wartet')).toHaveCount(0);
  await page.unroute(MUTATIONS);
  await page.reload();
  await openOnlyStream(page);
  const reloaded = page
    .getByRole('list', { name: 'Bestätigte Einträge' })
    .getByRole('listitem')
    .filter({ hasText: 'ACK example' });
  await expect(reloaded).toHaveCount(1);
  await expect(
    reloaded.locator('input[type="checkbox"][aria-label]'),
  ).toBeChecked();
  // Undo is not queued: an unclear undo still needs explicit resolution.
  await deleteRow(reloaded);
  await expect(page.getByRole('button', { name: /^Rückgängig/ })).toBeVisible();
  await page.route(MUTATIONS, async (route) => {
    await route.fetch();
    await route.abort('failed');
  });
  await page.getByRole('button', { name: /^Rückgängig/ }).click();
  await expect(page.getByTestId('write-status')).toContainText(
    'Ausgang unklar',
  );
  await page.unroute(MUTATIONS);
  await page.getByRole('button', { name: 'Ergebnis aufklären' }).click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(reloaded).toHaveCount(1);
});
test('offline entries and a loss before commit are sent exactly once after reconnection', async ({
  page,
  context,
}) => {
  await enter(page, 'B2BeforeCommit');
  const composer = page.getByRole('region', { name: 'Composer' });
  const input = composer.locator('textarea');
  const confirmed = page.getByRole('list', { name: 'Bestätigte Einträge' });
  const waiting = page.getByRole('list', { name: 'Wartende Einträge' });
  await context.setOffline(true);
  await input.fill('Offline entry');
  await composer.locator('.composer-add').click();
  await expect(
    waiting.getByText('Offline entry', { exact: true }),
  ).toBeVisible();
  // #252: × clears only the new unsent input, not the earlier queued row.
  await input.fill('Unsent offline draft');
  await composer.getByRole('button', { name: 'Eingabe löschen' }).click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('');
  await expect(
    waiting.getByText('Offline entry', { exact: true }),
  ).toBeVisible();
  await context.setOffline(false);
  await expect(
    confirmed.getByRole('listitem').filter({ hasText: 'Offline entry' }),
  ).toHaveCount(1);
  await expect(waiting).toHaveCount(0);
  // Lost before commit: queued with its id, resolve says "cancelled", the
  // retry fails too and waits; the manual retry then sends exactly once.
  await page.route(MUTATIONS, (route) => route.abort('failed'));
  await input.fill('Lost before commit');
  await composer.locator('.composer-add').click();
  await expect(
    waiting.getByText('Lost before commit', { exact: true }),
  ).toBeVisible();
  // The sender has stopped (still failing) before the route is lifted.
  const retry = page.getByRole('button', { name: 'Erneut verbinden' });
  await expect(retry).toBeEnabled();
  await expect(
    page.getByRole('status').filter({ hasText: 'wartet' }),
  ).toBeVisible();
  await page.unroute(MUTATIONS);
  await retry.click();
  await expect(
    confirmed.getByRole('listitem').filter({ hasText: 'Lost before commit' }),
  ).toHaveCount(1);
  await expect(waiting).toHaveCount(0);
  await page.reload();
  await openOnlyStream(page);
  await expect(
    page
      .getByRole('list', { name: 'Bestätigte Einträge' })
      .getByRole('listitem'),
  ).toHaveCount(2);
});

// #271: with the modal edit dialog open the reload button lies inert behind
// it (and background refreshes wait for the draft); the stale rejection of
// an explicit save is the path that reloads with a draft. Reloading after
// closing the dialog is covered below.
for (const recovery of ['stale rejection'] as const) {
  test(`${recovery} preserves external text and checkbox until explicit draft review`, async ({
    page,
  }) => {
    await enter(page, 'B2Stale');
    await create(page, 'Original');
    await beginEdit(page.getByRole('listitem').filter({ hasText: 'Original' }));
    await page.getByLabel('Text bearbeiten').fill('My stale draft');
    const status = await page.evaluate(async () => {
      const streams = (await (
        await fetch('/v1/streams')
      ).json()) as StreamsListResponse;
      const id = streams.streams[0]!.streamId;
      const current = (await (
        await fetch(`/v1/streams/${id}/entries`)
      ).json()) as StreamEntriesResponse;
      const csrf = document.cookie
        .split('; ')
        .find((c) => c.startsWith('dream_stream_csrf='))!
        .split('=')[1]!;
      return (
        await fetch(`/v1/streams/${id}/mutations`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-dream-stream-csrf': decodeURIComponent(csrf),
          },
          body: JSON.stringify({
            operationId: crypto.randomUUID(),
            precondition: current.precondition,
            command: {
              kind: 'edit',
              entryId: current.entries[0]!.entryId,
              type: 'item',
              content: { text: 'Other client', checked: true },
            },
          }),
        })
      ).status;
    });
    expect(status).toBe(200);
    await page.getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(page.getByTestId('write-status')).toContainText('abgelehnt');
    await expect(
      page.getByRole('listitem').getByText('Other client', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('listitem').locator('input[type="checkbox"][aria-label]'),
    ).toBeChecked();
    await expect(
      page
        .locator('dialog.edit-dialog')
        .getByRole('checkbox', { name: 'Erledigt' }),
    ).not.toBeChecked();
    await expect(page.getByLabel('Text bearbeiten')).toHaveValue(
      'My stale draft',
    );
    // Form submission also must not bypass the SessionState review gate.
    await page.getByLabel('Text bearbeiten').evaluate((element) => {
      element.closest('form')!.requestSubmit();
    });
    const current = await page.evaluate(async () => {
      const streams = (await (
        await fetch('/v1/streams')
      ).json()) as StreamsListResponse;
      return (await (
        await fetch(`/v1/streams/${streams.streams[0]!.streamId}/entries`)
      ).json()) as StreamEntriesResponse;
    });
    expect(current.entries[0]?.content).toEqual({
      text: 'Other client',
      checked: true,
    });
    await expect(
      page.getByRole('button', { name: 'Speichern', exact: true }),
    ).toBeDisabled();
    await page
      .getByRole('button', { name: 'Aktuellen Stand geprüft', exact: false })
      .click();
    await page.getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
    await expect(
      page.getByRole('listitem').getByText('My stale draft', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('listitem').locator('input[type="checkbox"][aria-label]'),
    ).not.toBeChecked();
  });
}
for (const recovery of ['stale rejection'] as const) {
  test(`${recovery} recovers an orphaned inline draft without resurrecting the deleted entry`, async ({
    page,
  }) => {
    await enter(page, 'B3DeletedStale');
    await create(page, 'Externally deleted target');
    await beginEdit(
      page
        .getByRole('listitem')
        .filter({ hasText: 'Externally deleted target' }),
    );
    const text = 'Preserved <draft>\nSecond line';
    await page.getByLabel('Text bearbeiten').fill(text);
    await page
      .locator('dialog.edit-dialog')
      .getByRole('checkbox', { name: 'Erledigt' })
      .check();
    const deleted = await page.evaluate(async () => {
      const streams = (await (
        await fetch('/v1/streams')
      ).json()) as StreamsListResponse;
      const streamId = streams.streams[0]!.streamId;
      const current = (await (
        await fetch(`/v1/streams/${streamId}/entries`)
      ).json()) as StreamEntriesResponse;
      const entryId = current.entries[0]!.entryId;
      const csrf = document.cookie
        .split('; ')
        .find((c) => c.startsWith('dream_stream_csrf='))!
        .split('=')[1]!;
      const response = await fetch(`/v1/streams/${streamId}/mutations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-dream-stream-csrf': decodeURIComponent(csrf),
        },
        body: JSON.stringify({
          operationId: crypto.randomUUID(),
          precondition: current.precondition,
          command: { kind: 'delete', entryId },
        }),
      });
      return { status: response.status, entryId, streamId };
    });
    expect(deleted.status).toBe(200);
    const writes: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && MUTATIONS.test(request.url()))
        writes.push(request.postData()!);
    });
    const readEntries = () =>
      page.evaluate(async (streamId) => {
        const response = await fetch(`/v1/streams/${streamId}/entries`);
        if (!response.ok) throw new Error('Entry read failed');
        return (await response.json()) as StreamEntriesResponse;
      }, deleted.streamId);
    await page.getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(page.getByTestId('write-status')).toContainText('abgelehnt');
    await expect(page.getByRole('listitem')).toHaveCount(0);
    const panel = page.getByRole('region', {
      name: 'Entwurf für gelöschten Eintrag',
    });
    await expect(panel).toBeVisible();
    // #271 review: the closed dialog hands the focus to the notice.
    await expect(panel).toBeFocused();
    await expect(panel).toContainText('wurde gelöscht');
    const preserved = panel.getByLabel('Entwurfstext');
    await expect(preserved).toHaveValue(text);
    await expect(preserved).toBeEnabled();
    await expect(preserved).toHaveAttribute('readonly', '');
    expect(
      await preserved.evaluate((element: HTMLTextAreaElement) => {
        element.focus();
        element.select();
        return element.value.slice(
          element.selectionStart,
          element.selectionEnd,
        );
      }),
    ).toBe(text);
    await expect(panel.getByLabel('Erledigt im Entwurf')).toBeChecked();
    await expect(panel.getByLabel('Erledigt im Entwurf')).toBeDisabled();
    await expect(panel.locator('form')).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Speichern', exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('region', { name: 'Composer' }).locator('textarea'),
    ).toHaveCount(0);
    expect((await readEntries()).entries).toEqual([]);
    const expectedWrites = 1;
    expect(writes).toHaveLength(expectedWrites);
    expect((JSON.parse(writes[0]!) as OnlineMutationRequest).command.kind).toBe(
      'edit',
    );
    await page
      .getByRole('button', { name: 'Aktuellen Stand geprüft', exact: false })
      .click();
    await expect(preserved).toHaveValue(text);
    await expect(panel.getByLabel('Erledigt im Entwurf')).toBeChecked();
    await expect(
      page.getByRole('region', { name: 'Composer' }).locator('textarea'),
    ).toHaveCount(0);
    expect((await readEntries()).entries).toEqual([]);
    await panel.getByRole('button', { name: 'Entwurf verwerfen' }).click();
    await expect(panel).toHaveCount(0);
    const composer = page.getByRole('region', { name: 'Composer' });
    const input = composer.locator('textarea');
    // #311: `toBeEnabled()` on the composer textarea is true immediately,
    // before `loadEntries()` has even started — it is deliberately never
    // disabled while loading, so the phone keyboard stays open. Wait for
    // the refresh on return (#340: no reload button) and any entries read
    // it starts, then for the composer to be idle, before filling it.
    await reloadAndWaitComposerIdle(page);
    expect((await readEntries()).entries).toEqual([]);
    expect(writes).toHaveLength(expectedWrites);
    await input.fill(text);
    await expect(composer.locator('textarea')).toHaveCount(1);
    expect((await readEntries()).entries).toEqual([]);
    expect(writes).toHaveLength(expectedWrites);
    await composer.locator('.composer-add').click();
    await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
    const recreated = await readEntries();
    expect(recreated.entries).toHaveLength(1);
    expect(recreated.entries[0]!.entryId).not.toBe(deleted.entryId);
    expect(recreated.entries[0]!.content).toEqual({ text, checked: false });
    expect(writes).toHaveLength(expectedWrites + 1);
    expect(
      (JSON.parse(writes.at(-1)!) as OnlineMutationRequest).command.kind,
    ).toBe('create');
    await page.getByRole('listitem').getByRole('checkbox').click();
    await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
    expect((await readEntries()).entries[0]!.content).toEqual({
      text,
      checked: true,
    });
  });
}

test('manual reload after closing the edit dialog shows external changes and writes nothing (#271)', async ({
  page,
}) => {
  await enter(page, 'B2ManualReload');
  await create(page, 'Original');
  await create(page, 'Gone soon');
  await beginEdit(page.getByRole('listitem').filter({ hasText: 'Original' }));
  await page.getByLabel('Text bearbeiten').fill('My discarded draft');
  // Another device edits one entry and deletes the other meanwhile.
  const statuses = await page.evaluate(async () => {
    const streams = (await (
      await fetch('/v1/streams')
    ).json()) as StreamsListResponse;
    const id = streams.streams[0]!.streamId;
    const csrf = document.cookie
      .split('; ')
      .find((c) => c.startsWith('dream_stream_csrf='))!
      .split('=')[1]!;
    const send = async (text: string, command: (entryId: string) => object) => {
      const current = (await (
        await fetch(`/v1/streams/${id}/entries`)
      ).json()) as StreamEntriesResponse;
      const entryId = current.entries.find(
        (e) => e.content.text === text,
      )!.entryId;
      return (
        await fetch(`/v1/streams/${id}/mutations`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-dream-stream-csrf': decodeURIComponent(csrf),
          },
          body: JSON.stringify({
            operationId: crypto.randomUUID(),
            precondition: current.precondition,
            command: command(entryId),
          }),
        })
      ).status;
    };
    return [
      await send('Original', (entryId) => ({
        kind: 'edit',
        entryId,
        type: 'item',
        content: { text: 'Other client', checked: true },
      })),
      await send('Gone soon', (entryId) => ({ kind: 'delete', entryId })),
    ];
  });
  expect(statuses).toEqual([200, 200]);
  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && MUTATIONS.test(request.url()))
      writes.push(request.postData()!);
  });
  // What a user can do: close the dialog („Abbrechen“ discards), then
  // tap the reload button in the header.
  await page
    .locator('dialog.edit-dialog')
    .getByRole('button', { name: 'Abbrechen' })
    .click();
  await expect(page.locator('dialog.edit-dialog')).not.toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(
    page.getByRole('listitem').getByText('Other client', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await expect(
    page.getByRole('listitem').locator('input[type="checkbox"][aria-label]'),
  ).toBeChecked();
  await expect(
    page.getByRole('region', { name: 'Entwurf für gelöschten Eintrag' }),
  ).toHaveCount(0);
  await expect(page.getByText('My discarded draft')).toHaveCount(0);
  expect(writes).toHaveLength(0);
});

test('delete undo disappears after five seconds without an expiry hint', async ({
  page,
}) => {
  await enter(page, 'B2UndoExpiry');
  await create(page, 'Expires');
  await deleteRow(page.getByRole('listitem'));
  await expect(page.getByRole('button', { name: /^Rückgängig/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Rückgängig/ })).toHaveCount(
    0,
    { timeout: 7000 },
  );
  await expect(page.locator('app-snackbar .snackbar')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('abgelaufen');
  await expect(page.getByRole('listitem')).toHaveCount(0);
});

test('a deletion is restored from „Gelöschte Einträge“ after the undo is over and survives a reload', async ({
  page,
}) => {
  await enter(page, 'B2Restore');
  await create(page, 'Kommt zurück');
  await deleteRow(page.getByRole('listitem'));
  const undo = page.getByRole('button', { name: /^Rückgängig/ });
  await expect(undo).toBeVisible();
  await expect(undo).toHaveCount(0, { timeout: 7000 });
  await openStreamEditor(page);
  const manager = page.getByRole('dialog', { name: 'Stream bearbeiten' });
  await manager.getByRole('button', { name: 'Gelöschte Einträge' }).click();
  const dialog = page.getByRole('dialog', { name: 'Gelöschte Einträge' });
  await dialog
    .getByRole('button', { name: 'Wiederherstellen: Kommt zurück' })
    .click();
  await expect(dialog).toContainText('Keine gelöschten Einträge');
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  await manager.getByRole('button', { name: 'Schließen', exact: true }).click();
  const row = page
    .getByRole('list', { name: 'Bestätigte Einträge' })
    .getByRole('listitem')
    .filter({ hasText: 'Kommt zurück' });
  await expect(row).toBeVisible();
  await page.reload();
  await openOnlyStream(page);
  await expect(row).toBeVisible();
});

test('real API creates, edits, checks, deletes and undoes with reload persistence', async ({
  page,
}) => {
  await enter(page, 'B2Browser');
  await create(page, 'Online item');
  const row = page.getByRole('listitem').filter({ hasText: 'Online item' });
  await row.locator('input[type="checkbox"][aria-label]').click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(row.locator('input[type="checkbox"][aria-label]')).toBeChecked();
  await beginEdit(row);
  await page.getByLabel('Text bearbeiten').fill('Edited item');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  await create(page, 'Visual heading', true);
  await expect(
    page.getByRole('heading', { name: 'Visual heading' }),
  ).toBeVisible();
  const edited = page.getByRole('listitem').filter({ hasText: 'Edited item' });
  await deleteRow(edited);
  await expect(page.getByText('Edited item', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: /^Rückgängig/ }).click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(
    edited.locator('input[type="checkbox"][aria-label]'),
  ).toBeChecked();
  await page.reload();
  await openOnlyStream(page);
  await expect(
    page.getByRole('button', { name: 'Konto öffnen' }),
  ).toBeVisible();
  await expect(
    edited.locator('input[type="checkbox"][aria-label]'),
  ).toBeChecked();
  await expect(
    page.getByRole('heading', { name: 'Visual heading' }),
  ).toBeVisible();
});
