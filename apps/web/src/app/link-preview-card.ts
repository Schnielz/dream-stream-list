import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { LinkPreviews } from './link-previews';
import type { EntryLink } from './links';

/**
 * Messenger-style preview of one link (ADR-25). Until (or unless) a preview
 * exists, the plain link chip is shown, so the link is always reachable.
 */
@Component({
  selector: 'app-link-preview-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let current = state();
    @if (current.status === 'ready') {
      @let preview = current.preview;
      <a
        class="preview-card"
        [class.with-photo]="
          current.imageUrl && preview.image?.kind === 'photo' && !imageFailed()
        "
        [href]="link().href"
        target="_blank"
        rel="noopener noreferrer"
        referrerpolicy="no-referrer"
        [attr.aria-label]="
          'Link öffnen: ' +
          (preview.title ?? link().host) +
          ' (' +
          link().href +
          ')'
        "
        [title]="link().href"
      >
        @if (current.imageUrl && !imageFailed()) {
          <img
            [class.photo]="preview.image?.kind === 'photo'"
            [class.icon]="preview.image?.kind === 'icon'"
            [src]="current.imageUrl"
            alt=""
            loading="lazy"
            decoding="async"
            (error)="imageFailed.set(true)"
          />
        }
        <span class="preview-text">
          @if (preview.title) {
            <span class="preview-title">{{ preview.title }}</span>
          }
          @if (preview.description && !compact()) {
            <span class="preview-description">{{ preview.description }}</span>
          }
          <span class="preview-site"
            >{{ preview.siteName ?? link().host
            }}<span class="preview-arrow" aria-hidden="true">↗</span></span
          >
        </span>
      </a>
    } @else if (current.status === 'loading' && showLoading()) {
      <span class="preview-loading" role="status">Vorschau wird geladen …</span>
    } @else {
      <a
        class="entry-link"
        [href]="link().href"
        target="_blank"
        rel="noopener noreferrer"
        referrerpolicy="no-referrer"
        [attr.aria-label]="'Link öffnen: ' + link().href"
        [title]="link().href"
        >{{ link().host
        }}<span class="entry-link-arrow" aria-hidden="true">↗</span></a
      >
    }
  `,
  styles: `
    :host {
      display: block;
      container-type: inline-size;
      min-width: 0;
      max-width: 100%;
    }
    .preview-card {
      display: flex;
      gap: 10px;
      align-items: center;
      box-sizing: border-box;
      width: 100%;
      max-width: 420px;
      margin: 2px 0 6px;
      padding: 6px;
      border: 1px solid var(--line);
      border-left: 3px solid var(--green);
      border-radius: 10px;
      background: var(--green-soft);
      color: var(--ink);
      text-decoration: none;
      overflow: hidden;
    }
    .preview-card:focus-visible {
      outline: 2px solid var(--green);
      outline-offset: 2px;
    }
    img {
      flex: none;
      border-radius: 6px;
      background: var(--paper);
      object-fit: cover;
    }
    img.photo {
      width: 60px;
      height: 60px;
    }
    /* Wider rows (desktop, composer): a larger thumbnail. */
    @container (min-width: 320px) {
      img.photo {
        width: 76px;
        height: 76px;
      }
    }
    img.icon {
      width: 32px;
      height: 32px;
      object-fit: contain;
    }
    .preview-text {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }
    .preview-title {
      font-size: 13px;
      font-weight: 600;
      line-height: 1.3;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      overflow-wrap: anywhere;
    }
    .preview-description {
      color: var(--muted);
      font-size: 12px;
      line-height: 1.3;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      overflow-wrap: anywhere;
    }
    .preview-site {
      color: var(--green);
      font-size: 11px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .preview-arrow,
    .entry-link-arrow {
      margin-left: 4px;
    }
    .preview-loading {
      display: inline-block;
      margin: 2px 0 6px;
      color: var(--muted);
      font-size: 12px;
    }
    .entry-link {
      display: inline-flex;
      align-items: center;
      min-height: 24px;
      max-width: 100%;
      margin-bottom: 6px;
      padding: 0 8px;
      border-radius: 12px;
      background: var(--green-soft);
      color: var(--green);
      font-size: 12px;
      text-decoration: none;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    .entry-link:focus-visible {
      outline: 2px solid currentColor;
      outline-offset: 2px;
    }
  `,
})
export class LinkPreviewCard {
  private readonly previews = inject(LinkPreviews);
  readonly link = input.required<EntryLink>();
  /** Without a description (headings). */
  readonly compact = input(false);
  /** Composer: say that a preview is on its way. */
  readonly showLoading = input(false);
  /** No network: keep the chip, do not ask the Pi. */
  readonly offline = input(false);
  protected readonly imageFailed = signal(false);
  protected readonly state = computed(() =>
    this.offline()
      ? ({ status: 'none' } as const)
      : this.previews.get(this.link().href)(),
  );
}
