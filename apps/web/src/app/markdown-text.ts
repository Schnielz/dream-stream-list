import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { markdownParts, type SearchPart } from './markdown-view';

interface Group {
  readonly list: SearchPart['list'];
  readonly line: number | undefined;
  readonly parts: SearchPart[];
}

/**
 * Formatted entry text (#386). Only phrasing content, so it may sit inside a
 * button; no whitespace between the elements (the text is `pre-wrap`).
 */
@Component({
  selector: 'app-markdown-text',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet],
  template: `@for (group of groups(); track $index) {
      @if (group.list) {
        <span
          class="md-line"
          [class.md-bullet]="group.list === 'bullet'"
          [class.md-ordered]="group.list === 'ordered'"
          ><ng-container
            [ngTemplateOutlet]="content"
            [ngTemplateOutletContext]="{ $implicit: group.parts }"
        /></span>
      } @else {
        <ng-container
          [ngTemplateOutlet]="content"
          [ngTemplateOutletContext]="{ $implicit: group.parts }"
        />
      }
    }
    <ng-template #content let-items>
      @for (part of asParts(items); track $index) {
        @if (part.hit >= 0) {
          <mark
            [class.active-match]="part.hit === activeHit()"
            [class.md-bold]="part.bold"
            [class.md-italic]="part.italic"
            [class.md-strike]="part.strike"
            [class.md-code]="part.code"
            [class.link-text]="part.link"
            [class.md-label]="part.href"
            >{{ part.text }}</mark
          >
        } @else if (anchors() && part.href) {
          <a
            class="link-text"
            [class.md-bold]="part.bold"
            [class.md-italic]="part.italic"
            [class.md-strike]="part.strike"
            [class.md-code]="part.code"
            [href]="part.href"
            [title]="part.href"
            target="_blank"
            rel="noopener noreferrer"
            referrerpolicy="no-referrer"
            >{{ part.text }}</a
          >
        } @else {
          <span
            [class.md-bold]="part.bold"
            [class.md-italic]="part.italic"
            [class.md-strike]="part.strike"
            [class.md-code]="part.code"
            [class.link-text]="part.link"
            [class.md-label]="part.href"
            >{{ part.text }}</span
          >
        }
      }
    </ng-template>`,
  styleUrl: './markdown-text.css',
})
export class MarkdownText {
  /** Raw entry text, shown in full; ignored when `parts` is given. */
  readonly text = input('');
  readonly parts = input<readonly SearchPart[] | null>(null);
  readonly activeHit = input(-1);
  /** Markdown links as anchors (never inside a button). */
  readonly anchors = input(false);

  protected readonly groups = computed(() => {
    const groups: Group[] = [];
    for (const part of this.parts() ?? markdownParts(this.text())) {
      const last = groups.at(-1);
      if (last && last.line === part.line) last.parts.push(part);
      else groups.push({ list: part.list, line: part.line, parts: [part] });
    }
    return groups;
  });

  protected asParts(items: unknown): SearchPart[] {
    return items as SearchPart[];
  }
}
