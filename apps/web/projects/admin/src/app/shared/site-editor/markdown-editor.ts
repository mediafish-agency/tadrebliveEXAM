// Copied from ECMS Pro apps/web/src/app/shared/site-editor/markdown-editor.ts (commit 22554e87), unchanged.
import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, inject, input, output, viewChild } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiHint } from '@taiga-ui/core';
import { MARKDOWN_TOOLBAR, type Lang, type MarkdownToolbarAction } from '@exam/shared';
import { CharCount } from './editor-ui';
import { applyMarkdown, type ToolbarArgs } from './markdown-toolbar';
import { variantFor } from './media-store';

const ICON: Record<MarkdownToolbarAction, string> = {
  bold: '@tui.bold', h2: '@tui.heading-2', h3: '@tui.heading-3', bulletList: '@tui.list', orderedList: '@tui.list-ordered', quote: '@tui.text-quote',
  link: '@tui.link', image: '@tui.image-plus', callout: '@tui.message-square-warning',
};

/**
 * Markdown with a toolbar (docs/SAAS-DESIGN.md §5.3 "Blog and help"; MARKDOWN_TOOLBAR): bold, H2 / H3, lists, quote,
 * link (the link picker), image (from the media library: an uploaded `/files/…` path and its alt text) and callout.
 * A plain textarea underneath, so the stored value is always plain Markdown. Ctrl/⌘+B = bold, Ctrl/⌘+K = link.
 */
@Component({
  selector: 'ecms-markdown-editor',
  imports: [TranslocoPipe, TuiButton, TuiHint, CharCount],
  template: `
    <div class="box" [class.ro]="readonly()">
      @if (!readonly()) {
        <div class="bar" role="toolbar" [attr.aria-label]="'cms.md.toolbar' | transloco">
          @for (a of actions; track a) {
            <button tuiIconButton type="button" appearance="flat" size="xs" [iconStart]="icon[a]" [tuiHint]="('cms.md.' + a) | transloco"
                    (mousedown)="$event.preventDefault()" (click)="run(a)">{{ ('cms.md.' + a) | transloco }}</button>
          }
        </div>
      }
      <textarea #ta class="ta" [dir]="dir()" [attr.lang]="lang()" [readOnly]="readonly()" [value]="value()" [attr.maxlength]="max()"
                [attr.rows]="rows()" [attr.data-testid]="testId()" [attr.aria-label]="label() || null"
                [attr.aria-labelledby]="labelledBy() || null"
                (input)="valueChange.emit(ta.value)" (keydown)="key($event)"></textarea>
    </div>
    @if (max()) { <ecms-char-count class="count" [text]="value()" [max]="max()!" /> }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 2px; }
    .box { border-radius: var(--ecms-radius-m); box-shadow: inset 0 0 0 1px var(--tui-border-normal, var(--ecms-border-strong)); background: var(--ecms-surface); overflow: hidden; }
    .box:focus-within { box-shadow: inset 0 0 0 2px var(--ecms-focus); }
    .bar { display: flex; flex-wrap: wrap; gap: 2px; padding: 4px; border-block-end: 1px solid var(--ecms-border); background: var(--ecms-surface-2); }
    .ta {
      display: block; inline-size: 100%; box-sizing: border-box; border: 0; outline: 0; resize: vertical; padding: var(--ecms-space-3);
      background: transparent; color: var(--ecms-text); font: 14px/1.7 var(--ecms-font); min-block-size: 8rem;
    }
    .ta[dir='ltr'] { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
    .count { align-self: flex-end; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MarkdownEditor {
  readonly value = input('');
  readonly dir = input<'rtl' | 'ltr'>('rtl');
  readonly lang = input<Lang>('ar');
  readonly readonly = input(false);
  readonly max = input<number | null>(null);
  readonly rows = input(8);
  readonly label = input('');
  /** ids of the elements that name the textarea (BilingualText: the field's label and the language) */
  readonly labelledBy = input<string | null>(null);
  readonly testId = input<string | null>(null);
  readonly valueChange = output<string>();

  protected readonly actions = MARKDOWN_TOOLBAR;
  protected readonly icon = ICON;
  private readonly ta = viewChild.required<ElementRef<HTMLTextAreaElement>>('ta');
  private readonly injector = inject(Injector);

  protected key(e: KeyboardEvent): void {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'b') {
      e.preventDefault();
      void this.run('bold');
    } else if (k === 'k') {
      e.preventDefault();
      void this.run('link');
    }
  }

  protected async run(action: MarkdownToolbarAction): Promise<void> {
    if (this.readonly()) return;
    const el = this.ta().nativeElement;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const args: ToolbarArgs = {};
    // the pickers are loaded when asked for: they edit texts with BilingualText, which holds this editor (an import cycle)
    if (action === 'link') {
      const { openLinkDialog } = await import('./link-picker');
      const href = await openLinkDialog(this.injector, { href: null, label: el.value.slice(start, end) });
      if (!href) return el.focus();
      args.href = href;
    } else if (action === 'image') {
      const { openMediaPicker } = await import('./media-picker.dialog');
      const pick = await openMediaPicker(this.injector);
      if (!pick) return el.focus();
      // the 1280 variant (media-picker.dialog mediaSrc): a body image never needs more
      args.src = variantFor(pick.media, 1280)?.path ?? '';
      args.alt = pick.alt?.[this.lang()] || pick.media.alt[this.lang()] || '';
    }
    const r = applyMarkdown(action, el.value, start, end, args);
    if (r.text === el.value) return el.focus();
    el.value = r.text;
    this.valueChange.emit(r.text);
    afterNextRender(() => {
      el.focus();
      el.setSelectionRange(r.start, r.end);
    }, { injector: this.injector });
  }
}
