import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AGENT_TOKEN_SCOPES,
  type AgentTokenCreateRequest,
  type AgentTokenSummary,
} from '@dream-stream/contracts';
import {
  AgentTokenManager,
  CREATABLE_AGENT_SCOPES,
} from './agent-token-manager';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';

/** Synthetic, obviously fake (ADR-28 §7: no real tokens in fixtures). */
const FAKE_TOKEN = `dsl_at_${'x'.repeat(43)}`;

const stream = (streamId: string, name: string) => ({
  streamId,
  name,
  createdAt: '2030-01-01T00:00:00Z',
  lastActivityAt: '2030-01-01T00:00:00.000Z',
  role: 'owner' as const,
  revision: '0',
  orderRevision: '0',
});
const summary = (
  overrides: Partial<AgentTokenSummary> = {},
): AgentTokenSummary => ({
  tokenId: 'tok_a',
  name: 'Hermann',
  scopes: ['read'],
  streamIds: null,
  createdAt: '2026-11-01T10:00:00.000Z',
  expiresAt: null,
  lastUsedAt: null,
  ...overrides,
});

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function setup(
  options: {
    tokens?: AgentTokenSummary[];
    create?: (body: AgentTokenCreateRequest) => Promise<unknown>;
    creatable?: readonly (typeof AGENT_TOKEN_SCOPES)[number][];
    sharing?: unknown;
  } = {},
) {
  const sharing = vi.fn(() =>
    Promise.resolve(options.sharing ?? { streams: [] }),
  );
  const agentTokens = vi.fn(() =>
    Promise.resolve({ agentTokens: options.tokens ?? [] }),
  );
  const createAgentToken = vi.fn(
    options.create ??
      ((body: AgentTokenCreateRequest) =>
        Promise.resolve({
          agentToken: summary({
            tokenId: 'tok_new',
            name: body.name,
            scopes: body.scopes.filter((scope) => scope !== 'streams:manage'),
            streamIds: body.streamIds,
            expiresAt: body.expiresAt,
          }),
          token: FAKE_TOKEN,
        })),
  );
  const revokeAgentToken = vi.fn((tokenId: string) =>
    Promise.resolve({ revoked: true, tokenId }),
  );
  const revokeAllAgentTokens = vi.fn(() =>
    Promise.resolve({ revokedCount: 2 }),
  );
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          agentTokens,
          createAgentToken,
          revokeAgentToken,
          revokeAllAgentTokens,
          sharing,
        },
      },
      ...(options.creatable
        ? [{ provide: CREATABLE_AGENT_SCOPES, useValue: options.creatable }]
        : []),
    ],
  });
  const session = TestBed.inject(SessionState);
  session.account.set({
    accountId: 'a',
    defaultStreamId: 'home',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  session.streams.set([stream('home', 'Einkauf'), stream('films', 'Filme')]);
  const fixture = TestBed.createComponent(AgentTokenManager);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const render = async () => {
    await flush();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const open = async () => {
    fixture.componentInstance.open();
    await render();
  };
  const button = (name: string | RegExp) => {
    const found = [...host.querySelectorAll('button')].find((candidate) =>
      typeof name === 'string'
        ? candidate.textContent?.trim() === name ||
          candidate.getAttribute('aria-label') === name
        : name.test(candidate.textContent ?? ''),
    );
    if (!found) throw new Error(`button ${String(name)} not found`);
    return found;
  };
  const click = async (name: string | RegExp) => {
    button(name).click();
    await render();
  };
  const labelled = (text: string) =>
    [...host.querySelectorAll('label')]
      .find((label) => label.textContent?.includes(text))!
      .querySelector<HTMLInputElement | HTMLSelectElement>('input, select')!;
  const type = async (label: string, value: string) => {
    const input = labelled(label) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await render();
  };
  const check = async (label: string, checked = true) => {
    const input = labelled(label) as HTMLInputElement;
    input.checked = checked;
    input.dispatchEvent(new Event('change'));
    await render();
  };
  /** The value of the one-time plaintext field, if rendered. */
  const shownToken = () =>
    host.querySelector<HTMLInputElement>('input.token')?.value ?? null;
  const submit = async () => {
    host.querySelector('form')!.dispatchEvent(new Event('submit'));
    await render();
  };
  return {
    fixture,
    host,
    session,
    open,
    render,
    button,
    click,
    labelled,
    type,
    check,
    submit,
    shownToken,
    agentTokens,
    createAgentToken,
    revokeAgentToken,
    revokeAllAgentTokens,
  };
}

let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  writeText = vi.fn(() => Promise.resolve());
  vi.stubGlobal('navigator', {
    onLine: true,
    clipboard: { writeText },
    locks: {
      request: (_name: string, callback: () => Promise<unknown>) => callback(),
    },
  });
  // jsdom lacks modal dialogs; open/close is all this component needs.
  const dialog = HTMLDialogElement.prototype as Partial<
    Pick<HTMLDialogElement, 'showModal' | 'close'>
  > & { open: boolean };
  if (!('showModal' in HTMLDialogElement.prototype))
    dialog.showModal = function (this: { open: boolean }) {
      this.open = true;
    };
  if (!('close' in HTMLDialogElement.prototype))
    dialog.close = function (this: { open: boolean }) {
      this.open = false;
    };
});
afterEach(() => vi.unstubAllGlobals());

