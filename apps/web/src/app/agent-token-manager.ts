import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  InjectionToken,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  untracked,
  signal,
  viewChild,
} from '@angular/core';
import {
  AGENT_TOKEN_CREATABLE_SCOPES,
  AGENT_TOKEN_SCOPES,
  AGENT_TOKEN_SCOPE_REQUIREMENTS,
  CONTRACT_LIMITS,
  type AgentTokenScope,
  type AgentTokenSummary,
} from '@dream-stream/contracts';
import { AgentTokenAdmin } from './agent-token-admin';
import { SessionState } from './session-state';
import { SharingState } from './sharing-state';
import { I18n } from './i18n/i18n';
import { noticeSignal } from './i18n/notice';

/**
 * Scopes the create form offers. Since Phase 2 of ADR-28 every scope; the
 * form keeps rendering all scopes so a future scope can be shown disabled.
 */
export const CREATABLE_AGENT_SCOPES = new InjectionToken<
  readonly AgentTokenScope[]
>('CREATABLE_AGENT_SCOPES', {
  providedIn: 'root',
  factory: () => AGENT_TOKEN_CREATABLE_SCOPES,
});

/** #352: English/German scope labels, looked up at use time (locale). */
function scopeLabels(
  i18n: I18n,
): Record<AgentTokenScope, { readonly long: string; readonly short: string }> {
  return {
    read: {
      long: i18n.t('shell.scopeReadLong'),
      short: i18n.t('shell.scopeReadShort'),
    },
    create: {
      long: i18n.t('shell.scopeCreateLong'),
      short: i18n.t('shell.scopeCreateShort'),
    },
    check: {
      long: i18n.t('shell.scopeCheckLong'),
      short: i18n.t('shell.scopeCheckShort'),
    },
    edit: {
      long: i18n.t('shell.scopeEditLong'),
      short: i18n.t('shell.scopeEditShort'),
    },
    delete: {
      long: i18n.t('common.delete'),
      short: i18n.t('common.delete'),
    },
    images: {
      long: i18n.t('shell.scopeImagesLong'),
      short: i18n.t('shell.scopeImagesShort'),
    },
  };
}

/** Expiry choices; the UI suggests 180 days (ADR-28 §6). */
function expiryChoices(
  i18n: I18n,
): readonly { readonly days: number | null; readonly label: string }[] {
  return [
    { days: 30, label: i18n.t('shell.expiry30Days') },
    { days: 90, label: i18n.t('shell.expiry90Days') },
    { days: 180, label: i18n.t('shell.expiry180DaysRecommended') },
    { days: 365, label: i18n.t('shell.expiry1Year') },
    { days: null, label: i18n.t('shell.noExpiry') },
  ];
}
const DEFAULT_EXPIRY_DAYS = 180;

/** Create-form fields with an inline error, in on-screen order. */
type CreateField = 'name' | 'scopes' | 'delete' | 'streams' | 'password';
const CREATE_FIELDS: readonly CreateField[] = [
  'name',
  'scopes',
  'delete',
  'streams',
  'password',
];

/** Settings dialog „Agenten-Tokens“ (ADR-28 §6, issue #180). */
@Component({
  selector: 'app-agent-token-manager',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './agent-token-manager.html',
  styleUrl: './agent-token-manager.css',
})
export class AgentTokenManager {
  protected readonly i18n = inject(I18n);
  protected readonly session = inject(SessionState);
  protected readonly admin = inject(AgentTokenAdmin);
  private readonly sharing = inject(SharingState);
  private readonly creatable = inject(CREATABLE_AGENT_SCOPES);
  private readonly dialog =
    viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly tokenField =
    viewChild<ElementRef<HTMLInputElement>>('tokenField');

  protected readonly scopes = AGENT_TOKEN_SCOPES;
  protected readonly labels = computed(() => scopeLabels(this.i18n));
  protected readonly expiryChoices = computed(() => expiryChoices(this.i18n));
  protected readonly nameMaxLength = CONTRACT_LIMITS.streamName.maxLength;

