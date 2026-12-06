import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  FOLDER_LIMITS,
  folderStateSchema,
  routeContracts,
  buildFolderOverview,
  folderActivity,
  type Folder,
  type FolderAssignment,
  type StreamSummary,
} from '@dream-stream/contracts';
import { contractExamples } from '@dream-stream/contracts/examples';

const ajv = new Ajv({ allErrors: true, strict: true });

function stream(
  streamId: string,
  createdAt: string,
  lastActivityAt: string,
): StreamSummary {
  return {
    streamId,
    name: streamId,
    createdAt,
    lastActivityAt,
    role: 'owner',
    revision: '0',
    orderRevision: '0',
  };
}

describe('ADR-36 folder contracts', () => {
  it('declares the four folder routes as implemented with their own error envelope', () => {
    for (const id of [
      'folders.list',
      'folders.put',
      'folders.delete',
      'folderAssignments.put',
    ] as const) {
      const route = routeContracts.find((candidate) => candidate.id === id);
      expect(route?.implementationStatus).toBe('implemented');
      expect(route?.errorResponseSchema).toBe(
        routeContracts.find((c) => c.id === 'folders.list')
          ?.errorResponseSchema,
      );
    }
  });

  it('validates documented examples and rejects additional properties', () => {
    for (const id of [
      'folders.list',
      'folders.put',
      'folders.delete',
      'folderAssignments.put',
    ] as const) {
      const route = routeContracts.find((candidate) => candidate.id === id)!;
      const validateRequest = ajv.compile(route.requestSchema);
      expect(validateRequest(contractExamples[id].validRequest)).toBe(true);
      expect(validateRequest(contractExamples[id].invalidRequest)).toBe(
        false,
      );
      const validateResponse = ajv.compile(route.responseSchema);
      expect(validateResponse(contractExamples[id].validResponse)).toBe(
        true,
      );
    }
  });

  it('rejects a folder name with surrounding whitespace, like a stream name', () => {
    const route = routeContracts.find((c) => c.id === 'folders.put')!;
    const validate = ajv.compile(route.requestSchema);
    expect(
      validate({ folderId: 'folder-1', name: ' x', revision: '0' }),
    ).toBe(false);
    expect(
      validate({ folderId: 'folder-1', name: 'x'.repeat(81), revision: '0' }),
    ).toBe(false);
    expect(
      validate({ folderId: 'folder-1', name: 'x', revision: '0' }),
    ).toBe(true);
  });

  it('bounds the folder list at the documented limit', () => {
    expect(FOLDER_LIMITS.maxFolders).toBe(50);
    const validate = ajv.compile(folderStateSchema);
    const tooMany = Array.from({ length: 51 }, (_, i) => ({
      folderId: `folder-${i}`,
      name: 'x',
      createdAt: '2030-01-01T00:00:00.000Z',
    }));
    expect(validate({ revision: '0', folders: tooMany, assignments: [] })).toBe(
      false,
    );
  });

  it('computes a folder activity as the max of its createdAt and its streams', () => {
    const folder: Folder = {
      folderId: 'folder-1',
      name: 'Einkauf',
      createdAt: '2030-01-01T00:00:00.000Z',
    };
    expect(folderActivity(folder, [])).toBe('2030-01-01T00:00:00.000Z');
    expect(
      folderActivity(folder, [
        { lastActivityAt: '2029-01-01T00:00:00.000Z' },
        { lastActivityAt: '2031-01-01T00:00:00.000Z' },
      ]),
    ).toBe('2031-01-01T00:00:00.000Z');
  });

  it('mixes folders and unassigned streams at the top level by activity, folders then streams on ties', () => {
    const folders: Folder[] = [
      {
        folderId: 'folder-old',
        name: 'Alt',
        createdAt: '2030-01-01T00:00:00.000Z',
      },
      {
        folderId: 'folder-new',
        name: 'Neu',
        createdAt: '2030-06-01T00:00:00.000Z',
      },
    ];
    const assignments: FolderAssignment[] = [
      { streamId: 'stream-in-old', folderId: 'folder-old' },
    ];
    const streams: StreamSummary[] = [
      stream(
        'stream-in-old',
        '2030-01-02T00:00:00.000Z',
        '2030-01-03T00:00:00.000Z',
      ),
      stream(
        'stream-top',
        '2030-05-01T00:00:00.000Z',
        '2030-07-01T00:00:00.000Z',
      ),
    ];
    const overview = buildFolderOverview(folders, assignments, streams);
    expect(overview.map((entry) => entry.kind)).toEqual([
      'stream',
      'folder',
      'folder',
    ]);
    expect(overview[0]).toMatchObject({
      kind: 'stream',
      stream: { streamId: 'stream-top' },
    });
    expect(overview[1]).toMatchObject({
      kind: 'folder',
      folder: { folderId: 'folder-new' },
    });
    expect(overview[2]).toMatchObject({
      kind: 'folder',
      folder: { folderId: 'folder-old' },
    });
  });

  it('sorts streams inside a folder by activity and treats a stale folder reference as unassigned', () => {
    const folders: Folder[] = [
      {
        folderId: 'folder-1',
        name: 'Einkauf',
        createdAt: '2030-01-01T00:00:00.000Z',
      },
    ];
    const assignments: FolderAssignment[] = [
      { streamId: 'stream-a', folderId: 'folder-1' },
      { streamId: 'stream-b', folderId: 'folder-1' },
      { streamId: 'stream-stale', folderId: 'folder-deleted' },
    ];
    const streams: StreamSummary[] = [
      stream(
        'stream-a',
        '2030-01-02T00:00:00.000Z',
        '2030-01-02T00:00:00.000Z',
      ),
      stream(
        'stream-b',
        '2030-01-02T00:00:00.000Z',
        '2030-01-10T00:00:00.000Z',
      ),
      stream(
        'stream-stale',
        '2030-01-02T00:00:00.000Z',
        '2030-01-02T00:00:00.000Z',
      ),
    ];
    const overview = buildFolderOverview(folders, assignments, streams);
    const group = overview.find((entry) => entry.kind === 'folder');
    expect(group?.kind).toBe('folder');
    if (group?.kind === 'folder') {
      expect(group.streams.map((s) => s.streamId)).toEqual([
        'stream-b',
        'stream-a',
      ]);
    }
    expect(
      overview.some(
        (entry) =>
          entry.kind === 'stream' && entry.stream.streamId === 'stream-stale',
      ),
    ).toBe(true);
  });
});
