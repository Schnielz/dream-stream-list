import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { StreamEntriesResponse } from '@dream-stream/contracts';
import { expectNoSecret } from './agent-fixture.js';
import {
  item,
  sharingFixture,
  unknownInvitation,
  type Member,
} from './sharing-fixture.js';

/**
 * ADR-30 Phase 1 against the real app and a real SQLite file with three
 * accounts: Anna (owner), Ben (invitee) and Carla (stranger).
 */
async function threeAccounts() {
  const f = sharingFixture();
  const anna = await f.member('anna');
  const ben = await f.member('ben');
  const carla = await f.member('carla');
  return { f, anna, ben, carla };
}

const read = async (who: Member, streamId: string) => {
  const response = await who.readRaw(streamId);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<StreamEntriesResponse>();
};
const invalid = {
  error: {
    code: 'INVITATION_INVALID',
    message: 'Invitation invalid or expired.',
  },
};

describe('invitation link', () => {
  it('shows the token once, stores only its SHA-256 and never lists it again', async () => {
    const { f, anna, ben } = await threeAccounts();
    const streamId = await anna.createStream('Einkauf');
    const created = await anna.invite(streamId);
    expect(created.token).toMatch(/^dsl_inv_[A-Za-z0-9_-]{43}$/u);
    const [row] = f.invitationRows();
    expect(row).toMatchObject({
      id: created.invitation.invitationId,
      token_hash: f.sha256(created.token),
      status: 'pending',
      created_at: created.invitation.createdAt,
      expires_at: created.invitation.expiresAt,
    });
    expect(
      Date.parse(created.invitation.expiresAt) -
        Date.parse(created.invitation.createdAt),
    ).toBe(14 * 24 * 60 * 60 * 1_000);
    // No column anywhere holds the plaintext.
    expect(JSON.stringify(f.invitationRows())).not.toContain(
      created.token.slice('dsl_inv_'.length),
    );
    const overview = JSON.stringify(await anna.overview());
    expect(overview).toContain(created.invitation.invitationId);
    expectNoSecret(overview, created.token);
    // Before consent: name and inviter only, no access at all.
    expect(await ben.preview(created.token)).toEqual({
      streamName: 'Einkauf',
      inviterName: 'anna',
      expiresAt: created.invitation.expiresAt,
      relation: 'invitee',
    });
    expect((await ben.readRaw(streamId)).statusCode).toBe(403);
    expect((await ben.streams()).map((s) => s.streamId)).not.toContain(
      streamId,
    );
    expect(await ben.overview()).toEqual([]);
  });

  it('joins as editor on explicit accept and consumes the link once', async () => {
    const { f, anna, ben, carla } = await threeAccounts();
    const streamId = await anna.createStream('Einkauf');
    const { token } = await anna.invite(streamId);
    expect(await ben.accept(token)).toEqual({ outcome: 'joined', streamId });
    expect(
      (await ben.streams()).find((s) => s.streamId === streamId)?.role,
    ).toBe('editor');
    expect(f.invitationRows()[0]).toMatchObject({
      status: 'accepted',
      redeemed_by_user_id: ben.accountId,
    });
    // Single use: the next person gets the uniform error.
    const second = await carla.redeem('accept', token);
    expect(second.statusCode).toBe(404);
    expect(second.json()).toEqual(invalid);
    expect((await carla.redeem('preview', token)).statusCode).toBe(404);
    // Repeated accept by Ben: already member, nothing inserted again.
    expect(await ben.accept(token)).toEqual({
      outcome: 'alreadyMember',
      streamId,
    });
    expect((await ben.preview(token)).relation).toBe('member');
    expect(f.memberRows(streamId).map((row) => row.username)).toEqual([
      'anna',
      'ben',
    ]);
    expect(await anna.overview()).toEqual([
      { streamId, ownerName: 'anna', members: ['ben'], openInvitations: [] },
    ]);
    expect(await ben.overview()).toEqual([
      { streamId, ownerName: 'anna', members: ['ben'] },
    ]);
  });

  it('declining consumes the link; decline after accept never ends a membership', async () => {
    const { f, anna, ben, carla } = await threeAccounts();
    const streamId = await anna.createStream('Einkauf');
    const declined = await anna.invite(streamId);
    expect((await ben.redeem('decline', declined.token)).statusCode).toBe(204);
    expect(f.invitationRows()[0]).toMatchObject({
      status: 'declined',
      redeemed_by_user_id: ben.accountId,
    });
    expect((await carla.redeem('accept', declined.token)).json()).toEqual(
      invalid,
    );
    expect((await ben.redeem('accept', declined.token)).statusCode).toBe(404);

    const accepted = await anna.invite(streamId);
    await ben.accept(accepted.token);
    const after = await ben.redeem('decline', accepted.token);
    expect(after.statusCode).toBe(404);
    expect(after.json()).toEqual(invalid);
    // Revoking after accept answers 204 and removes nobody.
    expect(
      (await anna.revokeInvitation(streamId, accepted.invitation.invitationId))
        .statusCode,
    ).toBe(204);
    expect((await ben.readRaw(streamId)).statusCode).toBe(200);
    expect(f.invitationRows()[1]).toMatchObject({ status: 'accepted' });
  });

  it('consumes a second link of an existing member as declined, membership untouched', async () => {
    const { f, anna, ben, carla } = await threeAccounts();
    const streamId = await f.share(anna, ben);
    const second = await anna.invite(streamId);
    expect((await ben.preview(second.token)).relation).toBe('member');
    expect(await ben.accept(second.token)).toEqual({
      outcome: 'alreadyMember',
      streamId,
    });
    expect(f.invitationRows()[1]).toMatchObject({
      status: 'declined',
      redeemed_by_user_id: ben.accountId,
    });
    expect((await carla.redeem('accept', second.token)).statusCode).toBe(404);
    // Decline by a member via a third link: consumed, still a member.
    const third = await anna.invite(streamId);
    expect((await ben.redeem('decline', third.token)).statusCode).toBe(204);
    expect(f.invitationRows()[2]).toMatchObject({ status: 'declined' });
    expect((await ben.readRaw(streamId)).statusCode).toBe(200);
    expect(f.memberRows(streamId)).toHaveLength(2);
  });

  it('answers every unusable link with the identical 404 and never echoes the token', async () => {
    const { f, anna, ben, carla } = await threeAccounts();
    const streamId = await anna.createStream('Einkauf');
    const own = await anna.invite(streamId);
    expect((await anna.preview(own.token)).relation).toBe('owner');
    const cases: [string, Member, string][] = [];
    cases.push(['unknown', ben, unknownInvitation()]);
    cases.push(['owner accept', anna, own.token]);
    const revoked = await anna.invite(streamId);
    await anna.revokeInvitation(streamId, revoked.invitation.invitationId);
    cases.push(['revoked', ben, revoked.token]);
    const used = await anna.invite(streamId);
    await carla.accept(used.token);
    cases.push(['used by another', ben, used.token]);
    const expired = await anna.invite(streamId);
    const deletedStream = await anna.createStream('Weg');
    const ofDeleted = await anna.invite(deletedStream);
    await anna.deleteStream(deletedStream);
    cases.push(['deleted stream', ben, ofDeleted.token]);
    f.setNow(new Date(Date.parse(expired.invitation.expiresAt)));
    cases.push(['expired', ben, expired.token]);
    const bodies = new Set<string>();
    for (const [name, who, token] of cases)
      for (const action of ['preview', 'accept', 'decline'] as const) {
        const response = await who.redeem(action, token);
        expect(response.statusCode, `${name} ${action}`).toBe(404);
        expectNoSecret(response.body, token);
        bodies.add(response.body);
      }
    expect([...bodies]).toEqual([JSON.stringify(invalid)]);
    expect((await anna.redeem('decline', own.token)).statusCode).toBe(404);
    // Nothing of the above granted access.
    expect((await ben.readRaw(streamId)).statusCode).toBe(403);
  });

  it('compares against the stored expiry: valid until just before, invalid exactly at it', async () => {
    const { f, anna, ben } = await threeAccounts();
    const streamId = await anna.createStream('Einkauf');
    const { token, invitation } = await anna.invite(streamId);
    const expiry = Date.parse(invitation.expiresAt);
    f.setNow(new Date(expiry - 1));
    expect((await ben.preview(token)).relation).toBe('invitee');
    f.setNow(new Date(expiry));
    expect((await ben.redeem('accept', token)).statusCode).toBe(404);
    // An expired link is not open: it is not listed and can be replaced.
    expect((await anna.overview())[0]?.openInvitations ?? []).toEqual([]);
    expect(f.invitationRows()[0]).toMatchObject({ status: 'pending' });
  });

  it('limits open links to 20 per stream; expired and revoked links do not count', async () => {
    const { f, anna } = await threeAccounts();
    const streamId = await anna.createStream('Einkauf');
    const first = await anna.invite(streamId);
    for (let index = 1; index < 20; index++) await anna.invite(streamId);
    const full = await anna.inviteRaw(streamId);
    expect(full.statusCode).toBe(409);
    expect(full.json<{ error: { code: string } }>().error.code).toBe(
      'INVITATION_LIMIT',
    );
    await anna.revokeInvitation(streamId, first.invitation.invitationId);
    await anna.invite(streamId);
    f.setNow(new Date(Date.parse(first.invitation.expiresAt) + 60_000));
    // All 20 expired now; a new link is possible at any time.
    expect((await anna.inviteRaw(streamId)).statusCode).toBe(201);
  });

  it('limits members to 20 including the owner, at creation and again at accept', async () => {
    const { f, anna, ben } = await threeAccounts();
    const streamId = await anna.createStream('Einkauf');
    const pending = await anna.invite(streamId);
    const db = f.raw();
    const insertUser = db.prepare(
      `INSERT INTO users (id, username, username_normalized, password_hash, auth_generation, standard_stream_id, created_at)
       VALUES (?, ?, ?, 'fixture-hash', 1, NULL, '2026-01-01T00:00:00.000Z')`,
    );
    const insertMember = db.prepare(
      `INSERT INTO stream_members (stream_id, user_id, role, created_at) VALUES (?, ?, 'editor', '2026-01-01T00:00:00.000Z')`,
    );
    for (let index = 0; index < 19; index++) {
      insertUser.run(`filler-${index}`, `filler${index}`, `filler${index}`);
      insertMember.run(streamId, `filler-${index}`);
    }
    db.close();
    const atAccept = await ben.redeem('accept', pending.token);
    expect(atAccept.statusCode).toBe(409);
    expect(atAccept.json<{ error: { code: string } }>().error.code).toBe(
      'MEMBER_LIMIT',
    );
    // The link stays open.
    expect((await ben.preview(pending.token)).relation).toBe('invitee');
    const atCreate = await anna.inviteRaw(streamId);
    expect(atCreate.json<{ error: { code: string } }>().error.code).toBe(
      'MEMBER_LIMIT',
    );
    expect(f.memberRows(streamId)).toHaveLength(20);
  });

  it('limits preview, accept and decline together per account with Retry-After', async () => {
    const { f, anna, ben, carla } = await threeAccounts();
    const streamId = await anna.createStream('Einkauf');
    const { token } = await anna.invite(streamId);
    const start = new Date();
    f.setNow(start);
    for (let index = 0; index < 20; index++)
      expect(
        (
          await ben.redeem(
            (['preview', 'accept', 'decline'] as const)[index % 3]!,
            unknownInvitation(),
          )
        ).statusCode,
      ).toBe(404);
    const limited = await ben.redeem('preview', token);
    expect(limited.statusCode).toBe(429);
    expect(limited.json<{ error: { code: string } }>().error.code).toBe(
      'RATE_LIMITED',
    );
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expectNoSecret(limited.body, token);
    // Another account has its own budget; the window ends after 15 minutes.
    expect((await carla.preview(token)).relation).toBe('invitee');
    f.setNow(new Date(start.getTime() + 15 * 60 * 1_000 + 1));
    expect((await ben.preview(token)).relation).toBe('invitee');
  });

  it('limits link creation to 30 per hour and account', async () => {
    const { f, anna } = await threeAccounts();
    const streamId = await anna.createStream('Einkauf');
    f.setNow(new Date());
    for (let index = 0; index < 30; index++) {
      const { invitation } = await anna.invite(streamId);
      await anna.revokeInvitation(streamId, invitation.invitationId);
    }
    const limited = await anna.inviteRaw(streamId);
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
  });
});