  protected readonly creating = signal(false);
  protected readonly name = signal('');
  protected readonly chosenScopes = signal<ReadonlySet<AgentTokenScope>>(
    new Set(['read']),
  );
  protected readonly deleteConfirmed = signal(false);
  protected readonly streamMode = signal<'all' | 'selected'>('all');
  protected readonly chosenStreams = signal<ReadonlySet<string>>(new Set());
  protected readonly expiryDays = signal<number | null>(DEFAULT_EXPIRY_DAYS);
  protected readonly password = signal('');
  /** The plaintext of the token just created; shown once, never stored. */
  protected readonly created = signal<{ name: string; token: string } | null>(
    null,
  );
  protected readonly copyStatus = noticeSignal(this.i18n);
  protected readonly confirmingRevoke = signal<string | null>(null);
  protected readonly confirmingRevokeAll = signal(false);
  /**
   * `data-focus` keys to focus after the next render, first match wins. The
   * inline confirmations and the one-time token replace the focused control,
   * so focus moves explicitly instead of falling back to the page.
   */
  private readonly focusRequest = signal<readonly string[] | null>(null);

  protected readonly deleteChosen = computed(() =>
    this.chosenScopes().has('delete'),
  );
  protected readonly imagesChosen = computed(() =>
    this.chosenScopes().has('images'),
  );
  /**
   * ADR-28 §3: without `read` an agent sees no texts. A `check` token
   * without `edit` must send the exact stored text, otherwise the server
   * answers 403.
   */
  protected readonly needsReadHint = computed(() => {
    const chosen = this.chosenScopes();
    return !chosen.has('read') && chosen.has('check') && !chosen.has('edit');
  });
  /**
   * With `edit` the text is not compared: an agent without `read` replaces
   * the stored text unless it sends it exactly.
   */
  protected readonly editOverwriteWarning = computed(() => {
    const chosen = this.chosenScopes();
    return !chosen.has('read') && chosen.has('edit');
  });
  /**
   * Missing input is reported inline after a submit attempt instead of a
   * silently disabled button (phone test 13.11.); the button only waits for
   * the connection and a pending or unclear request.
   */
  protected readonly canSubmit = computed(
    () =>
      !this.admin.pending() &&
      !this.admin.needsRefresh() &&
      this.session.online(),
  );
  /** The message per invalid field, independent of a submit attempt. */
  private readonly invalidFields = computed(() => {
    const errors = new Map<CreateField, string>();
    const name = [...this.name().trim()].length;
    if (name === 0) errors.set('name', this.i18n.t('shell.nameRequired'));
    else if (name > this.nameMaxLength)
      errors.set(
        'name',
        this.i18n.t('shell.nameTooLong', { max: this.nameMaxLength }),
      );
    if (this.chosenScopes().size === 0)
      errors.set('scopes', this.i18n.t('shell.scopesRequired'));
    else if (this.deleteChosen() && !this.deleteConfirmed())
      errors.set('delete', this.i18n.t('shell.deleteConfirmRequired'));
    if (this.streamMode() === 'selected' && this.chosenStreams().size === 0)
      errors.set('streams', this.i18n.t('shell.streamsRequired'));
    if (this.password().length === 0)
      errors.set('password', this.i18n.t('shell.passwordRequired'));
    return errors;
  });
  /** Set by a submit with invalid input; errors then follow every change. */
  private readonly showErrors = signal(false);
  protected readonly errors = computed(() =>
    this.showErrors() ? this.invalidFields() : new Map<CreateField, string>(),
  );

  /** Opens the dialog whenever the host increments it (deferred loading). */
  readonly openRequest = input(0);

  constructor() {
    // Neither the dialog nor a plaintext token survive the session.
    effect(() => {
      if (!this.session.account()) this.close();
    });
    // After rendering, so the dialog element exists on the first request.
    afterRenderEffect(() => {
      if (this.openRequest() > 0) untracked(() => this.open());
    });
    afterRenderEffect(() => {
      const keys = this.focusRequest();
      if (!keys) return;
      untracked(() => {
        this.focusRequest.set(null);
        this.focusFirst(keys);
      });
    });
  }

  private focusFirst(keys: readonly string[]): void {
    const candidates = [
      ...this.dialog().nativeElement.querySelectorAll<HTMLElement>(
        '[data-focus]',
      ),
    ];
    for (const key of keys) {
      const target = candidates.find(
        (element) => element.dataset['focus'] === key,
      );
      if (target) {
        target.focus();
        return;
      }
    }
  }

