import { createHash, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  isStreamEntriesResponse,
  type OnlineCommand,
  type OnlineResult,
  type ScopedOnlineMutationRequest,
  type ScopedStreamEntriesResponse,
} from '@dream-stream/contracts';
import { buildApp } from '../src/app.js';
import { openStorage } from '../src/storage/index.js';
import { cleanups, origin, validator } from './agent-fixture.js';
import { item, sharingFixture, type Member } from './sharing-fixture.js';

/**
 * ADR-30 §4 Phase 2 (#223) against the real app and a real SQLite file:
 * Anna owns a stream shared with Ben; Carla is a stranger.
 */
const validPage = validator('streams.scopedEntries');
const validResult = validator('streams.scopedMutate');
type App = ReturnType<typeof buildApp>;
type Precondition = ScopedOnlineMutationRequest['precondition'];

function scopedClient(app: App, who: Member) {
  const readRaw = (
    streamId: string,
    headers: object = { cookie: who.cookie },
  ) =>
    app.inject({
      method: 'GET',
      url: `/v1/streams/${streamId}/scoped-entries`,
      headers: headers as Record<string, string>,
    });
  const read = async (streamId: string) => {
    const response = await readRaw(streamId);
    expect(response.statusCode, response.body).toBe(200);
    const page = response.json<ScopedStreamEntriesResponse>();
    expect(validPage(page)).toBe(true);
    return page;
  };
  const send = (
    streamId: string,
    precondition: Precondition | Record<string, unknown> | string,
    command: OnlineCommand | Record<string, unknown>,
    operationId: string = randomUUID(),
    extra: Record<string, unknown> = {},
    headers: Record<string, string> = who.headers,
  ) =>
    app.inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/scoped-mutations`,
      headers,
      payload: { operationId, precondition, command, ...extra },
    });
  return { readRaw, read, send };
}

const epochOf = (page: ScopedStreamEntriesResponse): Precondition => ({
  scope: 'epoch',
  epoch: page.epoch,
});
const entriesOf = (
  page: ScopedStreamEntriesResponse,
  ...ids: string[]
): Precondition => ({
  scope: 'entries',
  entries: Object.fromEntries(
    ids.map((id) => [id, page.entryPreconditions[id]!]),
  ),
});
const orderOf = (page: ScopedStreamEntriesResponse): Precondition => ({
  scope: 'order',
  order: page.orderPrecondition,
});
const edit = (entryId: string, text: string, checked = false) =>
  ({
    kind: 'edit',
    entryId,
    type: 'item',
    content: { text, checked },
  }) as const;

async function sharedStream(texts = ['Milch', 'Brot', 'Eier']) {
  const f = sharingFixture();
  const anna = await f.member('anna');
  const ben = await f.member('ben');
  const carla = await f.member('carla');
  const streamId = await f.share(anna, ben);
  for (const text of texts) await anna.createItem(streamId, text);
  const a = scopedClient(f.app, anna);
  const b = scopedClient(f.app, ben);
  const c = scopedClient(f.app, carla);
  const ids = (await a.read(streamId)).order;
  const texts$ = async () =>
    (await a.read(streamId)).entries.map((e) =>
      e.type === 'item'
        ? `${e.content.text}${e.content.checked ? ' ✓' : ''}`
        : e.content.text,
    );
  return { f, anna, ben, carla, streamId, a, b, c, ids, texts: texts$ };
}

/** A second writer process on the same file: a new epoch (restart/restore). */
function restart(path: string): App {
  const app = buildApp({ storage: openStorage({ databasePath: path }) });
  cleanups.push(() => app.close());
  return app;
}

describe('scoped entries read', () => {
  it('adds epoch, order token and exactly one token per live entry to the classic page', async () => {
    const { anna, streamId, a, ids } = await sharedStream();
    const page = await a.read(streamId);
    expect(Object.keys(page.entryPreconditions).sort()).toEqual(
      [...ids].sort(),
    );
    const classic = await anna.read(streamId);
    const {
      epoch: _e,
      orderPrecondition: _o,
      entryPreconditions: _p,
      ...rest
    } = page;
    void [_e, _o, _p];
    expect(rest).toEqual(classic);
    // The classic answer stays strictly the old shape.
    expect(isStreamEntriesResponse(classic)).toBe(true);
    expect(classic).not.toHaveProperty('epoch');
  });

  it('changes only the token of the changed entry; content edits keep the order token', async () => {
    const { streamId, a, b, ids } = await sharedStream();
    const before = await a.read(streamId);
    const [one, two, three] = ids as [string, string, string];
    expect(
      (await b.send(streamId, entriesOf(before, one), edit(one, 'Hafermilch')))
        .statusCode,
    ).toBe(200);
    const after = await a.read(streamId);
    expect(after.epoch).toBe(before.epoch);
    expect(after.entryPreconditions[one]).not.toBe(
      before.entryPreconditions[one],
    );
    expect(after.entryPreconditions[two]).toBe(before.entryPreconditions[two]);
    expect(after.entryPreconditions[three]).toBe(
      before.entryPreconditions[three],
    );
    expect(after.orderPrecondition).toBe(before.orderPrecondition);
    expect(after.precondition).not.toBe(before.precondition);
  });
});

describe('scoped mutations between two members', () => {
  it('applies edits of different entries by both members from the same read', async () => {
    const { streamId, a, b, ids, texts } = await sharedStream();
    const [one, two] = ids as [string, string];
    const seenByAnna = await a.read(streamId);
    const seenByBen = await b.read(streamId);
    const annaEdit = await a.send(
      streamId,
      entriesOf(seenByAnna, one),
      edit(one, 'Hafermilch'),
    );
    expect(annaEdit.statusCode, annaEdit.body).toBe(200);
    expect(validResult(annaEdit.json())).toBe(true);
    const benEdit = await b.send(
      streamId,
      entriesOf(seenByBen, two),
      edit(two, 'Brot', true),
    );
    expect(benEdit.statusCode, benEdit.body).toBe(200);
    expect(await texts()).toEqual(['Hafermilch', 'Brot ✓', 'Eier']);
  });

  it('rejects the second edit of the same entry with 409 and never merges', async () => {
    const { streamId, a, b, ids, texts } = await sharedStream();
    const [one] = ids as [string];
    const seenByAnna = await a.read(streamId);
    const seenByBen = await b.read(streamId);
    expect(
      (
        await a.send(
          streamId,
          entriesOf(seenByAnna, one),
          edit(one, 'Hafermilch'),
        )
      ).statusCode,
    ).toBe(200);
    const stale = await b.send(
      streamId,
      entriesOf(seenByBen, one),
      edit(one, 'Milch', true),
    );
    expect(stale.statusCode).toBe(409);
    expect(stale.json<{ error: { code: string } }>().error.code).toBe(
      'CONFLICT',
    );
    expect(await texts()).toEqual(['Hafermilch', 'Brot', 'Eier']);
    // After a fresh read the deliberate second save is accepted.
    const fresh = await b.read(streamId);
    expect(
      (await b.send(streamId, entriesOf(fresh, one), edit(one, 'Milch', true)))
        .statusCode,
    ).toBe(200);
  });

  it('accepts a create with only the epoch while the other member edits', async () => {
    const { streamId, a, b, ids, texts } = await sharedStream();
    const [one] = ids as [string];
    const seenByBen = await b.read(streamId);
    const seenByAnna = await a.read(streamId);
    expect(
      (
        await a.send(
          streamId,
          entriesOf(seenByAnna, one),
          edit(one, 'Hafermilch'),
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (await a.send(streamId, epochOf(seenByAnna), item('Käse'))).statusCode,
    ).toBe(200);
    const created = await b.send(streamId, epochOf(seenByBen), item('Butter'));
    expect(created.statusCode, created.body).toBe(200);
    expect(await texts()).toEqual([
      'Hafermilch',
      'Brot',
      'Eier',
      'Käse',
      'Butter',
    ]);
  });

  it('rejects deleting or editing an entry the other member edited or deleted meanwhile', async () => {
    const { streamId, a, b, ids, texts } = await sharedStream();
    const [one, two] = ids as [string, string];
    const seenByBen = await b.read(streamId);
    const seenByAnna = await a.read(streamId);
    expect(
      (
        await a.send(
          streamId,
          entriesOf(seenByAnna, one),
          edit(one, 'Hafermilch'),
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await b.send(streamId, entriesOf(seenByBen, one), {
          kind: 'delete',
          entryId: one,
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await a.send(streamId, entriesOf(seenByAnna, two), {
          kind: 'delete',
          entryId: two,
        })
      ).statusCode,
    ).toBe(200);
    // Ben's token of entry 2 predates Anna's delete.
    expect(
      (await b.send(streamId, entriesOf(seenByBen, two), edit(two, 'Toast')))
        .statusCode,
    ).toBe(409);
    expect(await texts()).toEqual(['Hafermilch', 'Eier']);
  });

  it('rejects the whole deleteMany when one entry is stale', async () => {
    const { streamId, a, b, ids, texts } = await sharedStream();
    const [one, two, three] = ids as [string, string, string];
    const seenByBen = await b.read(streamId);
    const seenByAnna = await a.read(streamId);
    expect(
      (
        await a.send(
          streamId,
          entriesOf(seenByAnna, three),
          edit(three, 'Bio-Eier'),
        )
      ).statusCode,
    ).toBe(200);
    const batch = await b.send(
      streamId,
      entriesOf(seenByBen, one, two, three),
      { kind: 'deleteMany', entryIds: [one, two, three] },
    );
    expect(batch.statusCode).toBe(409);
    expect(await texts()).toEqual(['Milch', 'Brot', 'Bio-Eier']);
    // Untouched entries from the same old read are still deletable.
    expect(
      (
        await b.send(streamId, entriesOf(seenByBen, one, two), {
          kind: 'deleteMany',
          entryIds: [one, two],
        })
      ).statusCode,
    ).toBe(200);
    expect(await texts()).toEqual(['Bio-Eier']);
  });

  it('rejects a reorder after any order change, not after content edits', async () => {
    const { streamId, a, b, ids, texts } = await sharedStream();
    const [one, two, three] = ids as [string, string, string];
    const seenByBen = await b.read(streamId);
    const seenByAnna = await a.read(streamId);
    // Text and checkmark changes do not touch the order.
    expect(
      (
        await a.send(
          streamId,
          entriesOf(seenByAnna, one),
          edit(one, 'Milch', true),
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await b.send(streamId, orderOf(seenByBen), {
          kind: 'reorder',
          order: [three, one, two],
        })
      ).statusCode,
    ).toBe(200);
    // Anna's order token predates Ben's reorder.
    expect(
      (
        await a.send(streamId, orderOf(seenByAnna), {
          kind: 'reorder',
          order: [two, one, three],
        })
      ).statusCode,
    ).toBe(409);
    const fresh = await a.read(streamId);
    expect(
      (await b.send(streamId, epochOf(fresh), item('Butter'))).statusCode,
    ).toBe(200);
    // A create changed the live set: the order from before is stale.
    expect(
      (
        await a.send(streamId, orderOf(fresh), {
          kind: 'reorder',
          order: [one, two, three],
        })
      ).statusCode,
    ).toBe(409);
    const current = await a.read(streamId);
    // A fresh order token still needs an exact permutation.
    expect(
      (
        await a.send(streamId, orderOf(current), {
          kind: 'reorder',
          order: [one, two, three],
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await a.send(streamId, orderOf(current), {
          kind: 'reorder',
          order: [...current.order].reverse(),
        })
      ).statusCode,
    ).toBe(200);
    expect(await texts()).toEqual(['Butter', 'Brot', 'Milch ✓', 'Eier']);
  });

  it('rejects an entry token after an agent edited the entry over its route', async () => {
    const { f, anna, streamId, b, ids, texts } = await sharedStream();
    const [one, two] = ids as [string, string];
    const seenByBen = await b.read(streamId);
    const { token } = await anna.createToken({
      name: 'Hermes',
      scopes: ['read', 'check', 'edit'],
      streamIds: null,
    });
    const state = await f.agent(token, `/v1/agent/streams/${streamId}/state`);
    expect(state.statusCode, state.body).toBe(200);
    const agentEdit = await f.agentPost(
      token,
      `/v1/agent/streams/${streamId}/mutations`,
      {
        operationId: randomUUID(),
        precondition: state.json<{ precondition: string }>().precondition,
        command: edit(one, 'Hafermilch'),
      },
    );
    expect(agentEdit.statusCode, agentEdit.body).toBe(200);
    expect(
      (
        await b.send(
          streamId,
          entriesOf(seenByBen, one),
          edit(one, 'Milch', true),
        )
      ).statusCode,
    ).toBe(409);
    // Other entries from the same read stay writable.
    expect(
      (await b.send(streamId, entriesOf(seenByBen, two), edit(two, 'Toast')))
        .statusCode,
    ).toBe(200);
    expect(await texts()).toEqual(['Hafermilch', 'Toast', 'Eier']);
  });

  it('rejects forged, swapped or foreign tokens with 409 and changes nothing', async () => {
    const { anna, streamId, a, ids, texts } = await sharedStream();
    const [one, two] = ids as [string, string];
    const page = await a.read(streamId);
    const tokenOne = page.entryPreconditions[one]!;
    const tokenTwo = page.entryPreconditions[two]!;
    // A token is bound to its entry: Brot's token does not fit Milch.
    const swapped = { scope: 'entries', entries: { [one]: tokenTwo } };
    expect((await a.send(streamId, swapped, edit(one, 'X'))).statusCode).toBe(
      409,
    );
    // Claiming another revision breaks the MAC.
    const [, revision, mac] = /^(\d+)-(.+)$/.exec(tokenOne)!;
    for (const forged of [
      `${Number(revision) + 1}-${mac}`,
      `${revision}-${mac!.slice(0, -1)}${mac!.endsWith('A') ? 'B' : 'A'}`,
      `${revision}`,
      `${revision}-`,
      'entry-token-1',
    ]) {
      const response = await a.send(
        streamId,
        { scope: 'entries', entries: { [one]: forged } },
        edit(one, 'X'),
      );
      expect(response.statusCode, forged).toBe(409);
    }
    const order = page.orderPrecondition.replace(/^\d+/, (n) => `${+n + 1}`);
    expect(
      (
        await a.send(
          streamId,
          { scope: 'order', order },
          { kind: 'reorder', order: [...page.order].reverse() },
        )
      ).statusCode,
    ).toBe(409);
    // A token of another stream's entry does not fit this stream.
    const other = await anna.createStream('Anderer');
    await anna.createItem(other, 'Fremd');
    const otherPage = await a.read(other);
    const foreign = otherPage.order[0]!;
    expect(
      (
        await a.send(streamId, entriesOf(otherPage, foreign), {
          kind: 'delete',
          entryId: foreign,
        })
      ).statusCode,
    ).toBe(409);
    expect(await texts()).toEqual(['Milch', 'Brot', 'Eier']);
    expect((await a.read(other)).order).toEqual([foreign]);
  });
});

describe('scoped undo', () => {
  async function deleted(
    who: ReturnType<typeof scopedClient>,
    streamId: string,
    entryId: string,
  ) {
    const page = await who.read(streamId);
    const operationId = randomUUID();
    const response = await who.send(
      streamId,
      entriesOf(page, entryId),
      { kind: 'delete', entryId },
      operationId,
    );
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<OnlineResult>().undo?.deleteOperationId).toBe(
      operationId,
    );
    return operationId;
  }
  const undo = (deleteOperationId: string) =>
    ({ kind: 'undo', deleteOperationId }) as const;

  it('stays possible after the other member edits another entry', async () => {
    const { streamId, a, b, ids, texts } = await sharedStream();
    const [one, two] = ids as [string, string];
    const deleteId = await deleted(a, streamId, one);
    const seenByBen = await b.read(streamId);
    expect(
      (
        await b.send(
          streamId,
          entriesOf(seenByBen, two),
          edit(two, 'Brot', true),
        )
      ).statusCode,
    ).toBe(200);
    // Anna still holds the epoch of her read before the delete.
    const response = await a.send(streamId, epochOf(seenByBen), undo(deleteId));
    expect(response.statusCode, response.body).toBe(200);
    expect(await texts()).toEqual(['Milch', 'Brot ✓', 'Eier']);
  });

  it('is blocked by any order change of the other member', async () => {
    const { streamId, a, b, ids, texts } = await sharedStream();
    const [one, two, three] = ids as [string, string, string];
    const deleteId = await deleted(a, streamId, one);
    const seenByBen = await b.read(streamId);
    expect(
      (
        await b.send(streamId, orderOf(seenByBen), {
          kind: 'reorder',
          order: [three, two],
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (await a.send(streamId, epochOf(seenByBen), undo(deleteId))).statusCode,
    ).toBe(409);
    // A create counts as an order change too.
    const second = await deleted(a, streamId, two);
    expect(
      (await b.send(streamId, epochOf(seenByBen), item('Butter'))).statusCode,
    ).toBe(200);
    expect(
      (await a.send(streamId, epochOf(seenByBen), undo(second))).statusCode,
    ).toBe(409);
    expect(await texts()).toEqual(['Eier', 'Butter']);
  });

  it('is blocked after a writer restart and invalidates every scoped token', async () => {
    const { f, anna, ben, streamId, a, ids, texts } = await sharedStream();
    const [one, two] = ids as [string, string];
    const before = await a.read(streamId);
    const deleteId = await deleted(a, streamId, one);
    const afterDelete = await a.read(streamId);
    const restarted = restart(f.path);
    const a2 = scopedClient(restarted, anna);
    const b2 = scopedClient(restarted, ben);
    expect(
      (await a2.send(streamId, epochOf(afterDelete), undo(deleteId)))
        .statusCode,
    ).toBe(409);
    expect(
      (await b2.send(streamId, epochOf(before), item('Butter'))).statusCode,
    ).toBe(409);
    expect(
      (await b2.send(streamId, entriesOf(afterDelete, two), edit(two, 'Toast')))
        .statusCode,
    ).toBe(409);
    expect(
      (
        await b2.send(streamId, orderOf(afterDelete), {
          kind: 'reorder',
          order: [...afterDelete.order].reverse(),
        })
      ).statusCode,
    ).toBe(409);
    const fresh = await b2.read(streamId);
    expect(fresh.epoch).not.toBe(afterDelete.epoch);
    expect(fresh.entryPreconditions[two]).not.toBe(
      afterDelete.entryPreconditions[two],
    );
    // Even with the new epoch the old delete's snapshot is fenced.
    expect(
      (await a2.send(streamId, epochOf(fresh), undo(deleteId))).statusCode,
    ).toBe(409);
    expect(
      (await b2.send(streamId, entriesOf(fresh, two), edit(two, 'Toast')))
        .statusCode,
    ).toBe(200);
    expect(await texts()).toEqual(['Toast', 'Eier']);
  });

  it('refuses a classic delete over the scoped route; the classic route keeps its stricter rule', async () => {
    const { anna, streamId, a, ids, texts } = await sharedStream();
    const [one, two] = ids as [string, string];
    const classicDelete = randomUUID();
    const deleted$ = await anna.mutate(
      streamId,
      (await anna.read(streamId)).precondition,
      { kind: 'delete', entryId: one },
      classicDelete,
    );
    expect(deleted$.statusCode).toBe(200);
    const page = await a.read(streamId);
    expect(
      (await a.send(streamId, epochOf(page), undo(classicDelete))).statusCode,
    ).toBe(409);
    // Unchanged stream: the classic undo still works.
    expect(
      (
        await anna.mutate(
          streamId,
          deleted$.json<OnlineResult>().precondition,
          undo(classicDelete),
        )
      ).statusCode,
    ).toBe(200);
    // A scoped delete stays undoable over the classic route only while the
    // stream token is unchanged (ADR-18 rule, stricter).
    const scopedDelete = await deleted(a, streamId, two);
    const token = (await anna.read(streamId)).precondition;
    expect(
      (await anna.mutate(streamId, token, undo(scopedDelete))).statusCode,
    ).toBe(200);
    expect(await texts()).toEqual(['Milch', 'Brot', 'Eier']);
  });

  it('never revalidates entry or order tokens from before a delete after a scoped undo', async () => {
    const { streamId, a, b, ids, texts } = await sharedStream();
    const [one] = ids as [string];
    const beforeDelete = await b.read(streamId);
    const deleteId = await deleted(a, streamId, one);
    expect(
      (await a.send(streamId, epochOf(beforeDelete), undo(deleteId)))
        .statusCode,
    ).toBe(200);
    // The restored entry has a new change revision, the order two more.
    expect(
      (
        await b.send(
          streamId,
          entriesOf(beforeDelete, one),
          edit(one, 'Verloren'),
        )
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await b.send(streamId, entriesOf(beforeDelete, one), {
          kind: 'delete',
          entryId: one,
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await b.send(streamId, orderOf(beforeDelete), {
          kind: 'reorder',
          order: [...beforeDelete.order].reverse(),
        })
      ).statusCode,
    ).toBe(409);
    expect(await texts()).toEqual(['Milch', 'Brot', 'Eier']);
  });

  it('never revalidates an entry token from before a delete after a classic undo', async () => {
    const { anna, streamId, b, ids, texts } = await sharedStream();
    const [, two] = ids as [string, string];
    const beforeDelete = await b.read(streamId);
    const deleteId = randomUUID();
    const deleted$ = await anna.mutate(
      streamId,
      (await anna.read(streamId)).precondition,
      { kind: 'delete', entryId: two },
      deleteId,
    );
    expect(deleted$.statusCode).toBe(200);
    expect(
      (
        await anna.mutate(
          streamId,
          deleted$.json<OnlineResult>().precondition,
          undo(deleteId),
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await b.send(
          streamId,
          entriesOf(beforeDelete, two),
          edit(two, 'Verloren'),
        )
      ).statusCode,
    ).toBe(409);
    expect(await texts()).toEqual(['Milch', 'Brot', 'Eier']);
  });

  it('keeps the five-second window and binds undo to the deleting account', async () => {
    const { f, streamId, a, b, ids } = await sharedStream();
    const [one, two] = ids as [string, string];
    const start = new Date();
    f.setNow(start);
    const deleteId = await deleted(a, streamId, one);
    const page = await a.read(streamId);
    expect(
      (await b.send(streamId, epochOf(page), undo(deleteId))).statusCode,
    ).toBe(409);
    f.setNow(new Date(start.getTime() + 5_000));
    expect(
      (await a.send(streamId, epochOf(page), undo(deleteId))).statusCode,
    ).toBe(409);
    f.setNow(start);
    const second = await deleted(a, streamId, two);
    f.setNow(new Date(start.getTime() + 4_999));
    expect(
      (await a.send(streamId, epochOf(page), undo(second))).statusCode,
    ).toBe(200);
    // Undo twice restores nothing more.
    expect(
      (await a.send(streamId, epochOf(page), undo(second))).statusCode,
    ).toBe(409);
  });

  it('stores epoch and order revision after the delete in the existing undo JSON', async () => {
    const { f, streamId, a, ids } = await sharedStream();
    const [one] = ids as [string];
    const before = await a.read(streamId);
    const operationId = await deleted(a, streamId, one);
    const row = f
      .raw()
      .prepare(
        'SELECT undo_json, request_digest FROM online_results WHERE operation_id = ?',
      )
      .get(operationId) as { undo_json: string; request_digest: string };
    const snapshot = JSON.parse(row.undo_json) as Record<string, unknown>;
    expect(snapshot).toMatchObject({
      entryIds: [one],
      order: before.order,
      epoch: before.epoch,
      orderRevisionAfter: Number(before.orderRevision) + 1,
    });
    expect(String((await a.read(streamId)).orderRevision)).toBe(
      String(snapshot['orderRevisionAfter']),
    );
  });

  it('marks the receipt digest with the scoped route', async () => {
    const { f, streamId, a } = await sharedStream();
    const page = await a.read(streamId);
    const request = {
      operationId: randomUUID(),
      precondition: epochOf(page),
      command: item('Butter'),
    };
    expect(
      (
        await a.send(
          streamId,
          request.precondition,
          request.command,
          request.operationId,
        )
      ).statusCode,
    ).toBe(200);
    const { request_digest: digest } = f
      .raw()
      .prepare(
        'SELECT request_digest FROM online_results WHERE operation_id = ?',
      )
      .get(request.operationId) as { request_digest: string };
    const sha = (text: string) =>
      createHash('sha256').update(text).digest('hex');
    expect(digest).toBe(sha(`scoped:1\n${JSON.stringify(request)}`));
    expect(digest).not.toBe(sha(JSON.stringify(request)));
  });
});

describe('scoped receipts and resolve', () => {
  it('replays the stored result on the same route and refuses the operation ID on the other route', async () => {
    const { anna, streamId, a, ids } = await sharedStream();
    const [one, two] = ids as [string, string];
    const page = await a.read(streamId);
    const operationId = randomUUID();
    const request = [
      streamId,
      entriesOf(page, one),
      edit(one, 'Hafermilch'),
      operationId,
    ] as const;
    const first = await a.send(...request);
    expect(first.statusCode).toBe(200);
    // Later changes do not matter for a replay: same stored result.
    expect(
      (
        await a.send(
          streamId,
          entriesOf(await a.read(streamId), two),
          edit(two, 'Toast'),
        )
      ).statusCode,
    ).toBe(200);
    const replay = await a.send(...request);
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual(first.json());
    // Same ID, different body on the same route: conflict.
    expect(
      (
        await a.send(
          streamId,
          entriesOf(page, one),
          edit(one, 'Sojamilch'),
          operationId,
        )
      ).statusCode,
    ).toBe(409);
    // Same ID over the classic route: conflict, even with a fresh token.
    const classic = await anna.mutate(
      streamId,
      (await anna.read(streamId)).precondition,
      edit(one, 'Hafermilch'),
      operationId,
    );
    expect(classic.statusCode).toBe(409);
    // And the other way round.
    const classicId = randomUUID();
    expect(
      (
        await anna.mutate(
          streamId,
          (await anna.read(streamId)).precondition,
          item('Butter'),
          classicId,
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await a.send(
          streamId,
          epochOf(await a.read(streamId)),
          item('Butter'),
          classicId,
        )
      ).statusCode,
    ).toBe(409);
  });

  it('resolves scoped operations over the shared resolve route', async () => {
    const { anna, ben, streamId, a, b, ids, texts } = await sharedStream();
    const [one] = ids as [string];
    const page = await a.read(streamId);
    const operationId = randomUUID();
    const applied = await a.send(
      streamId,
      entriesOf(page, one),
      { kind: 'delete', entryId: one },
      operationId,
    );
    expect(applied.statusCode).toBe(200);
    const resolved = await anna.resolve(streamId, operationId);
    expect(resolved.statusCode).toBe(200);
    expect(resolved.json()).toEqual(applied.json());
    // Ben cannot see or seal Anna's operation: his own scope is empty.
    expect(
      (await ben.resolve(streamId, operationId)).json<OnlineResult>().outcome,
    ).toBe('cancelled');
    // A sealed ID never executes later over the scoped route.
    const sealed = randomUUID();
    expect(
      (await b.send(streamId, epochOf(page), item('Butter'), sealed))
        .statusCode,
    ).toBe(200);
    const late = randomUUID();
    const barrier = await ben.resolve(streamId, late);
    expect(barrier.json<OnlineResult>().outcome).toBe('cancelled');
    const original = await b.send(streamId, epochOf(page), item('Käse'), late);
    expect(original.statusCode).toBe(200);
    expect(original.json<OnlineResult>().outcome).toBe('cancelled');
    expect(await texts()).toEqual(['Brot', 'Eier', 'Butter']);
  });
});

describe('scoped route access and validation', () => {
  it('answers 403 to strangers and to a removed member, 401 without session', async () => {
    const { anna, streamId, a, b, c } = await sharedStream();
    const page = await a.read(streamId);
    expect((await c.readRaw(streamId)).statusCode).toBe(403);
    expect((await c.send(streamId, epochOf(page), item('x'))).statusCode).toBe(
      403,
    );
    expect((await anna.removeMember(streamId, 'ben')).statusCode).toBe(204);
    expect((await b.readRaw(streamId)).statusCode).toBe(403);
    expect((await b.send(streamId, epochOf(page), item('x'))).statusCode).toBe(
      403,
    );
    expect((await a.readRaw(streamId, {})).statusCode).toBe(401);
    expect(
      (
        await a.send(
          streamId,
          epochOf(page),
          item('x'),
          randomUUID(),
          {},
          {
            origin,
            cookie: 'dream_stream_csrf=x',
            'x-dream-stream-csrf': 'x',
          },
        )
      ).statusCode,
    ).toBe(401);
  });

  it('requires CSRF and Origin for scoped writes', async () => {
    const { anna, streamId, a, texts } = await sharedStream();
    const page = await a.read(streamId);
    const attempt = (headers: Record<string, string>) =>
      a.send(streamId, epochOf(page), item('x'), randomUUID(), {}, headers);
    expect(
      (await attempt({ ...anna.headers, 'x-dream-stream-csrf': 'wrong' }))
        .statusCode,
    ).toBe(403);
    expect(
      (await attempt({ ...anna.headers, origin: 'https://evil.invalid' }))
        .statusCode,
    ).toBe(403);
    const { origin: _origin, ...noOrigin } = anna.headers;
    void _origin;
    expect((await attempt(noOrigin)).statusCode).toBe(403);
    expect(await texts()).toEqual(['Milch', 'Brot', 'Eier']);
  });

  it('rejects a precondition that does not fit the command and extra fields with 400', async () => {
    const { streamId, a, ids, texts } = await sharedStream();
    const [one, two] = ids as [string, string];
    const page = await a.read(streamId);
    const invalid: [unknown, unknown, Record<string, unknown>?][] = [
      [epochOf(page), edit(one, 'x')],
      [entriesOf(page, one), item('x')],
      [orderOf(page), { kind: 'delete', entryId: one }],
      [epochOf(page), { kind: 'reorder', order: page.order }],
      [entriesOf(page, one), { kind: 'undo', deleteOperationId: 'op' }],
      // Exactly the affected IDs.
      [entriesOf(page, two), edit(one, 'x')],
      [entriesOf(page, one, two), { kind: 'delete', entryId: one }],
      [entriesOf(page, one), { kind: 'deleteMany', entryIds: [one, two] }],
      // Classic string precondition and extra fields.
      [page.precondition, item('x')],
      [epochOf(page), item('x'), { extra: true }],
      [{ ...epochOf(page), extra: 1 }, item('x')],
      [epochOf(page), { ...item('x'), entryId: one }],
    ];
    for (const [precondition, command, extra] of invalid) {
      const response = await a.send(
        streamId,
        precondition as Precondition,
        command as OnlineCommand,
        randomUUID(),
        extra,
      );
      expect(response.statusCode, JSON.stringify(command)).toBe(400);
      expect(response.json<{ error: { code: string } }>().error.code).toBe(
        'INVALID_REQUEST',
      );
    }
    expect(await texts()).toEqual(['Milch', 'Brot', 'Eier']);
  });

  it('works for an owner-only stream and leaves the classic route unchanged', async () => {
    const f = sharingFixture();
    const solo = await f.member('solo');
    const s = scopedClient(f.app, solo);
    const streamId = solo.defaultId;
    const page = await s.read(streamId);
    expect(page.order).toEqual([]);
    expect(page.entryPreconditions).toEqual({});
    expect((await s.send(streamId, epochOf(page), item('A'))).statusCode).toBe(
      200,
    );
    // Old clients: the classic stream token works exactly as before.
    const stale = page.precondition;
    expect((await solo.mutate(streamId, stale, item('B'))).statusCode).toBe(
      409,
    );
    expect(
      (
        await solo.mutate(
          streamId,
          (await solo.read(streamId)).precondition,
          item('B'),
        )
      ).statusCode,
    ).toBe(200);
    expect((await s.read(streamId)).entries.map((e) => e.content.text)).toEqual(
      ['A', 'B'],
    );
  });
});
