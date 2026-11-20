import { randomUUID } from 'node:crypto';
import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  AGENT_TOKEN_SCOPES,
  IMAGE_CONTENT_TYPES,
  IMAGE_ERROR_CODES,
  IMAGE_LIMITS,
  apiErrorSchema,
  imageApiErrorSchema,
  imageIdSchema,
  imageIndexResponseSchema,
  imageMutationRequestSchema,
  imageUploadResponseSchema,
  imageVariantQuerySchema,
  isImageId,
  isImageStreamId,
  isImageIndexResponse,
  isImageMutationRequest,
  isImageUploadResponse,
  imagePreconditionFitsCommand,
  routeContracts,
} from '@dream-stream/contracts';
import { contractExamples } from '@dream-stream/contracts/examples';

/**
 * ADR-31 §4 (Phase 1): images live on their own routes. Entry, mutation and
 * agent answers stay byte-identical (pinned in `sharing-contracts.test.ts`);
 * the image routes get their own error envelope and their own schemas.
 */
const ajv = new Ajv({ allErrors: true, strict: true });
const route = (id: string) => {
  const found = routeContracts.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`missing route ${id}`);
  return found;
};

describe('ADR-31 image contracts', () => {
  it('declares the four phase-1 cookie routes with the image error envelope', () => {
    const expected = [
      ['images.put', 'PUT', '/v1/streams/:streamId/images/:imageId'],
      ['images.get', 'GET', '/v1/streams/:streamId/images/:imageId'],
      ['images.index', 'GET', '/v1/streams/:streamId/images'],
      ['images.mutate', 'POST', '/v1/streams/:streamId/image-mutations'],
    ] as const;
    for (const [id, method, path] of expected) {
      const contract = route(id);
      expect(contract.method, id).toBe(method);
      expect(contract.path, id).toBe(path);
      expect(contract.implementationStatus, id).toBe('implemented');
      expect(contract.errorResponseSchema, id).toBe(imageApiErrorSchema);
    }
    // Phase 4 (agents) is not part of this block: no agent image route and
    // no new token scope yet (ADR-31 §5, §10).
    expect(
      routeContracts.filter((candidate) => candidate.id.includes('image')),
    ).toHaveLength(4);
    expect(AGENT_TOKEN_SCOPES).toEqual([
      'read',
      'create',
      'check',
      'edit',
      'delete',
    ]);
  });

  it('fixes the limits decided in E2-A and ADR-31 §2', () => {
    expect(IMAGE_LIMITS).toEqual({
      maxUploadBytes: 10 * 1024 * 1024,
      maxImagesPerEntry: 4,
      maxInputPixels: 24_000_000,
      fullMaxEdge: 2048,
      thumbMaxEdge: 480,
      quotaBytesPerAccount: 300_000_000,
      uploadsPerHour: 60,
    });
    expect(IMAGE_CONTENT_TYPES).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
    ]);
  });

  it('accepts only lower-case UUIDs as image IDs and stream-<uuid> as stream IDs in image paths', () => {
    const id = randomUUID();
    expect(isImageId(id)).toBe(true);
    expect(isImageStreamId(`stream-${id}`)).toBe(true);
    for (const bad of [
      id,
      `stream-${id.toUpperCase()}`,
      `stream-${id}/x`,
      'stream-1',
    ])
      expect(isImageStreamId(bad), bad).toBe(false);
    for (const bad of [
      id.toUpperCase(),
      `${id}x`,
      id.slice(1),
      '../etc/passwd',
      'stream-1',
      `${id.slice(0, 8)}/${id.slice(9)}`,
      '',
    ])
      expect(isImageId(bad), bad).toBe(false);
    const params = ajv.compile(route('images.put').requestSchema);
    expect(params({ streamId: `stream-${randomUUID()}`, imageId: id })).toBe(
      true,
    );
    expect(params({ streamId: 'stream-1', imageId: id })).toBe(false);
    expect(params({ streamId: randomUUID(), imageId: id })).toBe(false);
    expect(
      params({ streamId: `stream-${randomUUID()}`, imageId: id, name: 'a' }),
    ).toBe(false);
    expect(ajv.compile(imageIdSchema)('a/b')).toBe(false);
  });

  it('allows only thumb and full as variant', () => {
    const validate = ajv.compile(imageVariantQuerySchema);
    expect(validate({})).toBe(true);
    expect(validate({ variant: 'thumb' })).toBe(true);
    expect(validate({ variant: 'full' })).toBe(true);
    for (const variant of ['original', 'THUMB', '', 'thumb/../x'])
      expect(validate({ variant }), variant).toBe(false);
    expect(validate({ variant: 'thumb', size: '1' })).toBe(false);
  });

  it('answers an upload with ID and dimensions only (no key, name or URL)', () => {
    const imageId = randomUUID();
    const body = { imageId, width: 2048, height: 1536 };
    expect(isImageUploadResponse(body)).toBe(true);
    expect(ajv.compile(imageUploadResponseSchema)(body)).toBe(true);
    for (const extra of [
      { key: `streams/x/${imageId}/full.webp` },
      { fileName: 'IMG_0001.jpg' },
      { url: 'http://192.168.1.20:9090/dream-stream' },
    ])
      expect(isImageUploadResponse({ ...body, ...extra })).toBe(false);
    expect(isImageUploadResponse({ ...body, width: 0 })).toBe(false);
  });

  it('lists only attached images with entry, position and size', () => {
    const image = {
      entryId: randomUUID(),
      imageId: randomUUID(),
      position: 0,
      width: 640,
      height: 480,
    };
    expect(isImageIndexResponse({ revision: '3', images: [image] })).toBe(true);
    expect(
      ajv.compile(imageIndexResponseSchema)({ revision: '0', images: [] }),
    ).toBe(true);
    expect(isImageIndexResponse({ revision: 3, images: [] })).toBe(false);
    expect(
      isImageIndexResponse({
        revision: '3',
        images: [{ ...image, state: 'staged' }],
      }),
    ).toBe(false);
    expect(
      isImageIndexResponse({
        revision: '3',
        images: [{ ...image, position: IMAGE_LIMITS.maxImagesPerEntry }],
      }),
    ).toBe(false);
  });

  it('pairs createWithImages with the epoch and attach/detach with the entry token', () => {
    const imageIds = [randomUUID(), randomUUID()];
    const entryId = 'entry-1';
    const create = {
      operationId: 'op-1',
      precondition: { scope: 'epoch', epoch: 'epoch-1' },
      command: {
        kind: 'createWithImages',
        type: 'item',
        content: { text: 'Bild vom 19.11.2026', checked: false },
        imageIds,
      },
    };
    const attach = {
      operationId: 'op-2',
      precondition: { scope: 'entries', entries: { [entryId]: '3-token' } },
      command: { kind: 'attach', entryId, imageId: imageIds[0] },
    };
    const detach = {
      ...attach,
      command: { ...attach.command, kind: 'detach' },
    };
    for (const request of [create, attach, detach]) {
      expect(isImageMutationRequest(request)).toBe(true);
      expect(ajv.compile(imageMutationRequestSchema)(request)).toBe(true);
    }
    // Wrong precondition scope for the command.
    expect(
      isImageMutationRequest({ ...create, precondition: attach.precondition }),
    ).toBe(false);
    expect(
      isImageMutationRequest({ ...attach, precondition: create.precondition }),
    ).toBe(false);
    // Token keys must be exactly the affected entry.
    const foreign = {
      ...attach,
      precondition: { scope: 'entries', entries: { other: '3-token' } },
    } as const;
    expect(Value(foreign)).toBe(true);
    expect(imagePreconditionFitsCommand(foreign as never)).toBe(false);
    expect(isImageMutationRequest(foreign)).toBe(false);
    // 1..4 distinct UUIDs, items only, non-empty text.
    const withIds = (ids: unknown) => ({
      ...create,
      command: { ...create.command, imageIds: ids },
    });
    expect(isImageMutationRequest(withIds([]))).toBe(false);
    expect(
      isImageMutationRequest(
        withIds(Array.from({ length: 5 }, () => randomUUID())),
      ),
    ).toBe(false);
    expect(isImageMutationRequest(withIds([imageIds[0], imageIds[0]]))).toBe(
      false,
    );
    expect(isImageMutationRequest(withIds(['image-1']))).toBe(false);
    expect(
      isImageMutationRequest({
        ...create,
        command: { ...create.command, type: 'heading' },
      }),
    ).toBe(false);
    expect(
      isImageMutationRequest({
        ...create,
        command: { ...create.command, content: { text: ' ', checked: false } },
      }),
    ).toBe(false);
    expect(
      isImageMutationRequest({
        ...attach,
        command: { ...attach.command, imageId: 'x' },
      }),
    ).toBe(false);
  });

  it('adds the image error codes without widening the common error envelope', () => {
    const images = ajv.compile(imageApiErrorSchema);
    const common = ajv.compile(apiErrorSchema);
    expect(IMAGE_ERROR_CODES).toEqual([
      'NOT_FOUND',
      'IMAGE_ID_CONFLICT',
      'QUOTA_EXCEEDED',
      'IMAGE_UNSUPPORTED',
      'IMAGE_INVALID',
      'BUSY',
      'IMAGE_STORAGE_UNAVAILABLE',
      'REQUEST_TIMEOUT',
    ]);
    for (const code of IMAGE_ERROR_CODES) {
      const body = { error: { code, message: 'x' } };
      expect(images(body), code).toBe(true);
      expect(common(body), code).toBe(false);
    }
    for (const code of ['FORBIDDEN', 'CONFLICT', 'RATE_LIMITED'])
      expect(images({ error: { code, message: 'x' } }), code).toBe(true);
    expect(
      images({ error: { code: 'NOT_FOUND', message: 'x', key: 'streams/' } }),
    ).toBe(false);
  });

  it('documents a valid and an invalid example for every image route', () => {
    for (const id of [
      'images.put',
      'images.get',
      'images.index',
      'images.mutate',
    ] as const) {
      const contract = route(id);
      const example = contractExamples[id];
      expect(
        ajv.compile(contract.requestSchema)(example.validRequest),
        id,
      ).toBe(true);
      expect(
        ajv.compile(contract.requestSchema)(example.invalidRequest),
        id,
      ).toBe(false);
      expect(
        ajv.compile(contract.responseSchema)(example.validResponse),
        id,
      ).toBe(true);
    }
  });
});

/** Schema-only check (without the key rule) for the foreign-token case. */
function Value(request: unknown): boolean {
  return ajv.compile(imageMutationRequestSchema)(request);
}
