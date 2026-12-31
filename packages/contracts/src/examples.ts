/**
 * Executable contract examples live in this subpath export
 * (`@dream-stream/contracts/examples`) so the web app never bundles them
 * (#191). Contract and server tests import them from here.
 */
import type {
  AgentTokenSummary,
  ContractExample,
  InvitationSummary,
  RouteId,
} from './index.js';

const exampleAgentToken = {
  tokenId: 'tok_example',
  name: 'Hermann',
  scopes: ['read'],
  streamIds: ['stream-1'],
  createdAt: '2030-01-01T00:00:00.000Z',
  expiresAt: '2030-07-01T00:00:00.000Z',
  lastUsedAt: '2030-01-02T08:15:00.000Z',
} as const satisfies AgentTokenSummary;

const exampleInvitation = {
  invitationId: 'inv_example',
  createdAt: '2030-01-01T00:00:00.000Z',
  expiresAt: '2030-01-15T00:00:00.000Z',
} as const satisfies InvitationSummary;

/** Synthetic IDs in the server's forms for the image routes (ADR-31). */
const exampleStreamUuid = 'stream-00000000-0000-4000-8000-000000000001';
const exampleImageUuid = '00000000-0000-4000-8000-0000000000a1';

/**
 * Executable examples are intentionally synthetic. They document validation
 * boundaries; they do not assert that contract-only routes are available.
 */
