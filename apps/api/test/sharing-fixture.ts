import { randomBytes, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import type {
  InvitationCreateResponse,
  OnlineMutationRequest,
  SharingOverviewResponse,
  StreamsListResponse,
} from '@dream-stream/contracts';
import type { BuildAppOptions } from '../src/app.js';
import { fixture, origin, sha256, validator } from './agent-fixture.js';

/**
 * ADR-30 API fixture on top of the agent fixture: real SQLite file, real
 * app, accounts registered through the API, invitation tokens generated at
 * runtime only.
 */
export const unknownInvitation = () =>
  `dsl_inv_${randomBytes(32).toString('base64url')}`;

const validCreate = validator('invitations.create');
const validOverview = validator('sharing.overview');
const validPreview = validator('invitations.preview');
const validAccept = validator('invitations.accept');

type BaseFixture = ReturnType<typeof fixture>;
export type Member = Awaited<ReturnType<typeof createMember>>;

async function createMember(f: BaseFixture, username: string) {
  const account = await f.account(username);
  const { headers, cookie } = account;
  const inject = f.app.inject.bind(f.app);
  const invite = async (streamId: string) => {
    const response = await inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/invitations`,
      headers,
      payload: {},
    });
    expect(response.statusCode, response.body).toBe(201);
    const body = response.json<InvitationCreateResponse>();
    expect(validCreate(body)).toBe(true);
    return body;
  };
  const inviteRaw = (streamId: string) =>
    inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/invitations`,
      headers,
      payload: {},
    });
  const redeem = (
    action: 'preview' | 'accept' | 'decline',
    token: string,
    extra: Record<string, string> = {},
  ) =>
    inject({
      method: 'POST',
      url: `/v1/invitations/${action}`,
      headers: { ...headers, ...extra },
      payload: { token },
    });
  const accept = async (token: string) => {
    const response = await redeem('accept', token);
    expect(response.statusCode, response.body).toBe(200);
    const body = response.json<{ outcome: string; streamId: string }>();
    expect(validAccept(body)).toBe(true);
    return body;
  };
  const preview = async (token: string) => {
    const response = await redeem('preview', token);
    expect(response.statusCode, response.body).toBe(200);
    const body = response.json<{ relation: string }>();
    expect(validPreview(body)).toBe(true);
    return body;
  };
  const overview = async () => {
    const response = await inject({
      method: 'GET',
      url: '/v1/sharing',
      headers: { cookie },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json<SharingOverviewResponse>();
    expect(validOverview(body)).toBe(true);
    return body.streams;
  };
  /** Membership start of every joined stream (`GET /v1/sharing`). */
  const joined = async () => {
    const response = await inject({
      method: 'GET',
      url: '/v1/sharing',
      headers: { cookie },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json<SharingOverviewResponse>();
    expect(validOverview(body)).toBe(true);
    return body.joined;
  };
  const streams = async () =>
    (
      await inject({ method: 'GET', url: '/v1/streams', headers: { cookie } })
    ).json<StreamsListResponse>().streams;
  const readRaw = (streamId: string) =>
    inject({
      method: 'GET',
      url: `/v1/streams/${streamId}/entries`,
      headers: { cookie },
    });
  const mutate = (
    streamId: string,
    precondition: string,
    command: OnlineMutationRequest['command'],
    operationId: string = randomUUID(),
  ) =>
    inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/mutations`,
      headers,
      payload: { operationId, precondition, command },
    });
  const resolve = (streamId: string, operationId: string) =>
    inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/mutations/resolve`,
      headers,
      payload: { operationId },
    });
  const search = (q: string) =>
    inject({
      method: 'GET',
      url: `/v1/search?q=${encodeURIComponent(q)}`,
      headers: { cookie },
    });
  const revokeInvitation = (streamId: string, invitationId: string) =>
    inject({
      method: 'DELETE',
      url: `/v1/streams/${streamId}/invitations/${invitationId}`,
      headers,
      payload: {},
    });
  const removeMember = (
    streamId: string,
    username: string,
    revokeOpen = false,
  ) =>
    inject({
      method: 'DELETE',
      url: `/v1/streams/${streamId}/members/${username}${revokeOpen ? '?revokeOpenInvitations=1' : ''}`,
      headers,
      payload: {},
    });
  const leave = (streamId: string) =>
    inject({
      method: 'POST',
      url: `/v1/streams/${streamId}/leave`,
      headers,
      payload: {},
    });
  const rename = (streamId: string, name: string) =>
    inject({
      method: 'PATCH',
      url: `/v1/streams/${streamId}`,
      headers,
      payload: { name },
    });
  const deleteRaw = async (streamId: string, precondition: string) =>
    inject({
      method: 'DELETE',
      url: `/v1/streams/${streamId}`,
      headers,
      payload: { precondition },
    });
  return {
    ...account,
    username,
    invite,
    inviteRaw,
    redeem,
    accept,
    preview,
    overview,
    joined,
    streams,
    readRaw,
    mutate,
    resolve,
    search,
    revokeInvitation,
    removeMember,
    leave,
    rename,
    deleteRaw,
  };
}

export function sharingFixture(options: Partial<BuildAppOptions> = {}) {
  const f = fixture(options);
  const member = (username: string) => createMember(f, username);
  /** Owner creates a stream and `joiner` accepts a fresh link to it. */
  const share = async (owner: Member, joiner: Member, name = 'Einkauf') => {
    const streamId = await owner.createStream(name);
    const { token } = await owner.invite(streamId);
    expect(await joiner.accept(token)).toEqual({
      outcome: 'joined',
      streamId,
    });
    return streamId;
  };
  const invitationRows = () =>
    f
      .raw()
      .prepare('SELECT * FROM stream_invitations ORDER BY rowid')
      .all() as Record<string, unknown>[];
  const memberRows = (streamId: string) =>
    f
      .raw()
      .prepare(
        `SELECT users.username, stream_members.role, stream_members.created_at
         FROM stream_members JOIN users ON users.id = stream_members.user_id
         WHERE stream_id = ? ORDER BY stream_members.created_at`,
      )
      .all(streamId) as {
      username: string;
      role: string;
      created_at: string;
    }[];
  return { ...f, member, share, invitationRows, memberRows, origin, sha256 };
}

export const item = (text: string) =>
  ({
    kind: 'create',
    type: 'item',
    content: { text, checked: false },
  }) as const;