describe('AgentTokenManager', () => {
  it('lists name, rights, streams, expiry and last use without any token text', async () => {
    const t = setup({
      tokens: [
        summary({ lastUsedAt: '2026-11-12T08:15:00.000Z' }),
        summary({
          tokenId: 'tok_b',
          name: 'Claude',
          streamIds: ['films', 'gone'],
          expiresAt: '2099-05-11T10:00:00.000Z',
        }),
        summary({
          tokenId: 'tok_c',
          name: 'Alt',
          scopes: ['read', 'delete'],
          expiresAt: '2001-01-01T00:00:00.000Z',
        }),
      ],
    });
    await t.open();
    const items = [...t.host.querySelectorAll('ul.tokens li')].map((item) =>
      [...item.querySelectorAll('strong, .badge, dt, dd')]
        .map((node) => node.textContent?.trim())
        .join(' '),
    );
    expect(items).toHaveLength(3);
    expect(items[0]).toContain('Hermann');
    expect(items[0]).toContain('Rechte Lesen');
    expect(items[0]).toContain('Alle Streams (auch künftige)');
    expect(items[0]).toContain('Kein Ablaufdatum');
    expect(items[0]).toMatch(/Zuletzt benutzt: 12\.11\.2026, \d\d:15/);
    expect(items[1]).toContain('Filme, kein Zugriff');
    expect(items[1]).toContain('Läuft ab am 11.05.2099');
    expect(items[1]).toContain('Noch nie benutzt');
    expect(items[2]).toContain('Darf löschen');
    expect(items[2]).toContain('Abgelaufen am 01.01.2001');
    expect(t.host.textContent).not.toContain('dsl_at_');
  });

  it('names streams without access and a selection made before re-joining (ADR-30 §7)', async () => {
    const t = setup({
      tokens: [
        summary({
          tokenId: 'tok_old',
          name: 'Alt',
          streamIds: ['films', 'shared', 'left'],
          createdAt: '2026-11-01T10:00:00.000Z',
        }),
        summary({
          tokenId: 'tok_new',
          name: 'Neu',
          streamIds: ['shared'],
          createdAt: '2026-11-06T10:00:00.000Z',
        }),
      ],
      sharing: {
        streams: [{ streamId: 'shared', ownerName: 'anna', members: ['ben'] }],
        joined: [{ streamId: 'shared', joinedAt: '2026-11-05T10:00:00.000Z' }],
      },
    });
    t.session.streams.set([
      stream('home', 'Einkauf'),
      stream('films', 'Filme'),
      { ...stream('shared', 'Garten'), role: 'editor' },
    ]);
    await t.open();
    const lists = [...t.host.querySelectorAll('ul.tokens li dd')].map((node) =>
      node.textContent?.trim(),
    );
    expect(lists).toContain(
      'Filme, Garten (nach Wiederbeitritt neuen Token anlegen), kein Zugriff',
    );
    expect(lists).toContain('Garten');
    expect(t.host.textContent).not.toContain('gelöschter Stream');
  });

  it('offers every scope in phase 2, only read preselected, delete off, and suggests 180 days', async () => {
    const t = setup();
    await t.open();
    await t.click('Neuer Token');
    const boxes = [
      ...t.host.querySelectorAll<HTMLInputElement>(
        'fieldset:first-of-type input[type=checkbox]',
      ),
    ];
    expect(boxes.map((box) => [box.checked, box.disabled])).toEqual([
      [true, false],
      [false, false],
      [false, false],
      [false, false],
      [false, false],
      // „Bilder ansehen“ (#382): off, available while „Lesen“ is chosen.
      [false, false],
    ]);
    expect(t.host.textContent).not.toContain('(folgt später)');
    const select = t.labelled('Gültig für') as HTMLSelectElement;
    expect(select.selectedOptions[0]?.textContent?.trim()).toBe(
      '180 Tage (empfohlen)',
    );
    // Missing input is reported on submit, not by a silently disabled button.
    expect(t.button('Token anlegen').disabled).toBe(false);
    expect(t.host.querySelector('.field-error')).toBeNull();
  });

  it('offers „Bilder ansehen“ only together with „Lesen“ and explains it (#382)', async () => {
    const t = setup();
    await t.open();
    await t.click('Neuer Token');
    const read = () => t.labelled('Lesen und suchen') as HTMLInputElement;
    const images = () => t.labelled('Bilder ansehen') as HTMLInputElement;
    const hint = () =>
      t.host.querySelector('#scope-images-hint')?.textContent?.trim();
    expect([images().checked, images().disabled]).toEqual([false, false]);
    expect(hint()).toBeUndefined();

    await t.check('Bilder ansehen');
    expect(hint()).toBe(
      'Bilder gehen an das KI-Modell des Agenten, auch Fotos anderer Mitglieder geteilter Streams.',
    );
    expect(images().getAttribute('aria-describedby')).toBe('scope-images-hint');

    await t.check('Lesen und suchen', false);
    expect([images().checked, images().disabled]).toEqual([false, true]);
    expect(hint()).toBeUndefined();
    // Choosing „Lesen“ again does not bring the photos back by itself.
    await t.check('Lesen und suchen');
    expect(read().checked).toBe(true);
    expect([images().checked, images().disabled]).toEqual([false, false]);

    await t.check('Bilder ansehen');
    await t.type('Name', 'Hermann');
    await t.type('Passwort zur Bestätigung', 'pw');
    await t.submit();
    expect(t.createAgentToken.mock.calls[0]![0].scopes).toEqual([
      'read',
      'images',
    ]);
    expect(t.host.querySelector('ul.tokens dd')?.textContent?.trim()).toBe(
      'Lesen, Bilder',
    );
  });

  it('creates a token, shows the plaintext exactly once and copies it', async () => {
    const t = setup();
    await t.open();
    await t.click('Neuer Token');
    await t.type('Name', 'Hermann');
    await t.type('Passwort zur Bestätigung', 'secret password');
    expect(t.button('Token anlegen').disabled).toBe(false);
    const before = Date.now();
    await t.submit();
    expect(t.createAgentToken).toHaveBeenCalledTimes(1);
    const body = t.createAgentToken.mock.calls[0]![0];
    expect(body).toMatchObject({
      name: 'Hermann',
      scopes: ['read'],
      streamIds: null,
      password: 'secret password',
    });
    // Only a delete token carries the acknowledgement.
    expect(body).not.toHaveProperty('deleteAcknowledged');
    const days = (Date.parse(body.expiresAt!) - before) / 86_400_000;
    expect(days).toBeGreaterThan(179.99);
    expect(days).toBeLessThan(180.01);

    const field = t.labelled('Neuer Token') as HTMLInputElement;
    expect(t.shownToken()).toBe(FAKE_TOKEN);
    expect(field.readOnly).toBe(true);
    expect(t.host.textContent).toContain('wird nur jetzt angezeigt');
    // The password is gone, the form is closed.
    expect(t.host.querySelector('input[type=password]')).toBeNull();
    expect(
      t.host.querySelector('ul.tokens')?.textContent?.includes('Hermann'),
    ).toBe(true);

    await t.click('Kopieren');
    expect(writeText).toHaveBeenCalledWith(FAKE_TOKEN);
    expect(t.host.textContent).toContain('Kopiert.');

    await t.click('Fertig');
    expect(t.shownToken()).toBeNull();
    // Reopening never shows it again.
    await t.open();
    expect(t.shownToken()).toBeNull();
  });

  it('sends the chosen streams and needs at least one', async () => {
    const t = setup();
    await t.open();
    await t.click('Neuer Token');
    await t.type('Name', 'Hermann');
    await t.type('Passwort zur Bestätigung', 'pw');
    await t.check('Nur ausgewählte Streams');
    await t.submit();
    expect(t.createAgentToken).not.toHaveBeenCalled();
    const error = t.host.querySelector('#token-streams-error');
    expect(error?.textContent?.trim()).toBe(
      'Bitte wähle mindestens einen Stream.',
    );
    const einkauf = t.labelled('Einkauf') as HTMLInputElement;
    expect(einkauf.getAttribute('aria-invalid')).toBe('true');
    expect(einkauf.getAttribute('aria-describedby')).toBe(
      'token-streams-error',
    );
    expect(document.activeElement).toBe(einkauf);
    await t.check('Filme');
    expect(t.host.querySelector('#token-streams-error')).toBeNull();
    expect(einkauf.hasAttribute('aria-invalid')).toBe(false);
    const select = t.labelled('Gültig für') as HTMLSelectElement;
    select.value = 'none';
    select.dispatchEvent(new Event('change'));
    await t.render();
    await t.submit();
    expect(t.createAgentToken.mock.calls[0]![0]).toMatchObject({
      streamIds: ['films'],
      expiresAt: null,
    });
  });

  it('keeps delete off by default and requires the confirmed warning', async () => {
    const t = setup();
    await t.open();
    await t.click('Neuer Token');
    await t.type('Name', 'Hermann');
    await t.type('Passwort zur Bestätigung', 'pw');
    expect((t.labelled('Löschen') as HTMLInputElement).checked).toBe(false);
    expect(t.host.querySelector('[role=alert]')).toBeNull();
    await t.check('Löschen');
    const alert = t.host.querySelector('[role=alert]')?.textContent ?? '';
    expect(alert.replace(/\s+/g, ' ')).toContain(
      'Was dieser Agent löscht, kannst du in der App nicht wiederherstellen. Nur der Agent selbst kann eine Löschung innerhalb von 5 Sekunden rückgängig machen.',
    );
    // No promise of a restore the user cannot perform (phone test 13.11.).
    expect(alert).not.toMatch(/Backup|Restore/);
    const confirmBox = () =>
      t.labelled('Verstanden, der Agent darf löschen') as HTMLInputElement;
    await t.submit();
    expect(t.createAgentToken).not.toHaveBeenCalled();
    expect(
      t.host.querySelector('#token-delete-error')?.textContent?.trim(),
    ).toBe('Bitte bestätige den Hinweis zum Löschen.');
    expect(confirmBox().getAttribute('aria-invalid')).toBe('true');
    expect(confirmBox().getAttribute('aria-describedby')).toBe(
      'token-delete-error',
    );
    expect(document.activeElement).toBe(confirmBox());
    await t.check('Verstanden, der Agent darf löschen');
    expect(t.host.querySelector('#token-delete-error')).toBeNull();
    // Unticking and ticking delete again demands a new confirmation.
    await t.check('Löschen', false);
    await t.check('Löschen');
    expect(confirmBox().checked).toBe(false);
    await t.submit();
    expect(t.createAgentToken).not.toHaveBeenCalled();
    await t.check('Verstanden, der Agent darf löschen');
    await t.submit();
    // The API enforces the confirmed warning as well (ADR-28 §5).
    expect(t.createAgentToken.mock.calls[0]![0]).toMatchObject({
      scopes: ['read', 'delete'],
      deleteAcknowledged: true,
    });
    // The new token is marked in the list.
    const item = t.host.querySelector('ul.tokens li[data-token-id=tok_new]');
    expect(item?.classList.contains('can-delete')).toBe(true);
    expect(item?.querySelector('.danger-badge')?.textContent).toContain(
      'Darf löschen',
    );
  });

  it('reports an empty name inline, focuses the field and sends nothing', async () => {
    const t = setup();
    await t.open();
    await t.click('Neuer Token');
    await t.type('Passwort zur Bestätigung', 'pw');
    const name = t.labelled('Name') as HTMLInputElement;
    expect(name.hasAttribute('aria-invalid')).toBe(false);
    await t.submit();
    expect(t.createAgentToken).not.toHaveBeenCalled();
    const error = t.host.querySelector('#token-name-error');
    expect(error?.textContent?.trim()).toBe('Bitte gib einen Namen ein.');
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(name.getAttribute('aria-describedby')).toBe('token-name-error');
    expect(document.activeElement).toBe(name);
    // The password stays for the corrected attempt.
    expect(
      (t.labelled('Passwort zur Bestätigung') as HTMLInputElement).value,
    ).toBe('pw');

    // Whitespace only is still empty.
    await t.type('Name', '   ');
    await t.submit();
    expect(t.createAgentToken).not.toHaveBeenCalled();
    expect(t.host.querySelector('#token-name-error')).not.toBeNull();

    await t.type('Name', 'Hermann');
    expect(t.host.querySelector('#token-name-error')).toBeNull();
    expect(name.hasAttribute('aria-invalid')).toBe(false);
    await t.submit();
    expect(t.createAgentToken).toHaveBeenCalledTimes(1);
  });

  it('reports a name longer than 80 characters', async () => {
    const t = setup();
    await t.open();
    await t.click('Neuer Token');
    await t.type('Name', 'x'.repeat(81));
    await t.type('Passwort zur Bestätigung', 'pw');
    await t.submit();
    expect(t.createAgentToken).not.toHaveBeenCalled();
    expect(t.host.querySelector('#token-name-error')?.textContent?.trim()).toBe(
      'Der Name darf höchstens 80 Zeichen lang sein.',
    );
    expect(document.activeElement).toBe(t.labelled('Name'));
  });

  it('reports a missing password and missing rights, focusing the first problem', async () => {
    const t = setup();
    await t.open();
    await t.click('Neuer Token');
    await t.check('Lesen und suchen', false);
    await t.submit();
    expect(t.createAgentToken).not.toHaveBeenCalled();
    const text = (id: string) =>
      t.host.querySelector(`#${id}`)?.textContent?.trim();
    expect(text('token-name-error')).toBe('Bitte gib einen Namen ein.');
    expect(text('token-scopes-error')).toBe(
      'Bitte wähle mindestens ein Recht.',
    );
    expect(text('token-password-error')).toBe(
      'Bitte gib dein Passwort zur Bestätigung ein.',
    );
    expect(document.activeElement).toBe(t.labelled('Name'));

    await t.type('Name', 'Hermann');
    await t.submit();
    const read = t.labelled('Lesen und suchen') as HTMLInputElement;
    expect(read.getAttribute('aria-invalid')).toBe('true');
    expect(read.getAttribute('aria-describedby')).toBe('token-scopes-error');
    expect(document.activeElement).toBe(read);

    await t.check('Lesen und suchen');
    expect(t.host.querySelector('#token-scopes-error')).toBeNull();
    await t.submit();
    const password = t.labelled('Passwort zur Bestätigung') as HTMLInputElement;
    expect(password.getAttribute('aria-invalid')).toBe('true');
    expect(password.getAttribute('aria-describedby')).toBe(
      'token-password-error',
    );
    expect(document.activeElement).toBe(password);
    expect(t.createAgentToken).not.toHaveBeenCalled();

    await t.type('Passwort zur Bestätigung', 'pw');
    expect(t.host.querySelector('.field-error')).toBeNull();
    await t.submit();
    expect(t.createAgentToken).toHaveBeenCalledTimes(1);
  });

  it('shows no field errors after a rejected password', async () => {
    const t = setup({ create: () => Promise.reject(new ApiFailure(403)) });
    await t.open();
    await t.click('Neuer Token');
    await t.type('Name', 'Hermann');
    await t.type('Passwort zur Bestätigung', 'wrong');
    await t.submit();
    expect(t.host.textContent).toContain('Passwort falsch');
    // The cleared password is not reported as missing input.
    expect(t.host.querySelector('.field-error')).toBeNull();
  });

  it('explains that check without read needs the exact text, otherwise the server rejects it', async () => {
    const t = setup();
    await t.open();
    await t.click('Neuer Token');
    const hint = () => t.host.querySelector('#scope-read-hint');
    const warning = () => t.host.querySelector('#scope-edit-warning');
    await t.check('Abhaken und zurücksetzen');
    expect(hint()).toBeNull();
    await t.check('Lesen und suchen', false);
    expect(hint()?.textContent).toContain('ohne „Lesen und suchen“');
    expect(hint()?.textContent).toContain('genau kennen');
    expect(hint()?.textContent).toContain('lehnt der Server');
    expect(hint()?.textContent).not.toContain('Bearbeiten');
    expect(warning()).toBeNull();
    await t.check('Abhaken und zurücksetzen', false);
    expect(hint()).toBeNull();
    // A write-only create token needs no hint.
    await t.check('Einträge anlegen');
    expect(hint()).toBeNull();
    expect(warning()).toBeNull();
    await t.type('Name', 'Schreiber');
    await t.type('Passwort zur Bestätigung', 'pw');
    await t.submit();
    expect(t.createAgentToken.mock.calls[0]![0].scopes).toEqual(['create']);
  });

  it('warns that edit without read overwrites texts instead of being rejected', async () => {
    const t = setup();
    await t.open();
    await t.click('Neuer Token');
    const hint = () => t.host.querySelector('#scope-read-hint');
    const warning = () => t.host.querySelector('#scope-edit-warning');
    await t.check('Text bearbeiten und verschieben');
    expect(warning()).toBeNull();
    await t.check('Lesen und suchen', false);
    expect(warning()?.textContent).toContain('ohne „Lesen und suchen“');
    expect(warning()?.textContent).toContain('überschreibt');
    expect(warning()?.textContent).not.toContain('lehnt');
    expect(hint()).toBeNull();
    // With edit, check is no longer bound to the stored text either.
    await t.check('Abhaken und zurücksetzen');
    expect(warning()).not.toBeNull();
    expect(hint()).toBeNull();
    await t.check('Text bearbeiten und verschieben', false);
    expect(warning()).toBeNull();
    expect(hint()).not.toBeNull();
    await t.check('Text bearbeiten und verschieben');
    await t.check('Lesen und suchen');
    expect(warning()).toBeNull();
    expect(hint()).toBeNull();
  });

  it('revokes a single token only after confirmation', async () => {
    const t = setup({
      tokens: [summary(), summary({ tokenId: 'tok_b', name: 'Claude' })],
    });
    await t.open();
    await t.click('„Hermann“ widerrufen');
    expect(t.revokeAgentToken).not.toHaveBeenCalled();
    expect(t.host.textContent).toContain('verliert sofort den Zugriff');
    await t.click('Widerrufen');
    expect(t.revokeAgentToken).toHaveBeenCalledWith('tok_a');
    const names = [...t.host.querySelectorAll('ul.tokens strong')].map(
      (node) => node.textContent,
    );
    expect(names).toEqual(['Claude']);
  });

  it('revokes all tokens only after confirmation', async () => {
    const t = setup({
      tokens: [summary(), summary({ tokenId: 'tok_b', name: 'Claude' })],
    });
    await t.open();
    await t.click('Alle Tokens widerrufen …');
    expect(t.revokeAllAgentTokens).not.toHaveBeenCalled();
    await t.click('Abbrechen');
    expect(t.revokeAllAgentTokens).not.toHaveBeenCalled();
    await t.click('Alle Tokens widerrufen …');
    await t.click('Alle widerrufen');
    expect(t.revokeAllAgentTokens).toHaveBeenCalledTimes(1);
    expect(t.host.querySelectorAll('ul.tokens li')).toHaveLength(0);
    expect(t.host.textContent).toContain('2 Tokens widerrufen.');
  });

  it('moves focus to the created token heading and back to „Neuer Token“ after „Fertig“', async () => {
    const t = setup();
    await t.open();
    await t.click('Neuer Token');
    await t.type('Name', 'Hermann');
    await t.type('Passwort zur Bestätigung', 'secret password');
    t.button('Token anlegen').focus();
    await t.submit();
    const heading = t.host.querySelector<HTMLElement>('#created-title')!;
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(heading);
    await t.click('Fertig');
    expect(document.activeElement).toBe(t.button('Neuer Token'));
  });

  it('renders revoke confirmations as named groups and manages focus', async () => {
    const t = setup({
      tokens: [summary(), summary({ tokenId: 'tok_b', name: 'Claude' })],
    });
    await t.open();
    expect(t.host.querySelector('[role=alertdialog]')).toBeNull();

    // Single token: focus to confirm, back to the trigger on cancel.
    await t.click('„Hermann“ widerrufen');
    const group = t.host.querySelector<HTMLElement>(
      'li[data-token-id="tok_a"] [role=group]',
    )!;
    expect(group.getAttribute('aria-labelledby')).toBe('revoke-q');
    expect(t.host.querySelector('#revoke-q')?.textContent).toContain(
      'widerrufen?',
    );
    expect(document.activeElement).toBe(t.button('Widerrufen'));
    await t.click('Abbrechen');
    expect(document.activeElement).toBe(t.button('„Hermann“ widerrufen'));

    // After the revoke the trigger is gone: focus the list heading.
    await t.click('„Hermann“ widerrufen');
    await t.click('Widerrufen');
    expect(t.revokeAgentToken).toHaveBeenCalledWith('tok_a');
    const listTitle = t.host.querySelector<HTMLElement>('#token-list-title')!;
    expect(listTitle.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(listTitle);

    // Revoke all: same pattern, the trigger returns in both cases.
    await t.click('Alle Tokens widerrufen …');
    expect(
      t.host.querySelector('[role=group][aria-labelledby="revoke-all-q"]')
        ?.textContent,
    ).toContain('Alle Tokens widerrufen?');
    expect(document.activeElement).toBe(t.button('Alle widerrufen'));
    await t.click('Abbrechen');
    expect(document.activeElement).toBe(t.button('Alle Tokens widerrufen …'));
    await t.click('Alle Tokens widerrufen …');
    await t.click('Alle widerrufen');
    expect(t.revokeAllAgentTokens).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(t.button('Alle Tokens widerrufen …'));
  });

  it('never repeats a create with unclear outcome until the list is reloaded', async () => {
    const t = setup({
      create: () => Promise.reject(new NetworkFailure(new TypeError('down'))),
    });
    await t.open();
    await t.click('Neuer Token');
    await t.type('Name', 'Hermann');
    await t.type('Passwort zur Bestätigung', 'pw');
    await t.submit();
    expect(t.host.textContent).toContain('Ausgang unklar');
    expect(t.shownToken()).toBeNull();
    expect(t.button('Token anlegen').disabled).toBe(true);
    await t.click('Abbrechen');
    expect(t.button('Neuer Token').disabled).toBe(true);
    await t.click('Liste neu laden');
    expect(t.agentTokens).toHaveBeenCalledTimes(2);
    expect(t.button('Neuer Token').disabled).toBe(false);
    expect(t.createAgentToken).toHaveBeenCalledTimes(1);
  });

  it('reports a wrong password and keeps the form', async () => {
    const t = setup({ create: () => Promise.reject(new ApiFailure(403)) });
    await t.open();
    await t.click('Neuer Token');
    await t.type('Name', 'Hermann');
    await t.type('Passwort zur Bestätigung', 'wrong');
    await t.submit();
    expect(t.host.textContent).toContain('Passwort falsch');
    expect((t.labelled('Name') as HTMLInputElement).value).toBe('Hermann');
    expect(
      (t.labelled('Passwort zur Bestätigung') as HTMLInputElement).value,
    ).toBe('');
  });

  it('drops the plaintext and closes when the session ends', async () => {
    const t = setup();
    await t.open();
    await t.click('Neuer Token');
    await t.type('Name', 'Hermann');
    await t.type('Passwort zur Bestätigung', 'pw');
    await t.submit();
    expect(t.shownToken()).toBe(FAKE_TOKEN);
    t.session.account.set(null);
    await t.render();
    expect(t.shownToken()).toBeNull();
    expect(t.host.querySelector('dialog')?.open).toBe(false);
  });
});
