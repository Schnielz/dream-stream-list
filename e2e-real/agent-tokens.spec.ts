import { randomUUID } from 'node:crypto';
import type {
  AgentStreamStateResponse,
  OnlineMutationRequest,
  OnlineResult,
  StreamsListResponse,
} from '@dream-stream/contracts';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { openOnlyStream } from './open.js';

// #180 / ADR-28 Phase 2 against the real API: a token created in the
// settings writes through /v1/agent/ and the app shows the result. The
// plaintext exists only at runtime (read from the one-time field).

async function agentWrite(
  request: APIRequestContext,
  token: string,
  streamId: string,
  command: OnlineMutationRequest['command'],
) {
  const headers = { authorization: `Bearer ${token}` };
  const state = await request.get(`/v1/agent/streams/${streamId}/state`, {
    headers,
  });
  expect(state.status()).toBe(200);
  const { precondition } = (await state.json()) as AgentStreamStateResponse;
  const response = await request.post(
    `/v1/agent/streams/${streamId}/mutations`,
    {
      headers,
      data: { operationId: randomUUID(), precondition, command },
    },
  );
  expect(response.status()).toBe(200);
  return (await response.json()) as OnlineResult;
}

test('a write token with confirmed delete creates, checks, deletes and undoes via the real API', async ({
  page,
  request,
}) => {
  await page.goto('/');
  await page.getByLabel('Benutzername').fill('AgentWriter');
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

  await page.getByRole('button', { name: 'Konto öffnen' }).click();
  await page.getByRole('button', { name: 'Agenten-Tokens' }).click();
  const dialog = page.getByRole('dialog', { name: 'Agenten-Tokens' });
  await dialog.getByRole('button', { name: 'Neuer Token' }).click();
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Hermann');
  await dialog.getByRole('checkbox', { name: 'Einträge anlegen' }).check();
  await dialog
    .getByRole('checkbox', { name: 'Abhaken und zurücksetzen' })
    .check();
  await dialog.getByRole('checkbox', { name: 'Löschen', exact: true }).check();
  await dialog.getByLabel('Passwort zur Bestätigung').fill('test password');
  const submit = dialog.getByRole('button', { name: 'Token anlegen' });
  // Unconfirmed delete is explained inline; nothing is created yet.
  await submit.click();
  await expect(dialog.locator('#token-delete-error')).toHaveText(
    'Bitte bestätige den Hinweis zum Löschen.',
  );
  await expect(
    dialog.getByRole('textbox', { name: 'Neuer Token' }),
  ).toHaveCount(0);
  await dialog
    .getByRole('checkbox', { name: 'Verstanden, der Agent darf löschen' })
    .check();
  await submit.click();
  const field = dialog.getByRole('textbox', { name: 'Neuer Token' });
  await expect(field).toHaveValue(/^dsl_at_[A-Za-z0-9_-]{43}$/);
  const token = await field.inputValue();
  await dialog.getByRole('button', { name: 'Fertig' }).click();
  const item = dialog
    .getByRole('list', { name: 'Aktive Tokens' })
    .getByRole('listitem');
  await expect(item.locator('.danger-badge')).toHaveText(/Darf löschen/);
  await dialog.getByRole('button', { name: 'Schließen' }).click();

  const headers = { authorization: `Bearer ${token}` };
  const streams = (await (
    await request.get('/v1/agent/streams', { headers })
  ).json()) as StreamsListResponse;
  const streamId = streams.streams[0]!.streamId;

  await agentWrite(request, token, streamId, {
    kind: 'create',
    type: 'item',
    content: { text: 'Vom Agenten', checked: false },
  });
  await page.reload();
  await openOnlyStream(page);
  const confirmed = page.getByRole('list', { name: 'Bestätigte Einträge' });
  const row = confirmed
    .getByRole('listitem')
    .filter({ hasText: 'Vom Agenten' });
  await expect(row).toHaveCount(1);
  const checkbox = row.locator('input[type="checkbox"][aria-label]');
  await expect(checkbox).not.toBeChecked();

  // Checkmark only: the same text with check (no edit scope).
  const state = (await (
    await request.get(`/v1/agent/streams/${streamId}/state`, { headers })
  ).json()) as AgentStreamStateResponse;
  const entryId = state.entries[0]!.entryId;
  await agentWrite(request, token, streamId, {
    kind: 'edit',
    entryId,
    type: 'item',
    content: { text: 'Vom Agenten', checked: true },
  });
  await page.reload();
  await openOnlyStream(page);
  await expect(checkbox).toBeChecked();

  // Delete and the same token's undo within 5 s.
  const deleted = await agentWrite(request, token, streamId, {
    kind: 'delete',
    entryId,
  });
  expect(deleted.undo?.deleteOperationId).toBeTruthy();
  const undone = await request.post(`/v1/agent/streams/${streamId}/mutations`, {
    headers,
    data: {
      operationId: randomUUID(),
      precondition: deleted.precondition,
      command: {
        kind: 'undo',
        deleteOperationId: deleted.undo!.deleteOperationId,
      },
    },
  });
  expect(undone.status()).toBe(200);
  await page.reload();
  await openOnlyStream(page);
  await expect(row).toHaveCount(1);
  await expect(checkbox).toBeChecked();

  // Text changes need the edit scope.
  const refused = await request.post(
    `/v1/agent/streams/${streamId}/mutations`,
    {
      headers,
      data: {
        operationId: randomUUID(),
        precondition: (
          (await (
            await request.get(`/v1/agent/streams/${streamId}/state`, {
              headers,
            })
          ).json()) as AgentStreamStateResponse
        ).precondition,
        command: {
          kind: 'edit',
          entryId,
          type: 'item',
          content: { text: 'Umgeschrieben', checked: true },
        },
      },
    },
  );
  expect(refused.status()).toBe(403);
  expect(await refused.json()).toEqual({
    error: { code: 'FORBIDDEN', message: 'Scope required: edit' },
  });
});
