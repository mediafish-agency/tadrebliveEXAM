// Copied from ECMS Pro apps/web/src/app/shared/site-editor/bilingual-text.ts (commit 22554e87), unchanged.
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiTextarea } from '@taiga-ui/kit';
import { TID, type L, type Lang } from '@exam/shared';
import { copyArabic } from './doc-ops';
import { CharCount } from './editor-ui';
import { MarkdownEditor } from './markdown-editor';
import { LabelFor } from './label-for';

export type BilingualKind = 'text' | 'textarea' | 'markdown';

let seq = 0;

/**
 * A bilingual text of the inspector (every catalog text is `L`): Arabic and English side by side — stacked when the
 * inspector is narrow (a container query) and always for Markdown —, each with its character counter and the
 * language's completeness dot, and «نسخ من العربية» to start the English from the Arabic.
 * Tests type into `[data-testid=cms-field-<path>-ar]` / `-en`.
 */
@Component({
  selector: 'ecms-bilingual-text',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiError, TuiInput, TuiLabel, LabelFor, TuiTextfield, TuiTextarea, CharCount, MarkdownEditor],
  template: `
    <div class="head">
      <span class="label" [id]="uid + '-l'">{{ label() }}@if (required()) {<span class="req" aria-hidden="true">*</span>}</span>
      @if (!readonly()) {
        <button tuiButton type="button" appearance="flat" size="xs" iconStart="@tui.copy" class="copy" [disabled]="!value().ar.trim()"
                [attr.data-testid]="TID.cms.copyArabic(path())" (click)="emit(copy(value()))">{{ 'cms.inspector.copyArabic' | transloco }}</button>
      }
    </div>
    <div class="pair" [class.stack]="kind() === 'markdown'">
      @for (side of sides; track side.lang) {
        <div class="side" [attr.data-missing]="missingIn(side.lang)">
          @if (kind() === 'markdown') {
            <span class="side-label" [id]="uid + '-' + side.lang">{{ ('cms.inspector.in.' + side.lang) | transloco }}<span class="mark" aria-hidden="true"></span></span>
            <ecms-markdown-editor [value]="value()[side.lang]" [dir]="side.dir" [lang]="side.lang" [readonly]="readonly()" [max]="max()"
                                  [labelledBy]="uid + '-l ' + uid + '-' + side.lang" [testId]="base() + '-' + side.lang" (valueChange)="set(side.lang, $event)" />
          } @else {
            <tui-textfield [invalid]="!!error()">
              <label tuiLabel [id]="uid + '-' + side.lang">{{ ('cms.inspector.in.' + side.lang) | transloco }}<span class="mark" aria-hidden="true"></span></label>
              @if (kind() === 'textarea') {
                <textarea tuiTextarea [min]="2" [max]="8" [dir]="side.dir" [lang]="side.lang" [readOnly]="readonly()" [attr.maxlength]="maxLength()"
                          [attr.aria-labelledby]="uid + '-l ' + uid + '-' + side.lang"
                          [ngModel]="value()[side.lang]" (ngModelChange)="set(side.lang, $event)" [attr.data-testid]="base() + '-' + side.lang"></textarea>
              } @else {
                <input tuiInput autocomplete="off" [dir]="side.dir" [lang]="side.lang" [readOnly]="readonly()" [attr.maxlength]="maxLength()"
                       [attr.aria-labelledby]="uid + '-l ' + uid + '-' + side.lang"
                       [ngModel]="value()[side.lang]" (ngModelChange)="set(side.lang, $event)" [attr.data-testid]="base() + '-' + side.lang" />
              }
            </tui-textfield>
            @if (max()) { <ecms-char-count class="count" [text]="value()[side.lang]" [max]="max()!" /> }
          }
        </div>
      }
    </div>
    @if (error()) { <tui-error [error]="error()" /> }
    @if (hint()) { <small class="field-hint">{{ hint() }}</small> }
  `,
  styles: `
    :host { display: block; container-type: inline-size; }
    .head { display: flex; align-items: center; justify-content: space-between; gap: var(--ecms-space-2); margin-block-end: var(--ecms-space-1); min-block-size: 28px; }
    .label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .req { color: var(--ecms-text-3); margin-inline-start: 2px; }
    .copy { flex: none; }
    .pair { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--ecms-space-2); }
    @container (min-width: 520px) { .pair:not(.stack) { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .side { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    .count { align-self: flex-end; }
    tui-textfield { inline-size: 100%; }
    .side-label { font: var(--ecms-font-caption); color: var(--ecms-text-2); display: inline-flex; align-items: center; gap: 4px; }
    .mark { display: none; inline-size: 7px; block-size: 7px; border-radius: 50%; margin-inline-start: 4px; box-shadow: inset 0 0 0 2px var(--ecms-warn); vertical-align: middle; }
    .side[data-missing='true'] .mark { display: inline-block; }
    /* the English input is LTR inside an RTL textfield: Taiga pads by the field's own direction */
    :host-context([dir='rtl']) [tuiInput][dir='ltr'] { text-align: end; }
    .field-hint { display: block; margin-block-start: var(--ecms-space-1); color: var(--ecms-text-3); font: var(--ecms-font-caption); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BilingualText {
  protected readonly TID = TID;
  /** ids of the field's label and of each language's label: an input is named «<field> بالعربية» (aria-labelledby) */
  protected readonly uid = `ecms-bl-${++seq}`;
  readonly label = input('');
  readonly value = input<L>({ ar: '', en: '' });
  readonly kind = input<BilingualKind>('text');
  /** the catalog's limit per language (the counter; also the input's maxlength unless `hardMax` is given) */
  readonly max = input<number | null>(null);
  /** a longer storage limit (SEO texts: the counter warns at 60 / 160, typing stops at 200 / 400) */
  readonly hardMax = input<number | null>(null);
  readonly required = input(false);
  /** required-but-empty per language (completeness) */
  readonly missing = input<{ ar: boolean; en: boolean }>({ ar: false, en: false });
  readonly hint = input<string | null>(null);
  readonly error = input<string | null>(null);
  readonly readonly = input(false);
  /** the field's data path ('items.2.title'): its test ids */
  readonly path = input('');
  /** the test id base of the two inputs (`<base>-ar` / `<base>-en`); default TID.cms.field(path) */
  readonly testId = input<string | null>(null);
  protected readonly base = computed(() => this.testId() ?? TID.cms.field(this.path()));
  readonly valueChange = output<L>();

  protected readonly sides: readonly { lang: Lang; dir: 'rtl' | 'ltr' }[] = [{ lang: 'ar', dir: 'rtl' }, { lang: 'en', dir: 'ltr' }];
  /** the browser stops typing at the limit (zod refuses longer texts anyway) */
  protected readonly maxLength = computed(() => this.hardMax() ?? this.max() ?? null);
  protected readonly copy = copyArabic;

  protected missingIn(lang: Lang): boolean {
    return this.missing()[lang];
  }

  protected set(lang: Lang, text: string): void {
    this.emit({ ...this.value(), [lang]: text ?? '' });
  }

  protected emit(v: L): void {
    if (!this.readonly()) this.valueChange.emit(v);
  }
}
