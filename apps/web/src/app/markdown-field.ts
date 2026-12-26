/**
 * #386 (ADR-41): live formatting. The textarea stays native (caret, IME,
 * spellcheck, undo) with transparent glyphs; a layer behind it paints the
 * same text from the parser runs. Glyph advances never change, so line breaks
 * and caret positions stay the textarea's own.
 */
import {
  type AfterViewChecked,
  Directive,
  ElementRef,
  type OnDestroy,
  type OnInit,
  inject,
} from '@angular/core';
import { markdownRuns, type MarkdownRun } from '@dream-stream/contracts';

/** Everything that decides where a glyph lands. */
const COPIED = [
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'line-height',
  'letter-spacing',
  'word-spacing',
  'text-indent',
  'text-transform',
  'text-align',
  'tab-size',
  'direction',
  'white-space',
  'overflow-wrap',
  'word-break',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
] as const;

function classes(run: MarkdownRun): string {
  if (run.kind !== 'text') return 'md-m';
  return [
    run.bold && 'md-b',
    run.italic && 'md-i',
    run.strike && 'md-s',
    run.code && 'md-c',
    run.href !== null && 'md-l',
  ]
    .filter(Boolean)
    .join(' ');
}

@Directive({ selector: 'textarea[appMarkdownField]' })
export class MarkdownField implements OnInit, AfterViewChecked, OnDestroy {
  private readonly field =
    inject<ElementRef<HTMLTextAreaElement>>(ElementRef).nativeElement;
  private readonly overlay = document.createElement('div');
  private readonly paper = document.createElement('div');
  private painted: string | null = null;
  private resize: ResizeObserver | null = null;
  private readonly listeners = new AbortController();

  ngOnInit(): void {
    this.overlay.className = 'md-overlay';
    this.overlay.setAttribute('aria-hidden', 'true');
    this.overlay.append(this.paper);
    this.field.before(this.overlay);
    this.field.classList.add('md-field');
    const options = { signal: this.listeners.signal, passive: true };
    // Synchronous, so composed (IME) text is never invisible for a frame.
    this.field.addEventListener('input', () => this.paint(), options);
    this.field.addEventListener('compositionend', () => this.paint(), options);
    this.field.addEventListener('scroll', () => this.scroll(), options);
    if (typeof ResizeObserver === 'function') {
      this.resize = new ResizeObserver(() => this.place());
      this.resize.observe(this.field);
    }
  }

  /** Values set by the app ([value], clearing) arrive with a render. */
  ngAfterViewChecked(): void {
    if (this.field.value !== this.painted) this.paint();
  }

  ngOnDestroy(): void {
    this.listeners.abort();
    this.resize?.disconnect();
    this.overlay.remove();
  }

  private paint(): void {
    const text = this.field.value;
    this.painted = text;
    const spans = markdownRuns(text).map((run) =>
      this.span(text.slice(run.start, run.end), classes(run)),
    );
    // A trailing line break needs something on the last line.
    this.paper.replaceChildren(...spans, this.span('\u200b', ''));
    this.place();
    this.checkItalics();
  }

  /** The text goes into CSS content: no second copy of the draft in the DOM. */
  private span(text: string, className: string): HTMLSpanElement {
    const span = document.createElement('span');
    span.dataset['t'] = text;
    span.className = className;
    return span;
  }

  /** Over the padding box of the field, without its scrollbar. */
  private place(): void {
    const style = getComputedStyle(this.field);
    for (const property of COPIED)
      this.paper.style.setProperty(property, style.getPropertyValue(property));
    const { offsetLeft, offsetTop, clientLeft, clientTop } = this.field;
    Object.assign(this.overlay.style, {
      left: `${offsetLeft + clientLeft}px`,
      top: `${offsetTop + clientTop}px`,
      width: `${this.field.clientWidth}px`,
      height: `${this.field.clientHeight}px`,
    });
    this.scroll();
  }

  private scroll(): void {
    this.paper.style.transform = `translateY(${-this.field.scrollTop}px)`;
  }

  /** A real italic face may be narrower: then slant is only hinted. */
  private checkItalics(): void {
    for (const span of this.paper.querySelectorAll<HTMLElement>('.md-i')) {
      const slanted = span.getBoundingClientRect().width;
      span.classList.replace('md-i', 'md-u');
      if (Math.abs(span.getBoundingClientRect().width - slanted) < 0.02)
        span.classList.replace('md-u', 'md-i');
    }
  }
}