  open(): void {
    this.admin.syncSession();
    this.resetForm();
    this.created.set(null);
    this.confirmingRevoke.set(null);
    this.confirmingRevokeAll.set(false);
    this.dialog().nativeElement.showModal();
    void this.admin.load();
    // Membership starts for the „neuen Token anlegen“ hint (ADR-30 §7).
    void this.sharing.refresh();
  }

  protected close(): void {
    this.resetForm();
    this.created.set(null);
    this.copyStatus.set('');
    this.confirmingRevoke.set(null);
    this.confirmingRevokeAll.set(false);
    const element = this.dialog().nativeElement;
    if (element.open) element.close();
  }

  protected creatableScope(scope: AgentTokenScope): boolean {
    return this.creatable.includes(scope);
  }

  /** False while the scope this one builds on is not chosen (#382). */
  protected requirementMet(scope: AgentTokenScope): boolean {
    const required = AGENT_TOKEN_SCOPE_REQUIREMENTS[scope];
    return !required || this.chosenScopes().has(required);
  }

  protected startCreate(): void {
    this.resetForm();
    this.created.set(null);
    this.creating.set(true);
  }

  protected cancelCreate(): void {
    this.resetForm();
  }

  private resetForm(): void {
    this.creating.set(false);
    this.showErrors.set(false);
    this.name.set('');
    this.chosenScopes.set(new Set(this.creatableScope('read') ? ['read'] : []));
    this.deleteConfirmed.set(false);
    this.streamMode.set('all');
    this.chosenStreams.set(new Set());
    this.expiryDays.set(DEFAULT_EXPIRY_DAYS);
    this.password.set('');
  }

  protected text(target: EventTarget | null, field: 'name' | 'password') {
    const value = target instanceof HTMLInputElement ? target.value : '';
    (field === 'name' ? this.name : this.password).set(value);
  }

  protected toggleScope(scope: AgentTokenScope, target: EventTarget | null) {
    if (!this.creatableScope(scope)) return;
    const checked = target instanceof HTMLInputElement && target.checked;
    this.chosenScopes.update((current) => {
      const next = new Set(current);
      if (checked) next.add(scope);
      else next.delete(scope);
      // A scope never stays chosen without the one it requires.
      for (const chosen of next) {
        const required = AGENT_TOKEN_SCOPE_REQUIREMENTS[chosen];
        if (required && !next.has(required)) next.delete(chosen);
      }
      return next;
    });
    // Delete always needs a fresh confirmation (ADR-28 §5, Variante A).
    if (scope === 'delete') this.deleteConfirmed.set(false);
  }

  protected confirmDelete(target: EventTarget | null): void {
    this.deleteConfirmed.set(
      target instanceof HTMLInputElement && target.checked,
    );
  }

  protected toggleStream(streamId: string, target: EventTarget | null) {
    const checked = target instanceof HTMLInputElement && target.checked;
    this.chosenStreams.update((current) => {
      const next = new Set(current);
      if (checked) next.add(streamId);
      else next.delete(streamId);
      return next;
    });
  }

