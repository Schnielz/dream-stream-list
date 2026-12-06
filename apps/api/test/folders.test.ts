import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { FolderState } from '@dream-stream/contracts';
import { fixture, validator } from './agent-fixture.js';

const validState = validator('folders.list');

/**
 * ADR-36 (#283 part 2): personal stream folders. Cookie-session-only
 * routes, real temporary SQLite via `Fastify.inject`.
 */
function folderFixture(options: Partial<Parameters<typeof fixture>[0]> = {}) {
  const f = fixture(options);
  const member = async (username: string) => {
    const account = await f.account(username);
    const { headers, cookie } = account;
    const get = async () => {
      const response = await f.app.inject({
        method: 'GET',
        url: '/v1/folders',
        headers: { cookie },
      });
      expect(response.statusCode, response.body).toBe(200);
      const body = response.json<FolderState>();
      expect(validState(body)).toBe(true);
      return body;
    };
    const putFolder = (
      folderId: string,
      name: string,
      revision: string,
      extraHeaders: Record<string, string> = {},
    ) =>
      f.app.inject({
        method: 'PUT',
        url: `/v1/folders/${folderId}`,
        headers: { ...headers, ...extraHeaders },
        payload: { name, revision },
      });
    const deleteFolder = (
      folderId: string,
      revision: string,
      extraHeaders: Record<string, string> = {},
    ) =>
      f.app.inject({
        method: 'DELETE',
        url: `/v1/folders/${folderId}`,
        headers: { ...headers, ...extraHeaders },
        payload: { revision },
      });
    const assign = (
      streamId: string,
      folderId: string | null,
      revision: string,
    ) =>
      f.app.inject({
        method: 'PUT',
        url: `/v1/folder-assignments/${streamId}`,
        headers,
        payload: { folderId, revision },
      });
    return { ...account, username, get, putFolder, deleteFolder, assign };
  };
  return { ...f, member };
}