export const contractExamples = {
  'streams.mutate': {
    validRequest: {
      operationId: 'op-1',
      precondition: 'version-1',
      command: {
        kind: 'create',
        type: 'item',
        content: {
          text: 'Example',
          checked: false,
          price: { amountMinor: 1299, currency: 'EUR' },
          due: { date: '2026-11-17' },
        },
      },
    },
    invalidRequest: {
      operationId: 'op-1',
      command: { kind: 'create', type: 'item', content: { text: 'Example' } },
    },
    validResponse: {
      operationId: 'op-1',
      outcome: 'applied',
      precondition: 'version-2',
      undo: null,
    },
  },
  'streams.resolve': {
    validRequest: { operationId: 'op-1' },
    invalidRequest: { operationId: '' },
    validResponse: {
      operationId: 'op-1',
      outcome: 'cancelled',
      precondition: 'version-1',
      undo: null,
    },
  },
  'streams.scopedEntries': {
    validRequest: { streamId: 'stream-1' },
    invalidRequest: { streamId: 'stream-1', precondition: 'version-1' },
    validResponse: {
      precondition: 'version-1',
      revision: '2',
      orderRevision: '1',
      order: ['entry-1'],
      entries: [
        {
          entryId: 'entry-1',
          streamId: 'stream-1',
          type: 'item',
          createdAt: '2030-01-01T00:00:00.000Z',
          content: { text: 'Milch', checked: false },
        },
      ],
      epoch: 'epoch-1',
      orderPrecondition: '1-Q2xhc3NpY09yZGVyVG9rZW',
      entryPreconditions: { 'entry-1': '2-RW50cnlUb2tlbkV4YW1wbG' },
    },
  },
  'streams.attributedEntries': {
    validRequest: { streamId: 'stream-1', include: 'creators' },
    invalidRequest: { streamId: 'stream-1', include: 'creatorIds' },
    validResponse: {
      precondition: 'version-1',
      revision: '3',
      orderRevision: '2',
      order: ['entry-1', 'entry-2'],
      entries: [
        {
          entryId: 'entry-1',
          streamId: 'stream-1',
          type: 'item',
          createdAt: '2030-01-01T00:00:00.000Z',
          content: { text: 'Milch', checked: false },
        },
        {
          entryId: 'entry-2',
          streamId: 'stream-1',
          type: 'item',
          createdAt: '2030-01-01T00:01:00.000Z',
          content: { text: 'Brot', checked: true },
        },
      ],
      epoch: 'epoch-1',
      orderPrecondition: '2-Q2xhc3NpY09yZGVyVG9rZW',
      entryPreconditions: {
        'entry-1': '2-RW50cnlUb2tlbkV4YW1wbG',
        'entry-2': '3-RW50cnlUb2tlbkV4YW1wbG',
      },
      creators: {
        'entry-1': { self: true, name: 'nils' },
        'entry-2': { self: false, name: 'anna' },
      },
    },
  },
  'streams.scopedMutate': {
    validRequest: {
      operationId: 'op-2',
      precondition: {
        scope: 'entries',
        entries: { 'entry-1': '2-RW50cnlUb2tlbkV4YW1wbG' },
      },
      command: {
        kind: 'edit',
        entryId: 'entry-1',
        type: 'item',
        content: { text: 'Hafermilch', checked: true },
      },
    },
    // A create carries only the epoch; an entry token does not fit it.
    invalidRequest: {
      operationId: 'op-2',
      precondition: {
        scope: 'entries',
        entries: { 'entry-1': '2-RW50cnlUb2tlbkV4YW1wbG' },
      },
      command: {
        kind: 'create',
        type: 'item',
        content: { text: 'Brot', checked: false },
      },
    },
    validResponse: {
      operationId: 'op-2',
      outcome: 'applied',
      precondition: 'version-3',
      undo: null,
    },
  },
  health: {
    validRequest: {},
    invalidRequest: { unexpected: true },
    validResponse: { status: 'ok' },
  },
  'auth.register': {
    validRequest: { username: 'Name-01', password: ' ' },
    invalidRequest: { username: 'no space', password: ' ' },
    validResponse: {
      accountId: 'account-1',
      defaultStreamId: 'stream-1',
      authenticationGeneration: '1',
    },
  },
  'auth.login': {
    validRequest: { username: 'Name-01', password: ' ' },
    invalidRequest: { username: 'ab', password: ' ' },
    validResponse: {
      accountId: 'account-1',
      defaultStreamId: 'stream-1',
      authenticationGeneration: '1',
      sessionExpiresAt: '2030-01-01T00:00:00Z',
    },
  },
  'auth.session': {
    validRequest: {},
    invalidRequest: { token: 'not-a-contract-field' },
    validResponse: {
      accountId: 'account-1',
      defaultStreamId: 'stream-1',
      authenticationGeneration: '1',
      sessionExpiresAt: '2030-01-01T00:00:00Z',
    },
  },
  'auth.logout': {
    validRequest: {},
    invalidRequest: { token: 'not-a-contract-field' },
    validResponse: { loggedOut: true },
  },
  'auth.password-reset': {
    validRequest: { accountId: 'account-1', password: ' ' },
    invalidRequest: { accountId: 'account-1', password: '' },
    validResponse: { accountId: 'account-1', authenticationGeneration: '1' },
  },
  'streams.list': {
    validRequest: {},
    invalidRequest: { page: 1 },
    validResponse: {
      streams: [
        {
          streamId: 'stream-1',
          name: 'Standardstream',
          createdAt: '2030-01-01T00:00:00Z',
          lastActivityAt: '2030-01-01T00:00:00.000Z',
          role: 'owner',
          revision: '0',
          orderRevision: '0',
        },
      ],
    },
  },
  'streams.create': {
    validRequest: { name: 'Filme & Serien' },
    invalidRequest: { name: ' ' },
    validResponse: {
      stream: {
        streamId: 'stream-2',
        name: 'Filme & Serien',
        createdAt: '2030-01-01T00:00:00Z',
        lastActivityAt: '2030-01-01T00:00:00.000Z',
        role: 'owner',
        revision: '0',
        orderRevision: '0',
      },
    },
  },
  'streams.rename': {
    validRequest: { streamId: 'stream-2', name: 'Einkauf' },
    invalidRequest: { streamId: 'stream-2', name: 'Einkauf ' },
    validResponse: {
      stream: {
        streamId: 'stream-2',
        name: 'Einkauf',
        createdAt: '2030-01-01T00:00:00Z',
        lastActivityAt: '2030-01-01T00:00:00.000Z',
        role: 'owner',
        revision: '0',
        orderRevision: '0',
      },
    },
  },
  'streams.delete': {
    validRequest: { streamId: 'stream-2', precondition: 'version-1' },
    invalidRequest: { streamId: 'stream-2' },
    validResponse: { deleted: true, streamId: 'stream-2' },
  },
  'streams.entries': {
    validRequest: { streamId: 'stream-1' },
    invalidRequest: { streamId: '' },
    validResponse: {
      precondition: 'version-1',
      revision: '0',
      orderRevision: '1',
      order: ['entry-1'],
      entries: [
        {
          entryId: 'entry-1',
          streamId: 'stream-1',
          type: 'item',
          createdAt: '2030-01-01T00:00:00.000Z',
          content: {
            text: 'Milch',
            checked: false,
            price: { amountMinor: 199, currency: 'EUR' },
            due: { at: '2026-11-17T13:30:00Z', zone: 'Europe/Berlin' },
          },
        },
      ],
    },
  },
  'links.preview': {
    validRequest: { url: 'https://example.com/article' },
    invalidRequest: { url: 'javascript:alert(1)' },
    validResponse: {
      url: 'https://example.com/article',
      title: 'Example',
      description: null,
      siteName: 'Example',
      image: {
        id: '0123456789abcdef0123456789abcdef',
        kind: 'photo',
        width: 1200,
        height: 630,
      },
    },
  },
  'search.entries': {
    validRequest: { q: 'Äpfel' },
    invalidRequest: { q: ' Äpfel' },
    validResponse: {
      hits: [
        {
          streamId: 'stream-1',
          streamName: 'Einkauf',
          entryId: 'entry-1',
          type: 'item',
          checked: false,
          text: 'Grüne äpfel und Birnen',
        },
        {
          streamId: 'stream-2',
          streamName: 'Garten',
          entryId: 'entry-2',
          type: 'heading',
          checked: null,
          text: 'Äpfel ernten',
        },
      ],
      truncated: false,
    },
  },
  'agentTokens.list': {
    validRequest: {},
    invalidRequest: { includeRevoked: true },
    validResponse: { agentTokens: [exampleAgentToken] },
  },
  'agentTokens.create': {
    validRequest: {
      name: 'Hermann',
      scopes: ['read', 'create', 'delete'],
      streamIds: ['stream-1'],
      expiresAt: '2030-07-01T00:00:00.000Z',
      password: ' ',
      deleteAcknowledged: true,
    },
    invalidRequest: {
      name: 'Hermann',
      scopes: [],
      streamIds: null,
      expiresAt: null,
      password: ' ',
    },
    validResponse: {
      agentToken: exampleAgentToken,
      // Synthetic, never a real token (ADR-28 §7: no tokens in fixtures).
      token: `dsl_at_${'x'.repeat(43)}`,
    },
  },
  'agentTokens.revoke': {
    validRequest: { tokenId: 'tok_example' },
    invalidRequest: { tokenId: 'not-a-token-id' },
    validResponse: { revoked: true, tokenId: 'tok_example' },
  },
  'agentTokens.revokeAll': {
    validRequest: {},
    invalidRequest: { password: ' ' },
    validResponse: { revokedCount: 2 },
  },
  'agent.whoami': {
    validRequest: {},
    invalidRequest: { tokenId: 'tok_example' },
    validResponse: {
      tokenId: 'tok_example',
      name: 'Hermann',
      scopes: ['read'],
      streamIds: null,
      expiresAt: null,
    },
  },
  'agent.streams': {
    validRequest: {},
    invalidRequest: { all: true },
    validResponse: {
      streams: [
        {
          streamId: 'stream-1',
          name: 'Einkauf',
          createdAt: '2030-01-01T00:00:00Z',
          lastActivityAt: '2030-01-01T00:00:00.000Z',
          role: 'owner',
          revision: '0',
          orderRevision: '0',
        },
      ],
    },
  },
  'agent.entries': {
    validRequest: { streamId: 'stream-1' },
    invalidRequest: { streamId: '../stream-1' },
    validResponse: {
      precondition: 'version-1',
      revision: '0',
      orderRevision: '0',
      order: [],
      entries: [],
    },
  },
  // #382: a token without the scope `images` gets the 403 below.
  'agent.images.index': {
    validRequest: { streamId: exampleStreamUuid },
    invalidRequest: { streamId: 'stream-1' },
    validResponse: {
      revision: '7',
      images: [
        {
          entryId: 'entry-1',
          imageId: exampleImageUuid,
          position: 0,
          width: 2048,
          height: 1536,
        },
      ],
    },
    forbiddenResponse: {
      error: { code: 'FORBIDDEN', message: 'Scope required: images' },
    },
  },
  'agent.images.get': {
    validRequest: {
      streamId: exampleStreamUuid,
      imageId: exampleImageUuid,
      variant: 'thumb',
    },
    invalidRequest: {
      streamId: exampleStreamUuid,
      imageId: exampleImageUuid,
      variant: 'original',
    },
    validResponse: 'RIFF…WEBP',
    forbiddenResponse: {
      error: { code: 'FORBIDDEN', message: 'Scope required: images' },
    },
  },
  'agent.search': {
    validRequest: { q: 'Milch' },
    invalidRequest: { q: '' },
    validResponse: { hits: [], truncated: false },
  },
  'agent.state': {
    validRequest: { streamId: 'stream-1' },
    invalidRequest: { streamId: '../stream-1' },
    validResponse: {
      precondition: 'version-1',
      entries: [
        { entryId: 'entry-1', type: 'item' },
        { entryId: 'entry-2', type: 'heading' },
      ],
    },
  },
  'agent.mutate': {
    validRequest: {
      operationId: 'op-1',
      precondition: 'version-1',
      command: {
        kind: 'edit',
        entryId: 'entry-1',
        type: 'item',
        content: {
          text: 'Example',
          checked: true,
          price: { amountMinor: 950, currency: 'CHF' },
          due: { at: '2026-11-17T13:30:00Z', zone: 'Europe/Berlin' },
        },
      },
    },
    invalidRequest: {
      operationId: 'op-1',
      precondition: 'version-1',
      command: { kind: 'check', entryId: 'entry-1', checked: true },
    },
    validResponse: {
      operationId: 'op-1',
      outcome: 'applied',
      precondition: 'version-2',
      undo: null,
    },
  },
  'agent.resolve': {
    validRequest: { operationId: 'op-1' },
    invalidRequest: { operationId: '' },
    validResponse: {
      operationId: 'op-1',
      outcome: 'cancelled',
      precondition: 'version-1',
      undo: null,
    },
  },
  // ADR-30: synthetic invitation token (all `x`), never a real-looking one.
  'sharing.overview': {
    validRequest: {},
    invalidRequest: { streamId: 'stream-1' },
    validResponse: {
      streams: [
        {
          streamId: 'stream-1',
          ownerName: 'anna',
          members: ['ben'],
          openInvitations: [exampleInvitation],
        },
        { streamId: 'stream-2', ownerName: 'carla', members: ['anna'] },
      ],
      joined: [{ streamId: 'stream-2', joinedAt: '2030-01-02T00:00:00.000Z' }],
    },
  },
  'invitations.create': {
    validRequest: { streamId: 'stream-1' },
    invalidRequest: { streamId: 'stream-1', invitee: 'ben' },
    validResponse: {
      invitation: exampleInvitation,
      token: `dsl_inv_${'x'.repeat(43)}`,
    },
  },
  'invitations.revoke': {
    validRequest: { streamId: 'stream-1', invitationId: 'inv_example' },
    invalidRequest: { streamId: 'stream-1', invitationId: 'tok_example' },
    validResponse: null,
  },
  'invitations.preview': {
    validRequest: { token: `dsl_inv_${'x'.repeat(43)}` },
    invalidRequest: { token: 'dsl_inv_short' },
    validResponse: {
      streamName: 'Einkauf',
      inviterName: 'anna',
      expiresAt: '2030-01-15T00:00:00.000Z',
      relation: 'invitee',
    },
  },
  'invitations.accept': {
    validRequest: { token: `dsl_inv_${'x'.repeat(43)}` },
    invalidRequest: { token: `dsl_at_${'x'.repeat(43)}` },
    validResponse: { outcome: 'joined', streamId: 'stream-1' },
  },
  'invitations.decline': {
    validRequest: { token: `dsl_inv_${'x'.repeat(43)}` },
    invalidRequest: {},
    validResponse: null,
  },
  'members.remove': {
    validRequest: {
      streamId: 'stream-1',
      username: 'ben',
      revokeOpenInvitations: '1',
    },
    invalidRequest: {
      streamId: 'stream-1',
      username: 'ben',
      revokeOpenInvitations: 'true',
    },
    validResponse: null,
  },
  'streams.leave': {
    validRequest: { streamId: 'stream-1' },
    invalidRequest: { streamId: '' },
    validResponse: null,
  },
  'personalReminders.list': {
    validRequest: { streamId: 'stream-1' },
    invalidRequest: { streamId: 'stream-1', include: 'all' },
    validResponse: {
      reminders: [
        {
          entryId: 'entry-1',
          before: { value: 1, unit: 'hours' },
          zone: 'Europe/Berlin',
        },
      ],
    },
  },
  'personalReminders.put': {
    validRequest: {
      streamId: 'stream-1',
      entryId: 'entry-1',
      before: { value: 1, unit: 'days' },
      zone: 'Europe/Berlin',
    },
    invalidRequest: {
      streamId: 'stream-1',
      entryId: 'entry-1',
      before: { value: 0, unit: 'hours' },
      zone: 'Europe/Berlin',
    },
    validResponse: {
      entryId: 'entry-1',
      before: { value: 1, unit: 'days' },
      zone: 'Europe/Berlin',
    },
  },
  'personalReminders.delete': {
    validRequest: { streamId: 'stream-1', entryId: 'entry-1' },
    invalidRequest: { streamId: 'stream-1' },
    validResponse: null,
  },
  'agent.personalReminders': {
    validRequest: { streamId: 'stream-1' },
    invalidRequest: { streamId: '' },
    validResponse: { reminders: [] },
  },
  'agent.personalReminderPut': {
    validRequest: {
      streamId: 'stream-1',
      entryId: 'entry-1',
      before: { value: 0, unit: 'minutes' },
      zone: 'America/Los_Angeles',
    },
    invalidRequest: {
      streamId: 'stream-1',
      entryId: 'entry-1',
      before: { value: 366, unit: 'days' },
      zone: 'Europe/Berlin',
    },
    validResponse: {
      entryId: 'entry-1',
      before: { value: 0, unit: 'minutes' },
      zone: 'America/Los_Angeles',
    },
  },
  'agent.personalReminderDelete': {
    validRequest: { streamId: 'stream-1', entryId: 'entry-1' },
    invalidRequest: { streamId: 'stream-1', entryId: 'entry 1' },
    validResponse: null,
  },
  'push.config': {
    validRequest: {},
    invalidRequest: { publicKey: 'x' },
    validResponse: { available: true, publicKey: 'B'.repeat(87) },
  },
  'push.list': {
    validRequest: {},
    invalidRequest: { endpoints: [] },
    validResponse: {
      endpoints: ['https://fcm.googleapis.com/fcm/send/example-token'],
    },
  },
  'push.subscribe': {
    validRequest: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/example-token',
      keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) },
      zone: 'Europe/Berlin',
    },
    invalidRequest: {
      endpoint: 'http://fcm.googleapis.com/fcm/send/example-token',
      keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) },
      zone: 'Europe/Berlin',
    },
    validResponse: { registered: true },
  },
  'push.unsubscribe': {
    validRequest: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/example-token',
    },
    invalidRequest: {},
    validResponse: null,
  },
  'push.test': {
    validRequest: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/example-token',
    },
    invalidRequest: { endpoint: 'ftp://example' },
    validResponse: { outcome: 'accepted' },
  },
  'sync.push': {
    validRequest: {
      protocolVersion: '1',
      serverEpoch: 'epoch-1',
      streamId: 'stream-1',
      writerOrigin: 'writer-1',
      envelopeNumber: '1',
      commands: [
        {
          kind: 'CREATE',
          entry: {
            entryId: 'entry-1',
            streamId: 'stream-1',
            type: 'item',
            createdAt: '2030-01-01T00:00:00Z',
            content: { text: 'example', checked: false },
          },
        },
      ],
    },
    invalidRequest: {
      protocolVersion: '1',
      serverEpoch: 'epoch-1',
      streamId: 'stream-1',
      writerOrigin: 'writer-1',
      envelopeNumber: 1,
      commands: [],
    },
    validResponse: {
      receipt: { envelopeNumber: '1', revision: '1', outcome: 'APPLIED' },
      cursor: { epoch: 'epoch-1', revision: '1' },
    },
  },
  'images.put': {
    validRequest: { streamId: exampleStreamUuid, imageId: exampleImageUuid },
    invalidRequest: { streamId: exampleStreamUuid, imageId: 'IMG_0001.jpg' },
    validResponse: { imageId: exampleImageUuid, width: 2048, height: 1536 },
  },
  'images.get': {
    validRequest: {
      streamId: exampleStreamUuid,
      imageId: exampleImageUuid,
      variant: 'thumb',
    },
    invalidRequest: {
      streamId: exampleStreamUuid,
      imageId: exampleImageUuid,
      variant: 'original',
    },
    validResponse: 'RIFF…WEBP',
  },
  'images.index': {
    validRequest: { streamId: exampleStreamUuid },
    invalidRequest: { streamId: 'stream-1' },
    validResponse: {
      revision: '7',
      images: [
        {
          entryId: 'entry-1',
          imageId: exampleImageUuid,
          position: 0,
          width: 2048,
          height: 1536,
        },
      ],
    },
  },
  'images.mutate': {
    validRequest: {
      operationId: 'op-images-1',
      precondition: { scope: 'epoch', epoch: 'epoch-1' },
      command: {
        kind: 'createWithImages',
        type: 'item',
        content: { text: 'Bild vom 19.11.2026', checked: false },
        imageIds: [exampleImageUuid],
      },
    },
    invalidRequest: {
      operationId: 'op-images-1',
      precondition: { scope: 'epoch', epoch: 'epoch-1' },
      command: {
        kind: 'createWithImages',
        type: 'item',
        content: { text: 'Bild', checked: false },
        imageIds: [],
      },
    },
    validResponse: {
      operationId: 'op-images-1',
      outcome: 'applied',
      precondition: 'version-2',
      undo: null,
    },
  },
  'itemTransfers.targets': {
    validRequest: { sourceStreamId: exampleStreamUuid },
    invalidRequest: { sourceStreamId: 'stream 1' },
    validResponse: {
      sourceStreamId: exampleStreamUuid,
      targets: [
        {
          streamId: exampleStreamUuid,
          name: 'Einkauf',
          role: 'owner',
          shared: false,
          precondition: 'version-1',
        },
        {
          streamId: 'stream-00000000-0000-4000-8000-000000000002',
          name: 'Einkauf',
          role: 'editor',
          shared: true,
          precondition: 'version-7',
        },
      ],
    },
  },
  'itemTransfers.prepare': {
    validRequest: {
      operationId: 'op-transfer-1',
      entryIds: ['entry-1', 'entry-2'],
      sourceOrderPrecondition: '4-order-token',
      entryPreconditions: {
        'entry-1': '3-entry-token',
        'entry-2': '4-entry-token',
      },
      includeSource: true,
      targets: [
        {
          streamId: 'stream-00000000-0000-4000-8000-000000000002',
          precondition: 'version-7',
        },
      ],
    },
    // The source never carries a second token as a target.
    invalidRequest: {
      operationId: 'op-transfer-1',
      entryIds: ['entry-1'],
      sourceOrderPrecondition: '4-order-token',
      entryPreconditions: { 'entry-1': '3-entry-token' },
      includeSource: true,
      targets: [{ streamId: exampleStreamUuid }],
    },
    validResponse: {
      operationId: 'op-transfer-1',
      outcome: 'prepared',
      prepareToken: 'prepare-token-1',
      expiresAt: '2026-11-21T10:15:00.000Z',
      imageCopies: 2,
    },
  },
  'itemTransfers.commit': {
    validRequest: {
      operationId: 'op-transfer-1',
      prepareToken: 'prepare-token-1',
    },
    invalidRequest: {
      operationId: 'op-transfer-1',
      prepareToken: 'prepare-token-1',
      targets: [],
    },
    validResponse: { operationId: 'op-transfer-1', outcome: 'applied' },
  },
  'itemTransfers.resolve': {
    validRequest: { operationId: 'op-transfer-1' },
    invalidRequest: { operationId: 'op transfer 1' },
    validResponse: { operationId: 'op-transfer-1', outcome: 'cancelled' },
  },
  'itemTransfers.abort': {
    validRequest: { operationId: 'op-transfer-1' },
    invalidRequest: { operationId: 'op-transfer-1', prepareToken: 'x' },
    validResponse: { operationId: 'op-transfer-1', outcome: 'cancelled' },
  },
  'sync.pull': {
    validRequest: {
      streamId: 'stream-1',
      cursor: { epoch: 'epoch-1', revision: '1' },
    },
    invalidRequest: {
      streamId: 'stream-1',
      cursor: { epoch: 'epoch-1', revision: 1 },
    },
    validResponse: {
      kind: 'SNAPSHOT',
      cursor: { epoch: 'epoch-1', revision: '1' },
      entries: [],
      order: [],
    },
  },
  'folders.list': {
    validRequest: {},
    invalidRequest: { accountId: 'account-1' },
    validResponse: {
      revision: '2',
      folders: [
        {
          folderId: 'folder-1',
          name: 'Einkauf',
          createdAt: '2030-01-01T00:00:00.000Z',
        },
      ],
      assignments: [{ streamId: 'stream-1', folderId: 'folder-1' }],
    },
  },
  'folders.put': {
    validRequest: { folderId: 'folder-1', name: 'Einkauf', revision: '2' },
    invalidRequest: { folderId: 'folder-1', name: ' ', revision: '2' },
    validResponse: {
      revision: '3',
      folders: [
        {
          folderId: 'folder-1',
          name: 'Einkauf',
          createdAt: '2030-01-01T00:00:00.000Z',
        },
      ],
      assignments: [],
    },
  },
  'folders.delete': {
    validRequest: { folderId: 'folder-1', revision: '3' },
    invalidRequest: { folderId: 'folder-1' },
    validResponse: { revision: '4', folders: [], assignments: [] },
  },
  'folderAssignments.put': {
    validRequest: {
      streamId: 'stream-1',
      folderId: 'folder-1',
      revision: '4',
    },
    invalidRequest: { streamId: 'stream-1', folderId: 'folder-1' },
    validResponse: {
      revision: '5',
      folders: [
        {
          folderId: 'folder-1',
          name: 'Einkauf',
          createdAt: '2030-01-01T00:00:00.000Z',
        },
      ],
      assignments: [{ streamId: 'stream-1', folderId: 'folder-1' }],
    },
  },
  'archivedStreams.list': {
    validRequest: {},
    invalidRequest: { accountId: 'account-1' },
    validResponse: { streamIds: ['stream-1'] },
  },
  'archivedStreams.put': {
    validRequest: { streamId: 'stream-1', archived: true },
    invalidRequest: { streamId: 'stream-1', archived: 'true' },
    validResponse: { streamIds: ['stream-1'] },
  },
  'pinnedStreams.list': {
    validRequest: {},
    invalidRequest: { accountId: 'account-1' },
    validResponse: { streamIds: ['stream-1'] },
  },
  'pinnedStreams.put': {
    validRequest: { streamId: 'stream-1', pinned: true },
    invalidRequest: { streamId: 'stream-1', pinned: 'true' },
    validResponse: { streamIds: ['stream-1'] },
  },
  'hiddenOpenCounts.list': {
    validRequest: {},
    invalidRequest: { accountId: 'account-1' },
    validResponse: { streamIds: ['stream-1'] },
  },
  'hiddenOpenCounts.put': {
    validRequest: { streamId: 'stream-1', hidden: true },
    invalidRequest: { streamId: 'stream-1', hidden: 'true' },
    validResponse: { streamIds: ['stream-1'] },
  },
  'streamPreviews.list': {
    validRequest: {},
    invalidRequest: { accountId: 'account-1' },
    validResponse: {
      previews: [
        {
          streamId: 'stream-1',
          openCount: 2,
          last: { text: 'Milk', by: 'alex' },
        },
        { streamId: 'stream-2', openCount: 0, last: null },
      ],
    },
  },
  'deletedEntries.list': {
    validRequest: { streamId: 'stream-1' },
    invalidRequest: { streamId: 'stream-1', limit: 10 },
    validResponse: {
      entries: [
        {
          entryId: 'entry-1',
          type: 'item',
          text: 'Milch',
          deletedAt: '2030-01-01T00:00:00.000Z',
          byAgent: false,
          imageCount: 0,
        },
      ],
      truncated: false,
    },
  },
  'deletedEntries.restore': {
    validRequest: {
      streamId: 'stream-1',
      entryId: 'entry-1',
      deletedAt: '2030-01-01T00:00:00.000Z',
    },
    invalidRequest: { streamId: 'stream-1', entryId: 'entry-1' },
    validResponse: { entryId: 'entry-1', restored: true },
  },
  'streamIcons.list': {
    validRequest: {},
    invalidRequest: { accountId: 'account-1' },
    validResponse: {
      icons: [
        { streamId: 'stream-1', emoji: '🛒', color: 'green', imageId: null },
      ],
    },
  },
  'streamIcons.put': {
    validRequest: {
      streamId: 'stream-1',
      emoji: '🛒',
      color: 'green',
      imageId: null,
    },
    invalidRequest: { streamId: 'stream-1', emoji: '🛒', color: 'pink' },
    validResponse: {
      streamId: 'stream-1',
      emoji: '🛒',
      color: 'green',
      imageId: null,
    },
  },
  'streamIcons.delete': {
    validRequest: { streamId: 'stream-1' },
    invalidRequest: { streamId: 'stream-1', emoji: '🛒' },
    validResponse: {},
  },
  'preferences.get': {
    validRequest: {},
    invalidRequest: { accountId: 'account-1' },
    validResponse: { language: 'de' },
  },
  'preferences.put': {
    validRequest: { language: 'en' },
    invalidRequest: { language: 'fr' },
    validResponse: { language: 'en' },
  },
} as const satisfies Record<RouteId, ContractExample>;