  protected chooseExpiry(target: EventTarget | null): void {
    const value = target instanceof HTMLSelectElement ? target.value : '';
    this.expiryDays.set(value === 'none' ? null : Number(value));
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.canSubmit()) return;
    const invalid = CREATE_FIELDS.find((field) =>
      this.invalidFields().has(field),
    );
    if (invalid) {
      this.showErrors.set(true);
      this.focusRequest.set(this.focusKeys(invalid));
      return;
    }
    // A later server rejection (e.g. wrong password) is no input error.
    this.showErrors.set(false);
    const days = this.expiryDays();
    const name = this.name().trim();
    const password = this.password();
    // The password leaves the form state before the request is answered.
    this.password.set('');
    const token = await this.admin.create({
      name,
      scopes: this.scopes.filter((scope) => this.chosenScopes().has(scope)),
      streamIds:
        this.streamMode() === 'all'
          ? null
          : this.session
              .streams()
              .map((stream) => stream.streamId)
              .filter((id) => this.chosenStreams().has(id)),
      expiresAt:
        days === null
          ? null
          : new Date(Date.now() + days * 86_400_000).toISOString(),
      password,
      // canSubmit() guarantees the confirmed warning (ADR-28 §5).
      ...(this.deleteChosen() ? { deleteAcknowledged: true } : {}),
    });
    if (!token) return;
    this.resetForm();
    this.copyStatus.set('');
    this.created.set({ name, token });
    this.focusRequest.set(['created']);
  }

  /** `data-focus` keys of the first control of an invalid field. */
  private focusKeys(field: CreateField): readonly string[] {
    switch (field) {
      case 'scopes':
        return this.scopes.map((scope) => `scope:${scope}`);
      case 'streams':
        return [
          ...this.session
            .streams()
            .map((stream) => `stream:${stream.streamId}`),
          'stream-mode-selected',
        ];
      default:
        return [`token-${field}`];
    }
  }

  protected async copy(): Promise<void> {
    const created = this.created();
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.token);
      this.copyStatus.set(this.i18n.t('shell.copied'));
    } catch {
      this.copyStatus.set(this.i18n.t('shell.copyFailed'));
      this.tokenField()?.nativeElement.select();
    }
  }

  /** Drops the plaintext; it cannot be shown again. */
  protected done(): void {
    this.created.set(null);
    this.copyStatus.set('');
    this.focusRequest.set(['create', 'token-list']);
  }

  protected selectToken(target: EventTarget | null): void {
    if (target instanceof HTMLInputElement) target.select();
  }

  protected startRevoke(tokenId: string): void {
    this.confirmingRevoke.set(tokenId);
    this.focusRequest.set([`revoke-confirm:${tokenId}`]);
  }

  protected cancelRevoke(tokenId: string): void {
    this.confirmingRevoke.set(null);
    this.focusRequest.set([`revoke:${tokenId}`, 'token-list']);
  }

  protected async revoke(tokenId: string): Promise<void> {
    await this.admin.revoke(tokenId);
    this.confirmingRevoke.set(null);
    // A revoked token leaves the list; then the list heading takes focus.
    this.focusRequest.set([`revoke:${tokenId}`, 'token-list']);
  }

  protected startRevokeAll(): void {
    this.confirmingRevokeAll.set(true);
    this.focusRequest.set(['revoke-all-confirm']);
  }

  protected cancelRevokeAll(): void {
    this.confirmingRevokeAll.set(false);
    this.focusRequest.set(['revoke-all']);
  }

  protected async revokeAll(): Promise<void> {
    if (await this.admin.revokeAll()) this.created.set(null);
    this.confirmingRevokeAll.set(false);
    this.focusRequest.set(['revoke-all']);
  }

  /**
   * ADR-30 §7: the stored selection; streams without access (left,
   * removed, deleted) as „kein Zugriff“, and a stream joined again after
   * the token was created – where the old selection has no effect – with
   * the hint to create a new token.
   */
  protected streamNames(token: AgentTokenSummary): string {
    if (token.streamIds === null) return this.i18n.t('shell.allStreamsOption');
    const names = new Map(
      this.session.streams().map((stream) => [stream.streamId, stream.name]),
    );
    return token.streamIds
      .map((id) => {
        const name = names.get(id);
        if (name === undefined) return this.i18n.t('shell.noAccess');
        const joinedAt = this.sharing.joinedAt(id);
        return joinedAt !== undefined &&
          Date.parse(joinedAt) > Date.parse(token.createdAt)
          ? this.i18n.t('shell.rejoinCreateNewToken', { name })
          : name;
      })
      .join(', ');
  }

  protected scopeNames(token: AgentTokenSummary): string {
    const labels = this.labels();
    return token.scopes.map((scope) => labels[scope].short).join(', ');
  }

  protected expiry(token: AgentTokenSummary): string {
    if (token.expiresAt === null) return this.i18n.t('shell.noExpiry');
    const date = formatDate(token.expiresAt, this.i18n.locale());
    return Date.parse(token.expiresAt) <= Date.now()
      ? this.i18n.t('shell.expiredOn', { date })
      : this.i18n.t('shell.expiresOn', { date });
  }

  protected lastUsed(token: AgentTokenSummary): string {
    return token.lastUsedAt === null
      ? this.i18n.t('shell.neverUsed')
      : this.i18n.t('shell.lastUsedAt', {
          date: formatDateTime(token.lastUsedAt, this.i18n.locale()),
        });
  }
}

function formatDate(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(locale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatDateTime(iso: string, locale: string): string {
  return new Date(iso).toLocaleString(locale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