describe('rights matrix (ADR-30 §3)', () => {
  it('lets a member work on entries like the owner, but not manage the stream', async () => {
    const { f, anna, ben, carla } = await threeAccounts();
    const streamId = await f.share(anna, ben);
    // Create, edit, check, reorder, delete, undo – all as Ben.
    let state = await read(ben, streamId);
    expect(
      (await ben.mutate(streamId, state.precondition, item('Milch')))
        .statusCode,
    ).toBe(200);
    state = await read(ben, streamId);
    expect(
      (await ben.mutate(streamId, state.precondition, item('Brot'))).statusCode,
    ).toBe(200);
    state = await read(ben, streamId);
    const [milk, bread] = state.order;
    expect(
      (
        await ben.mutate(streamId, state.precondition, {
          kind: 'edit',
          entryId: milk!,
          type: 'item',
          content: {
            text: 'Hafermilch',
            checked: true,
            price: { amountMinor: 199, currency: 'EUR' },
          },
        })
      ).statusCode,
    ).toBe(200);
    state = await read(ben, streamId);
    expect(
      (
        await ben.mutate(streamId, state.precondition, {
          kind: 'reorder',
          order: [bread!, milk!],
        })
      ).statusCode,
    ).toBe(200);
    state = await read(ben, streamId);
    const deleteId = randomUUID();
    const deleted = await ben.mutate(
      streamId,
      state.precondition,
      { kind: 'delete', entryId: bread! },
      deleteId,
    );
    expect(deleted.statusCode).toBe(200);
    const undo = await ben.mutate(
      streamId,
      deleted.json<{ precondition: string }>().precondition,
      { kind: 'undo', deleteOperationId: deleteId },
    );
    expect(undo.statusCode).toBe(200);
    // Anna sees Ben's work; search covers the shared stream for both.
    expect(
      (await read(anna, streamId)).entries.map((e) => e.content.text),
    ).toEqual(['Brot', 'Hafermilch']);
    for (const who of [anna, ben])
      expect(
        (await who.search('Hafer')).json<{ hits: { streamId: string }[] }>()
          .hits[0]?.streamId,
      ).toBe(streamId);
    // Undo/resolve stay bound to the acting account.
    const annaUndo = await anna.mutate(
      streamId,
      (await read(anna, streamId)).precondition,
      { kind: 'undo', deleteOperationId: deleteId },
    );
    expect(annaUndo.statusCode).toBe(409);
    expect(
      (await anna.resolve(streamId, deleteId)).json<{ outcome: string }>()
        .outcome,
    ).toBe('cancelled');

    // Management stays with the owner.
    expect((await ben.rename(streamId, 'Neu')).statusCode).toBe(403);
    expect(
      (await ben.deleteRaw(streamId, (await read(ben, streamId)).precondition))
        .statusCode,
    ).toBe(403);
    expect((await ben.inviteRaw(streamId)).statusCode).toBe(403);
    expect((await ben.removeMember(streamId, 'anna')).statusCode).toBe(403);
    const open = await anna.invite(streamId);
    expect(
      (await ben.revokeInvitation(streamId, open.invitation.invitationId))
        .statusCode,
    ).toBe(403);
    expect((await ben.overview())[0]).not.toHaveProperty('openInvitations');
    expect((await anna.leave(streamId)).statusCode).toBe(409);
    expect((await anna.removeMember(streamId, 'ANNA')).statusCode).toBe(409);
    expect((await anna.rename(streamId, 'Wocheneinkauf')).statusCode).toBe(200);
    // A stranger is treated like for any foreign stream.
    expect((await carla.readRaw(streamId)).statusCode).toBe(403);
    expect(
      (await carla.mutate(streamId, state.precondition, item('x'))).statusCode,
    ).toBe(403);
    expect((await carla.leave(streamId)).statusCode).toBe(403);
    expect((await carla.inviteRaw(streamId)).statusCode).toBe(403);
    expect((await carla.removeMember(streamId, 'ben')).statusCode).toBe(403);
    expect(
      (await carla.revokeInvitation(streamId, open.invitation.invitationId))
        .statusCode,
    ).toBe(403);
    expect((await carla.search('Hafer')).json<{ hits: [] }>().hits).toEqual([]);
  });

  it('applies the stream-wide CAS to both accounts: stale write 409, success after re-read', async () => {
    const { f, anna, ben } = await threeAccounts();
    const streamId = await f.share(anna, ben);
    const seenByAnna = (await read(anna, streamId)).precondition;
    const seenByBen = (await read(ben, streamId)).precondition;
    expect(seenByAnna).toBe(seenByBen);
    expect(
      (await anna.mutate(streamId, seenByAnna, item('Anna'))).statusCode,
    ).toBe(200);
    const stale = await ben.mutate(streamId, seenByBen, item('Ben'));
    expect(stale.statusCode).toBe(409);
    expect(
      (
        await ben.mutate(
          streamId,
          (await read(ben, streamId)).precondition,
          item('Ben'),
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (await read(anna, streamId)).entries.map((e) => e.content.text),
    ).toEqual(['Anna', 'Ben']);
  });

  it('requires CSRF, Origin and a current session for every sharing command', async () => {
    const { f, anna, ben } = await threeAccounts();
    const streamId = await anna.createStream('Einkauf');
    const { token } = await anna.invite(streamId);
    const attempts = [
      { method: 'POST', url: `/v1/streams/${streamId}/invitations` },
      { method: 'POST', url: '/v1/invitations/preview', payload: { token } },
      { method: 'POST', url: '/v1/invitations/accept', payload: { token } },
      { method: 'POST', url: '/v1/invitations/decline', payload: { token } },
      { method: 'POST', url: `/v1/streams/${streamId}/leave` },
      { method: 'DELETE', url: `/v1/streams/${streamId}/members/ben` },
      {
        method: 'DELETE',
        url: `/v1/streams/${streamId}/invitations/inv_x`,
      },
    ] as const;
    for (const attempt of attempts) {
      const who = attempt.url.includes('/invitations/') ? ben : anna;
      const payload = 'payload' in attempt ? attempt.payload : {};
      const noCsrf = await f.app.inject({
        ...attempt,
        payload,
        headers: { origin: f.origin, cookie: who.cookie },
      });
      expect(noCsrf.statusCode, `${attempt.url} csrf`).toBe(403);
      const foreignOrigin = await f.app.inject({
        ...attempt,
        payload,
        headers: { ...who.headers, origin: 'https://evil.invalid' },
      });
      expect(foreignOrigin.statusCode, `${attempt.url} origin`).toBe(403);
      const noSession = await f.app.inject({
        ...attempt,
        payload,
        headers: {
          origin: f.origin,
          cookie: `dream_stream_csrf=${who.headers['x-dream-stream-csrf']}`,
          'x-dream-stream-csrf': who.headers['x-dream-stream-csrf'],
        },
      });
      expect(noSession.statusCode, `${attempt.url} session`).toBe(401);
      const bearer = await f.app.inject({
        ...attempt,
        payload,
        headers: {
          ...who.headers,
          authorization: `Bearer ${unknownInvitation()}`,
        },
      });
      expect(bearer.statusCode, `${attempt.url} bearer`).toBe(400);
    }
    expect(
      (await f.app.inject({ method: 'GET', url: '/v1/sharing' })).statusCode,
    ).toBe(401);
    // A password change (new auth generation) ends the session everywhere.
    f.raw()
      .prepare(
        "UPDATE users SET auth_generation = auth_generation + 1 WHERE username = 'ben'",
      )
      .run();
    expect((await ben.redeem('accept', token)).statusCode).toBe(401);
    // An expired session too, and the link stayed untouched by all of it.
    f.setNow(new Date(Date.now() + 400 * 24 * 60 * 60 * 1_000));
    expect((await anna.inviteRaw(streamId)).statusCode).toBe(401);
    expect(f.invitationRows()).toHaveLength(1);
    expect(f.invitationRows()[0]).toMatchObject({ status: 'pending' });
  });
});

describe('end of membership', () => {
  it('ends access at once for a removed member: read, write, search, resolve, undo, agent', async () => {
    const { f, anna, ben } = await threeAccounts();
    const streamId = await f.share(anna, ben);
    const agent = await ben.createToken({
      scopes: ['read', 'create', 'delete'],
      deleteAcknowledged: true,
    });
    let state = await read(ben, streamId);
    await ben.mutate(streamId, state.precondition, item('Geheimtipp'));
    state = await read(ben, streamId);
    const deleteId = randomUUID();
    const deleted = await ben.mutate(
      streamId,
      state.precondition,
      { kind: 'delete', entryId: state.order[0]! },
      deleteId,
    );
    expect(deleted.statusCode).toBe(200);
    expect(
      (await f.agent(agent.token, `/v1/agent/streams/${streamId}/entries`))
        .statusCode,
    ).toBe(200);

    expect((await anna.removeMember(streamId, 'Ben')).statusCode).toBe(204);
    expect((await ben.readRaw(streamId)).statusCode).toBe(403);
    expect(
      (await ben.mutate(streamId, state.precondition, item('x'))).statusCode,
    ).toBe(403);
    expect(
      (
        await ben.mutate(
          streamId,
          deleted.json<{ precondition: string }>().precondition,
          { kind: 'undo', deleteOperationId: deleteId },
        )
      ).statusCode,
    ).toBe(403);
    expect((await ben.resolve(streamId, deleteId)).statusCode).toBe(403);
    expect((await ben.search('Geheim')).json<{ hits: [] }>().hits).toEqual([]);
    expect((await ben.streams()).map((s) => s.streamId)).not.toContain(
      streamId,
    );
    expect((await ben.overview()).map((s) => s.streamId)).not.toContain(
      streamId,
    );
    for (const url of [
      `/v1/agent/streams/${streamId}/entries`,
      `/v1/agent/streams/${streamId}/state`,
    ])
      expect((await f.agent(agent.token, url)).statusCode, url).toBe(403);
    expect(
      (
        await f.agentPost(
          agent.token,
          `/v1/agent/streams/${streamId}/mutations`,
          {
            operationId: randomUUID(),
            precondition: state.precondition,
            command: item('x'),
          },
        )
      ).statusCode,
    ).toBe(403);
    expect(
      (await f.agent(agent.token, '/v1/agent/streams'))
        .json<{ streams: { streamId: string }[] }>()
        .streams.map((s) => s.streamId),
    ).not.toContain(streamId);
    expect(f.invitationRows()[0]).toMatchObject({
      status: 'accepted',
      end_reason: 'removed',
    });
  });

  it('answers removal uniformly and revokes open links only on request', async () => {
    const { f, anna, ben, carla } = await threeAccounts();
    const streamId = await f.share(anna, ben);
    const open = await anna.invite(streamId);
    for (const name of ['nobody', 'carla', 'ben', 'ben'])
      expect((await anna.removeMember(streamId, name)).statusCode, name).toBe(
        204,
      );
    expect((await anna.overview())[0]?.openInvitations).toHaveLength(1);
    expect((await anna.removeMember(streamId, 'carla', true)).statusCode).toBe(
      204,
    );
    expect(await anna.overview()).toEqual([]);
    expect((await carla.redeem('accept', open.token)).statusCode).toBe(404);
    expect((await ben.readRaw(streamId)).statusCode).toBe(403);
    const rows = f.invitationRows();
    expect(rows[0]).toMatchObject({
      status: 'accepted',
      end_reason: 'removed',
    });
    expect(rows[1]).toMatchObject({ status: 'revoked' });
  });

  it('never re-inserts a membership from the same link after leaving; a new link starts a new membership', async () => {
    const { f, anna, ben } = await threeAccounts();
    const streamId = await anna.createStream('Einkauf');
    const first = await anna.invite(streamId);
    await ben.accept(first.token);
    const joinedAt = f.memberRows(streamId)[1]!.created_at;
    expect((await ben.leave(streamId)).statusCode).toBe(204);
    expect((await ben.leave(streamId)).statusCode).toBe(403);
    const again = await ben.redeem('accept', first.token);
    expect(again.statusCode).toBe(404);
    expect((await ben.redeem('preview', first.token)).statusCode).toBe(404);
    expect(f.memberRows(streamId)).toHaveLength(1);
    expect(f.invitationRows()[0]).toMatchObject({ end_reason: 'left' });
    f.setNow(new Date(Date.parse(joinedAt) + 60_000));
    const second = await anna.invite(streamId);
    expect(await ben.accept(second.token)).toEqual({
      outcome: 'joined',
      streamId,
    });
    expect(f.memberRows(streamId)[1]!.created_at > joinedAt).toBe(true);
  });

  it('owner deletes a shared stream while the member writes: memberships end, links revoked', async () => {
    const { f, anna, ben, carla } = await threeAccounts();
    const streamId = await f.share(anna, ben);
    const open = await anna.invite(streamId);
    const seenByBen = (await read(ben, streamId)).precondition;
    expect(
      (
        await anna.deleteRaw(
          streamId,
          (await read(anna, streamId)).precondition,
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (await ben.mutate(streamId, seenByBen, item('zu spät'))).statusCode,
    ).toBe(403);
    expect((await ben.readRaw(streamId)).statusCode).toBe(403);
    expect((await ben.streams()).map((s) => s.streamId)).not.toContain(
      streamId,
    );
    expect((await carla.redeem('accept', open.token)).statusCode).toBe(404);
    const rows = f.invitationRows();
    expect(rows[0]).toMatchObject({ end_reason: 'stream_deleted' });
    expect(rows[1]).toMatchObject({ status: 'revoked' });
    expect(f.memberRows(streamId).map((row) => row.role)).toEqual(['owner']);
    expect(await anna.overview()).toEqual([]);
  });
});

describe('agent tokens on shared streams (ADR-30 §7, decision 5)', () => {
  it('a token without selection sees a stream joined later, like an own stream', async () => {
    const { f, anna, ben } = await threeAccounts();
    const all = await ben.createToken({ scopes: ['read', 'create'] });
    const streamId = await f.share(anna, ben);
    const list = await f.agent(all.token, '/v1/agent/streams');
    expect(
      list
        .json<{ streams: { streamId: string }[] }>()
        .streams.map((s) => s.streamId),
    ).toContain(streamId);
    const state = await f.agent(
      all.token,
      `/v1/agent/streams/${streamId}/state`,
    );
    expect(state.statusCode).toBe(200);
    expect(
      (
        await f.agentPost(
          all.token,
          `/v1/agent/streams/${streamId}/mutations`,
          {
            operationId: randomUUID(),
            precondition: state.json<{ precondition: string }>().precondition,
            command: item('vom Agenten'),
          },
        )
      ).statusCode,
    ).toBe(200);
    expect((await read(anna, streamId)).entries[0]?.content.text).toBe(
      'vom Agenten',
    );
    expect(
      (await f.agent(all.token, '/v1/agent/whoami')).json<{
        streamIds: null;
      }>().streamIds,
    ).toBeNull();
  });

  it('keeps an old selection ineffective after leaving and re-joining, also with the clock set back', async () => {
    const { f, anna, ben } = await threeAccounts();
    const start = Date.now();
    f.setNow(new Date(start));
    const streamId = await f.share(anna, ben);
    f.setNow(new Date(start + 1_000));
    const selected = await ben.createToken({
      scopes: ['read'],
      streamIds: [streamId],
    });
    const entries = `/v1/agent/streams/${streamId}/entries`;
    expect((await f.agent(selected.token, entries)).statusCode).toBe(200);
    expect((await ben.leave(streamId)).statusCode).toBe(204);
    expect((await f.agent(selected.token, entries)).statusCode).toBe(403);
    // Re-join with the clock set back before the token was created.
    f.setNow(new Date(start + 500));
    const again = await anna.invite(streamId);
    await ben.accept(again.token);
    expect(f.memberRows(streamId)[1]!.created_at).toBe(
      new Date(Date.parse(selected.agentToken.createdAt) + 1).toISOString(),
    );
    // The app learns the new start (token list hint), the owner has none.
    expect(await ben.joined()).toEqual([
      { streamId, joinedAt: f.memberRows(streamId)[1]!.created_at },
    ]);
    expect(await anna.joined()).toEqual([]);
    expect((await f.agent(selected.token, entries)).statusCode).toBe(403);
    expect(
      (await f.agent(selected.token, '/v1/agent/whoami')).json<{
        streamIds: string[];
      }>().streamIds,
    ).toEqual([]);
    expect(
      (await f.agent(selected.token, '/v1/agent/streams')).json<{
        streams: [];
      }>().streams,
    ).toEqual([]);
    // The stored selection stays complete and schema-valid (minItems 1).
    const { body } = await ben.listTokens();
    expect(
      body.agentTokens.find(
        (token) => token.tokenId === selected.agentToken.tokenId,
      )?.streamIds,
    ).toEqual([streamId]);
    // A token created now – clock still set back – does work.
    const fresh = await ben.createToken({
      name: 'Neu',
      scopes: ['read'],
      streamIds: [streamId],
    });
    expect(fresh.agentToken.createdAt).toBe(
      f.memberRows(streamId)[1]!.created_at,
    );
    expect(
      (await f.agent(fresh.token, `/v1/agent/streams/${streamId}/entries`))
        .statusCode,
    ).toBe(200);
  });

  it('an open link grants no read, search or agent access', async () => {
    const { anna, ben, f } = await threeAccounts();
    const all = await ben.createToken({ scopes: ['read'] });
    const streamId = await anna.createStream('Einkauf');
    await anna.createItem(streamId, 'Geheimtipp');
    const { token } = await anna.invite(streamId);
    expect((await ben.preview(token)).relation).toBe('invitee');
    expect((await ben.readRaw(streamId)).statusCode).toBe(403);
    expect((await ben.search('Geheim')).json<{ hits: [] }>().hits).toEqual([]);
    expect(
      (await f.agent(all.token, `/v1/agent/streams/${streamId}/entries`))
        .statusCode,
    ).toBe(403);
  });
});
