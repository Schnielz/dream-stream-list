import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  AGENT_TOKEN_SCOPES,
  AGENT_TOKEN_SCOPE_REQUIREMENTS,
  AGENT_TOKEN_WRITE_SCOPES,
  apiErrorSchema,
  imageApiErrorSchema,
  imageIndexResponseSchema,
  routeContracts,
} from '@dream-stream/contracts';
import { contractExamples } from '@dream-stream/contracts/examples';

/** ADR-31 §5 Phase 4 (#382): agents may read entry images, opt-in. */
const ajv = new Ajv({ allErrors: true, strict: true });
const route = (id: string) => {
  const found = routeContracts.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`missing route ${id}`);
  return found;
};

describe('agent image contracts', () => {
  it('adds `images` as the last scope, never a write scope, requiring `read`', () => {
    expect(AGENT_TOKEN_SCOPES.at(-1)).toBe('images');
    expect(AGENT_TOKEN_WRITE_SCOPES).not.toContain('images');
    expect(AGENT_TOKEN_SCOPE_REQUIREMENTS).toEqual({ images: 'read' });
  });

  it('declares the two bearer routes with the image error envelope', () => {
    expect(
      ['agent.images.index', 'agent.images.get'].map((id) => [
        route(id).method,
        route(id).path,
        route(id).implementationStatus,
        route(id).errorResponseSchema === imageApiErrorSchema,
      ]),
    ).toEqual([
      ['GET', '/v1/agent/streams/:streamId/images', 'implemented', true],
      [
        'GET',
        '/v1/agent/streams/:streamId/images/:imageId',
        'implemented',
        true,
      ],
    ]);
    expect(route('agent.images.index').responseSchema).toBe(
      imageIndexResponseSchema,
    );
    expect(route('agent.images.get').responseSchema).toBe(
      route('images.get').responseSchema,
    );
  });

  it('accepts only the thumb and full variants', () => {
    const validate = ajv.compile(route('agent.images.get').requestSchema);
    const { validRequest } = contractExamples['agent.images.get'];
    for (const variant of ['thumb', 'full'])
      expect(validate({ ...validRequest, variant })).toBe(true);
    expect(validate({ ...validRequest, variant: 'original' })).toBe(false);
  });

  it('documents the 403 of a token without `images` for both routes', () => {
    const validate = ajv.compile(apiErrorSchema);
    for (const id of ['agent.images.index', 'agent.images.get'] as const) {
      const example = contractExamples[id].forbiddenResponse;
      expect(validate(example), id).toBe(true);
      expect(example.error.code).toBe('FORBIDDEN');
    }
  });
});
