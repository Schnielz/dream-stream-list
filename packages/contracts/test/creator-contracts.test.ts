import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  SCOPED_ENTRIES_INCLUDE_CREATORS,
  apiErrorSchema,
  attributedStreamEntriesResponseSchema,
  isAttributedStreamEntriesResponse,
  isScopedStreamEntriesResponse,
  routeContracts,
  scopedEntriesQuerySchema,
  scopedStreamEntriesResponseSchema,
} from '@dream-stream/contracts';
import { contractExamples } from '@dream-stream/contracts/examples';

/** #232: creator attribution, only on explicit opt-in. */
const ajv = new Ajv({ allErrors: true, strict: true });
const validAttributed = ajv.compile(attributedStreamEntriesResponseSchema);
const validScoped = ajv.compile(scopedStreamEntriesResponseSchema);
const validQuery = ajv.compile(scopedEntriesQuerySchema);
const page = contractExamples['streams.attributedEntries'].validResponse as {
  creators: Record<string, { self: boolean; name: string }>;
  [key: string]: unknown;
};

describe('creator attribution contract (#232)', () => {
  it('accepts the documented page with exactly one creator per live entry', () => {
    expect(validAttributed(page)).toBe(true);
    expect(isAttributedStreamEntriesResponse(page)).toBe(true);
  });

  it('rejects missing, extra or foreign-ID creator data', () => {
    const { creators } = page;
    const without = Object.fromEntries(
      Object.entries(page).filter(([key]) => key !== 'creators'),
    );
    expect(validAttributed(without)).toBe(false);
    expect(
      isAttributedStreamEntriesResponse({
        ...page,
        creators: { 'entry-1': creators['entry-1'] },
      }),
    ).toBe(false);
    expect(
      isAttributedStreamEntriesResponse({
        ...page,
        creators: { ...creators, 'entry-3': { self: true, name: 'nils' } },
      }),
    ).toBe(false);
    // Never an account ID, never extra fields.
    expect(
      validAttributed({
        ...page,
        creators: {
          ...creators,
          'entry-2': { self: false, name: 'anna', userId: 'user-2' },
        },
      }),
    ).toBe(false);
    expect(
      validAttributed({
        ...page,
        creators: { ...creators, 'entry-2': { self: false } },
      }),
    ).toBe(false);
    expect(
      validAttributed({
        ...page,
        creators: { ...creators, 'entry-2': { self: 'no', name: 'anna' } },
      }),
    ).toBe(false);
    expect(
      validAttributed({
        ...page,
        creators: { ...creators, 'entry-2': { self: false, name: 'a b' } },
      }),
    ).toBe(false);
    expect(validAttributed({ ...page, extra: true })).toBe(false);
  });

  it('is never a valid answer for a client that did not opt in', () => {
    // A cached PWA validates the scoped answer strictly: the server must not
    // send `creators` unless asked, which is why the plain shape is frozen.
    expect(validScoped(page)).toBe(false);
    expect(isScopedStreamEntriesResponse(page)).toBe(false);
    const plain: Partial<typeof page> = { ...page };
    delete plain.creators;
    expect(validScoped(plain)).toBe(true);
    expect(isAttributedStreamEntriesResponse(plain)).toBe(false);
  });

  it('opts in only with include=creators; no other query is accepted', () => {
    expect(SCOPED_ENTRIES_INCLUDE_CREATORS).toBe('creators');
    expect(validQuery({})).toBe(true);
    expect(validQuery({ include: 'creators' })).toBe(true);
    expect(validQuery({ include: 'creatorIds' })).toBe(false);
    expect(validQuery({ include: ['creators', 'creators'] })).toBe(false);
    expect(validQuery({ include: 'creators', other: '1' })).toBe(false);
  });

  it('catalogues the opt-in on the scoped route with its own response schema', () => {
    const plain = routeContracts.find((r) => r.id === 'streams.scopedEntries');
    const attributed = routeContracts.find(
      (r) => r.id === 'streams.attributedEntries',
    );
    expect(attributed).toMatchObject({
      method: 'GET',
      path: plain?.path,
      implementationStatus: 'implemented',
    });
    expect(attributed?.responseSchema).toBe(
      attributedStreamEntriesResponseSchema,
    );
    expect(plain?.responseSchema).toBe(scopedStreamEntriesResponseSchema);
    expect(attributed?.errorResponseSchema).toBe(apiErrorSchema);
  });
});