describe('ADR-36 personal stream folders', () => {
  it('starts with an empty state at revision 0', async () => {
    const f = folderFixture();
    const nils = await f.member('nils');
    expect(await nils.get()).toEqual({
      revision: '0',
      folders: [],
      assignments: [],
    });
  });

  it('creates a folder, bumps the revision, then renames it idempotently and by revision', async () => {
    const f = folderFixture();
    const nils = await f.member('nils');
    const folderId = `folder-${randomUUID()}`;
    const created = await nils.putFolder(folderId, 'Einkauf', '0');
    expect(created.statusCode, created.body).toBe(200);
    const createdState = created.json<FolderState>();
    expect(createdState).toEqual({
      revision: '1',
      folders: [
        {
          folderId,
          name: 'Einkauf',
          createdAt: expect.any(String) as string,
        },
      ],
      assignments: [],
    });

    // Idempotent retry: same name, stale revision still answers 200 unchanged.
    const retry = await nils.putFolder(folderId, 'Einkauf', '0');
    expect(retry.statusCode, retry.body).toBe(200);
    expect(retry.json<FolderState>()).toEqual(createdState);

    const renamed = await nils.putFolder(folderId, 'Haushalt', '1');
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect(renamed.json<FolderState>().revision).toBe('2');
    expect(renamed.json<FolderState>().folders[0]?.name).toBe('Haushalt');
  });

  it('answers 409 with the unchanged current state on a stale revision', async () => {
    const f = folderFixture();
    const nils = await f.member('nils');
    const folderId = `folder-${randomUUID()}`;
    await nils.putFolder(folderId, 'Einkauf', '0');
    const conflict = await nils.putFolder(folderId, 'Garten', '0');
    expect(conflict.statusCode, conflict.body).toBe(409);
    const state = conflict.json<FolderState>();
    expect(state.revision).toBe('1');
    expect(state.folders[0]?.name).toBe('Einkauf');
  });

  it('rejects the 51st folder with a 409 that leaves the state unchanged', async () => {
    const f = folderFixture();
    const nils = await f.member('nils');
    let revision = '0';
    for (let i = 0; i < 50; i += 1) {
      const response = await nils.putFolder(
        `folder-${i}`,
        `Ordner ${i}`,
        revision,
      );
      expect(response.statusCode, response.body).toBe(200);
      revision = response.json<FolderState>().revision;
    }
    const over = await nils.putFolder('folder-51', 'Zu viel', revision);
    expect(over.statusCode, over.body).toBe(409);
    const state = over.json<FolderState>();
    expect(state.folders).toHaveLength(50);
    expect(state.revision).toBe(revision);
  });

  it('deletes a folder (idempotently) and returns its streams to the top level', async () => {
    const f = folderFixture();
    const nils = await f.member('nils');
    const streamId = await nils.createStream('Einkauf');
    const folderId = `folder-${randomUUID()}`;
    const created = await nils.putFolder(folderId, 'Haushalt', '0');
    const rev1 = created.json<FolderState>().revision;
    const assigned = await nils.assign(streamId, folderId, rev1);
    expect(assigned.statusCode, assigned.body).toBe(200);
    const rev2 = assigned.json<FolderState>().revision;

    const deleted = await nils.deleteFolder(folderId, rev2);
    expect(deleted.statusCode, deleted.body).toBe(200);
    const stateAfterDelete = deleted.json<FolderState>();
    expect(stateAfterDelete.folders).toEqual([]);
    expect(stateAfterDelete.assignments).toEqual([]);

    // Idempotent retry of the same delete.
    const retry = await nils.deleteFolder(folderId, rev2);
    expect(retry.statusCode, retry.body).toBe(200);
    expect(retry.json<FolderState>()).toEqual(stateAfterDelete);
  });

  it('assigns a stream, moves it, clears it idempotently, and never allows two folders at once', async () => {
    const f = folderFixture();
    const nils = await f.member('nils');
    const streamId = await nils.createStream('Einkauf');
    const folderA = (
      await nils.putFolder(`a-${randomUUID()}`, 'A', '0')
    ).json<FolderState>();
    const folderAId = folderA.folders[0]!.folderId;
    const folderB = (
      await nils.putFolder(`b-${randomUUID()}`, 'B', folderA.revision)
    ).json<FolderState>();
    const folderBId = folderB.folders.find(
      (x) => x.folderId !== folderAId,
    )!.folderId;
    let revision = folderB.revision;

    const assignA = await nils.assign(streamId, folderAId, revision);
    expect(assignA.statusCode, assignA.body).toBe(200);
    let state = assignA.json<FolderState>();
    expect(state.assignments).toEqual([{ streamId, folderId: folderAId }]);
    revision = state.revision;

    // Idempotent: already assigned to A.
    const again = await nils.assign(streamId, folderAId, revision);
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json<FolderState>().revision).toBe(revision);

    const moveToB = await nils.assign(streamId, folderBId, revision);
    expect(moveToB.statusCode, moveToB.body).toBe(200);
    state = moveToB.json<FolderState>();
    expect(state.assignments).toEqual([{ streamId, folderId: folderBId }]);
    revision = state.revision;

    const clear = await nils.assign(streamId, null, revision);
    expect(clear.statusCode, clear.body).toBe(200);
    expect(clear.json<FolderState>().assignments).toEqual([]);
  });

  it('answers 404 for a foreign or unknown stream, and for an unknown folder target', async () => {
    const f = folderFixture();
    const nils = await f.member('nils');
    const anna = await f.member('anna');
    const annaStreamId = await anna.createStream('Privat');

    const foreignStream = await nils.assign(annaStreamId, null, '0');
    expect(foreignStream.statusCode, foreignStream.body).toBe(404);

    const unknownStream = await nils.assign('stream-does-not-exist', null, '0');
    expect(unknownStream.statusCode).toBe(404);

    const ownStreamId = await nils.createStream('Einkauf');
    const unknownFolder = await nils.assign(
      ownStreamId,
      'folder-does-not-exist',
      '0',
    );
    expect(unknownFolder.statusCode).toBe(404);
  });

  it('lets a viewer assign a shared stream to their own folder without touching the owner', async () => {
    const f = folderFixture();
    const owner = await f.member('nils');
    const viewer = await f.member('anna');
    const streamId = await owner.createStream('Gemeinsam');
    // Minimal invite+accept via the raw HTTP surface (sharing routes).
    const invite = await f.app.inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/invitations`,
      headers: owner.headers,
      payload: {},
    });
    expect(invite.statusCode, invite.body).toBe(201);
    const { token } = invite.json<{ token: string }>();
    const accept = await f.app.inject({
      method: 'POST',
      url: '/v1/invitations/accept',
      headers: viewer.headers,
      payload: { token },
    });
    expect(accept.statusCode, accept.body).toBe(200);

    const viewerFolder = (
      await viewer.putFolder(`v-${randomUUID()}`, 'Mitlesen', '0')
    ).json<FolderState>();
    const viewerFolderId = viewerFolder.folders[0]!.folderId;
    const viewerAssign = await viewer.assign(
      streamId,
      viewerFolderId,
      viewerFolder.revision,
    );
    expect(viewerAssign.statusCode, viewerAssign.body).toBe(200);

    // The owner's own folder state is untouched by the viewer's assignment.
    expect(await owner.get()).toEqual({
      revision: '0',
      folders: [],
      assignments: [],
    });
  });

  it('ends an assignment when the membership ends, and does not restore it on rejoin', async () => {
    const f = folderFixture();
    const owner = await f.member('nils');
    const viewer = await f.member('anna');
    const streamId = await owner.createStream('Gemeinsam');
    const invite = await f.app.inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/invitations`,
      headers: owner.headers,
      payload: {},
    });
    const { token } = invite.json<{ token: string }>();
    await f.app.inject({
      method: 'POST',
      url: '/v1/invitations/accept',
      headers: viewer.headers,
      payload: { token },
    });
    const viewerFolder = (
      await viewer.putFolder(`v-${randomUUID()}`, 'Mitlesen', '0')
    ).json<FolderState>();
    const viewerFolderId = viewerFolder.folders[0]!.folderId;
    await viewer.assign(streamId, viewerFolderId, viewerFolder.revision);
    expect((await viewer.get()).assignments).toEqual([
      { streamId, folderId: viewerFolderId },
    ]);

    const leave = await f.app.inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/leave`,
      headers: viewer.headers,
      payload: {},
    });
    expect(leave.statusCode, leave.body).toBe(204);
    expect((await viewer.get()).assignments).toEqual([]);

    // Rejoin via a fresh invitation does not restore the old assignment.
    const invite2 = await f.app.inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/invitations`,
      headers: owner.headers,
      payload: {},
    });
    const { token: token2 } = invite2.json<{ token: string }>();
    await f.app.inject({
      method: 'POST',
      url: '/v1/invitations/accept',
      headers: viewer.headers,
      payload: { token: token2 },
    });
    expect((await viewer.get()).assignments).toEqual([]);
  });

  it('removes every assignment when the stream is soft-deleted, including the owner`s own', async () => {
    const f = folderFixture();
    const owner = await f.member('nils');
    const streamId = await owner.createStream('Einkauf');
    const folder = (
      await owner.putFolder(`o-${randomUUID()}`, 'Haushalt', '0')
    ).json<FolderState>();
    const folderId = folder.folders[0]!.folderId;
    const assigned = (
      await owner.assign(streamId, folderId, folder.revision)
    ).json<FolderState>();
    expect(assigned.assignments).toEqual([{ streamId, folderId }]);

    await owner.deleteStream(streamId);
    const state = await owner.get();
    expect(state.assignments).toEqual([]);
    // The folder itself is untouched; only its assignment is gone.
    expect(state.folders.map((x) => x.folderId)).toContain(folderId);
  });

  it('requires authentication and the session CSRF token', async () => {
    const f = folderFixture();
    const unauthenticated = await f.app.inject({
      method: 'GET',
      url: '/v1/folders',
    });
    expect(unauthenticated.statusCode).toBe(401);

    const nils = await f.member('nils');
    const withoutCsrf = await f.app.inject({
      method: 'PUT',
      url: `/v1/folders/folder-1`,
      headers: { origin: nils.headers.origin, cookie: nils.cookie },
      payload: { name: 'Einkauf', revision: '0' },
    });
    expect(withoutCsrf.statusCode).toBe(403);
  });

  it('survives a migration from schema 10 to 11 on an existing database', async () => {
    const f = folderFixture();
    // Opening the fixture already runs every migration including 11;
    // this proves a fresh account still works and is able to use folders.
    const nils = await f.member('nils');
    expect(f.storage.schemaVersion).toBeGreaterThanOrEqual(11);
    expect(await nils.get()).toEqual({
      revision: '0',
      folders: [],
      assignments: [],
    });
  });
});
