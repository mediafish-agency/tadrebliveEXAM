// Copied from ECMS Pro apps/web/src/app/shared/site-editor/inspector-field.ts (commit 22554e87), changed: toLatinDigits from the web app's core/digits.ts.
import { ChangeDetectionStrategy, Component, Injector, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { CdkDrag, CdkDragHandle, CdkDropList, type CdkDragDrop } from '@angular/cdk/drag-drop';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiError, TuiHint, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiChip, TuiSelect, TuiSwitch } from '@taiga-ui/kit';
import { TID, isSafeHref, type BlockField, type L, type SiteLink, type SiteMediaRef } from '@exam/shared';
import { toLatinDigits } from '../../../../../../src/app/core/digits';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { NumPipe } from '../../core/i18n/pipes';
import { BilingualText } from './bilingual-text';
import { insertAt, moveItem, pathKey, removeAt, type FieldPath } from './doc-ops';
import { IconField } from './icon-picker';
import {
  canAddItem, canRemoveItem, controlOf, itemCaption, itemPrerequisite, issueUnder, missingUnder, newListItem, optionKey, parseYoutubeId, selectValue,
  visibleFields,
} from './inspector-model';
import { LinkField } from './link-picker';
import { MediaField } from './media-field';
import { MediaStore } from './media-store';
import { openMediaPicker } from './media-picker.dialog';
import { LabelFor } from './label-for';

/** A change of one value at `path` (inside the section's data). */
export interface FieldChange {
  path: FieldPath;
  value: unknown;
}

/** The section's completeness and zod problems, passed down the field tree. */
export interface FieldContext {
  variant: string | null;
  /** the section's data (a field may look at a sibling: the video's poster) */
  data?: Readonly<Record<string, unknown>>;
  missing: { ar: ReadonlySet<string>; en: ReadonlySet<string> };
  issues: ReadonlyMap<string, string>;
  readonly: boolean;
}

const NUMBER_RE = /^[0-9]{1,9}(?:[.,][0-9]{1,2})?$/;
const TAG_RE = /^[a-z][a-z0-9_]{1,30}$/;

/**
 * One field of the inspector, drawn from its catalog hint (inspector-model.ts `controlOf`): bilingual texts, plain
 * texts, links, URLs, images, icons, selects, switches, numbers, YouTube videos, mock-screen drawings, tags, and the
 * list editor (drag to reorder, move up / down for the keyboard, duplicate, delete, collapse; a list of lines for
 * `scalar` lists). Lists render their item fields with this same component, so any nesting the catalog has works.
 */
@Component({
  selector: 'ecms-inspector-field',
  imports: [
    NgTemplateOutlet, FormsModule, CdkDrag, CdkDragHandle, CdkDropList, TranslocoPipe, TuiButton, TuiButtonLoading, TuiChevron, TuiChip, TuiDataList, TuiDropdown, TuiError, TuiHint, TuiIcon,
    TuiInput, TuiLabel, LabelFor, TuiSelect, TuiSwitch, TuiTextfield, BilingualText, IconField, LinkField, MediaField, NumPipe,
  ],
  template: `
    @switch (control()) {
      @case ('text-l') {
        <ecms-bilingual-text kind="text" [label]="label()" [value]="lValue()" [max]="field().max ?? null" [required]="!!field().required" [missing]="missingBoth()"
                             [hint]="hint()" [error]="error()" [readonly]="ctx().readonly" [path]="key()" (valueChange)="emit($event)" />
      }
      @case ('textarea-l') {
        <ecms-bilingual-text kind="textarea" [label]="label()" [value]="lValue()" [max]="field().max ?? null" [required]="!!field().required" [missing]="missingBoth()"
                             [hint]="hint()" [error]="error()" [readonly]="ctx().readonly" [path]="key()" (valueChange)="emit($event)" />
      }
      @case ('markdown-l') {
        <ecms-bilingual-text kind="markdown" [label]="label()" [value]="lValue()" [max]="field().max ?? null" [required]="!!field().required" [missing]="missingBoth()"
                             [hint]="hint()" [error]="error()" [readonly]="ctx().readonly" [path]="key()" (valueChange)="emit($event)" />
      }
      @case ('text') {
        <tui-textfield [invalid]="!!error()">
          <label tuiLabel>{{ label() }}</label>
          <input tuiInput autocomplete="off" dir="auto" [readOnly]="ctx().readonly" [attr.maxlength]="field().max ?? null" [attr.data-testid]="testId()"
                 [ngModel]="strValue()" (ngModelChange)="emitText($event)" />
        </tui-textfield>
        <ng-container [ngTemplateOutlet]="foot" />
      }
      @case ('link') {
        <ecms-link-field [label]="label()" [value]="linkValue()" [required]="!!field().required" [missing]="missingBoth()" [readonly]="ctx().readonly"
                         [hint]="hint()" [error]="error()" [path]="key()" [testId]="testId()" (valueChange)="emit($event)" />
      }
      @case ('url') {
        <tui-textfield iconStart="@tui.link" [invalid]="!!localError() || !!error()">
          <label tuiLabel>{{ label() }}</label>
          <input tuiInput dir="ltr" inputmode="url" autocomplete="off" [readOnly]="ctx().readonly" [attr.data-testid]="testId()"
                 [ngModel]="text()" (ngModelChange)="onUrl($event)" />
        </tui-textfield>
        <ng-container [ngTemplateOutlet]="foot" />
      }
      @case ('media') {
        <ecms-media-field [label]="label()" [value]="mediaValue()" [required]="!!field().required" [readonly]="ctx().readonly" [hint]="hint()"
                          [path]="key()" [testId]="testId()" (valueChange)="emit($event)" />
      }
      @case ('icon') {
        <ecms-icon-field [label]="label()" [value]="strValue() || null" [allowNone]="!field().required && allowNullIcon()" [readonly]="ctx().readonly"
                         [testId]="testId()" (valueChange)="emit($event)" />
      }
      @case ('select') { <ng-container [ngTemplateOutlet]="choice" /> }
      @case ('mock') { <ng-container [ngTemplateOutlet]="choice" /> }
      @case ('toggle') {
        <label class="switch">
          <input tuiSwitch type="checkbox" [disabled]="ctx().readonly" [attr.data-testid]="testId()" [ngModel]="!!value()" (ngModelChange)="emit(!!$event)" />
          <span>{{ label() }}</span>
        </label>
        <ng-container [ngTemplateOutlet]="foot" />
      }
      @case ('number') {
        <tui-textfield [invalid]="!!localError() || !!error()">
          <label tuiLabel>{{ label() }}</label>
          <input tuiInput dir="ltr" inputmode="decimal" autocomplete="off" [readOnly]="ctx().readonly" [attr.data-testid]="testId()"
                 [ngModel]="text()" (ngModelChange)="onNumber($event)" />
        </tui-textfield>
        <ng-container [ngTemplateOutlet]="foot" />
      }
      @case ('video') {
        <tui-textfield iconStart="@tui.circle-play" [invalid]="!!localError() || !!error()">
          <label tuiLabel>{{ label() }}</label>
          <input tuiInput dir="ltr" inputmode="url" autocomplete="off" [readOnly]="ctx().readonly" [attr.data-testid]="testId()"
                 [ngModel]="text()" (ngModelChange)="onVideo($event)" />
        </tui-textfield>
        @if (strValue()) { <small class="ok"><tui-icon icon="@tui.circle-check" /><bdi dir="ltr">{{ strValue() }}</bdi></small> }
        <ng-container [ngTemplateOutlet]="foot" />
        @if (strValue() && !ctx().readonly && !ctx().data?.['poster']) {
          <div class="poster">
            <small class="field-hint">{{ 'cms.inspector.posterAuto' | transloco }}</small>
            <button tuiButton type="button" size="xs" appearance="secondary" iconStart="@tui.image-down" [loading]="capturing()"
                    [attr.data-testid]="TID.cms.field(key() + '.poster')" (click)="capturePoster()">{{ 'cms.inspector.posterCapture' | transloco }}</button>
          </div>
        }
      }
      @case ('tags') {
        <span class="label">{{ label() }}</span>
        <div class="tags">
          @for (t of tagValues(); track t) {
            <span tuiChip size="s" class="tag"><bdi dir="ltr">{{ t }}</bdi>
              @if (!ctx().readonly) {
                <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.x" (click)="removeTag(t)">{{ 'common.remove' | transloco }}</button>
              }
            </span>
          }
        </div>
        @if (!ctx().readonly && canAddTag()) {
          <tui-textfield tuiTextfieldSize="s" [invalid]="!!localError()">
            <label tuiLabel>{{ 'cms.inspector.addTag' | transloco }}</label>
            <input tuiInput dir="ltr" autocomplete="off" [attr.data-testid]="testId()" [ngModel]="text()" (ngModelChange)="text.set($event)"
                   (keydown.enter)="$event.preventDefault(); addTag()" (blur)="addTag()" />
          </tui-textfield>
        }
        <ng-container [ngTemplateOutlet]="foot" />
      }
      @case ('lines') {
        <div class="list-head">
          <span class="label">{{ label() }}</span>
          <bdi dir="ltr" class="count">{{ listValue().length | num }} / {{ field().max ?? '∞' }}</bdi>
        </div>
        <div class="lines" cdkDropList [cdkDropListDisabled]="ctx().readonly" (cdkDropListDropped)="drop($event)">
          @for (line of listValue(); track $index; let i = $index) {
            <div class="line" cdkDrag cdkDragLockAxis="y">
              <button type="button" class="grip" cdkDragHandle [attr.aria-label]="'cms.inspector.drag' | transloco" tabindex="-1"><tui-icon icon="@tui.grip-vertical" /></button>
              <ecms-bilingual-text class="grow" kind="text" [label]="itemLabel(i)" [value]="asL(line)" [max]="lineField()?.max ?? null" [required]="!!lineField()?.required"
                                   [missing]="missingAt(i)" [readonly]="ctx().readonly" [path]="key() + '.' + i" (valueChange)="setItem(i, $event)" />
              @if (!ctx().readonly) {
                <div class="row-btns">
                  <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.arrow-up" [disabled]="i === 0" (click)="move(i, i - 1)">{{ 'cms.inspector.up' | transloco }}</button>
                  <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.arrow-down" [disabled]="i === listValue().length - 1" (click)="move(i, i + 1)">{{ 'cms.inspector.down' | transloco }}</button>
                  <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.trash-2" (click)="remove(i)">{{ 'common.delete' | transloco }}</button>
                </div>
              }
            </div>
          }
        </div>
        @if (!ctx().readonly && canAdd()) {
          <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.plus" class="add" [attr.data-testid]="testId()" (click)="add()">{{ 'cms.inspector.addLine' | transloco }}</button>
        }
        <ng-container [ngTemplateOutlet]="foot" />
      }
      @case ('list') {
        <div class="list-head">
          <span class="label">{{ label() }}</span>
          <bdi dir="ltr" class="count">{{ listValue().length | num }} / {{ field().max ?? '∞' }}</bdi>
        </div>
        <div class="items" cdkDropList [cdkDropListDisabled]="ctx().readonly" (cdkDropListDropped)="drop($event)">
          @for (item of listValue(); track $index; let i = $index) {
            <section class="item" cdkDrag cdkDragLockAxis="y" [class.open]="isOpen(i)" [attr.data-missing]="itemMissing(i)">
              <header class="item-head">
                <button type="button" class="grip" cdkDragHandle [attr.aria-label]="'cms.inspector.drag' | transloco" tabindex="-1"><tui-icon icon="@tui.grip-vertical" /></button>
                <button type="button" class="toggle" [attr.aria-expanded]="isOpen(i)" (click)="toggle(i)">
                  <tui-icon [icon]="isOpen(i) ? '@tui.chevron-down' : '@tui.chevron-right'" class="chev" [class.rtl-flip]="!isOpen(i)" />
                  <bdi class="caption">{{ caption(item) || itemLabel(i) }}</bdi>
                  @if (itemMissing(i)) { <span class="dot" [attr.title]="'cms.inspector.itemIncomplete' | transloco"></span> }
                </button>
                @if (!ctx().readonly) {
                  <div class="row-btns">
                    <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.arrow-up" [disabled]="i === 0" (click)="move(i, i - 1)">{{ 'cms.inspector.up' | transloco }}</button>
                    <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.arrow-down" [disabled]="i === listValue().length - 1" (click)="move(i, i + 1)">{{ 'cms.inspector.down' | transloco }}</button>
                    <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.copy-plus" [disabled]="!canAdd()" (click)="duplicate(i)">{{ 'cms.inspector.duplicate' | transloco }}</button>
                    <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.trash-2" [disabled]="!canRemove()" (click)="remove(i)">{{ 'common.delete' | transloco }}</button>
                  </div>
                }
              </header>
              @if (isOpen(i)) {
                <div class="item-body">
                  @for (f of itemFields(); track f.key) {
                    <ecms-inspector-field [field]="f" [value]="asRecord(item)[f.key]" [path]="childPath(i, f.key)" [ctx]="ctx()" (fieldChange)="fieldChange.emit($event)" />
                  }
                </div>
              }
            </section>
          }
        </div>
        @if (!ctx().readonly && canAdd()) {
          <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.plus" class="add" [attr.data-testid]="testId()" (click)="add()">
            {{ 'cms.inspector.addItem' | transloco: { list: label() } }}</button>
        }
        <ng-container [ngTemplateOutlet]="foot" />
      }
    }

    <ng-template #choice>
      <tui-textfield tuiChevron [stringify]="optionText" [invalid]="!!error()">
        <label tuiLabel>{{ label() }}</label>
        <input tuiSelect [disabled]="ctx().readonly" [attr.data-testid]="testId()" [ngModel]="optKey()" (ngModelChange)="onSelect($event)" />
        <tui-data-list *tuiDropdown>
          @if (control() === 'mock' && !field().required) { <button tuiOption type="button" [value]="''">{{ 'cms.inspector.none' | transloco }}</button> }
          @for (o of field().options ?? []; track o.value) { <button tuiOption type="button" [value]="o.value">{{ o.label[lang()] || o.label.ar }}</button> }
        </tui-data-list>
      </tui-textfield>
      <ng-container [ngTemplateOutlet]="foot" />
    </ng-template>

    <ng-template #foot>
      @if (localError() || error()) { <tui-error [error]="localError() || error()" /> }
      @if (hint()) { <small class="field-hint">{{ hint() }}</small> }
    </ng-template>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-1); min-inline-size: 0; }
    tui-textfield { inline-size: 100%; }
    .label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .field-hint { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .switch { display: flex; align-items: center; gap: var(--ecms-space-2); min-block-size: 32px; cursor: pointer; }
    .poster { display: flex; flex-wrap: wrap; align-items: center; gap: 4px var(--ecms-space-2); }
    .ok { display: inline-flex; align-items: center; gap: 4px; color: var(--ecms-ok); font: var(--ecms-font-caption); }
    .ok tui-icon { font-size: 14px; }
    .tags { display: flex; flex-wrap: wrap; gap: 4px; }
    .tag { gap: 2px; padding-inline-end: 2px; }
    .list-head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--ecms-space-2); }
    .count { font: var(--ecms-font-caption); color: var(--ecms-text-3); }
    .items, .lines { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .item { border-radius: var(--ecms-radius-m); background: var(--ecms-surface); box-shadow: inset 0 0 0 1px var(--ecms-border); }
    .item.open { box-shadow: inset 0 0 0 1px var(--ecms-border-strong); }
    .item[data-missing='true'] { box-shadow: inset calc(3px * var(--tui-inline, 1)) 0 0 var(--ecms-warn), inset 0 0 0 1px var(--ecms-border); }
    .item-head { display: flex; align-items: center; gap: 2px; padding: 2px; min-block-size: 40px; }
    .grip { display: grid; place-items: center; inline-size: 24px; block-size: 32px; border: 0; background: none; color: var(--ecms-text-3); cursor: grab; flex: none; }
    .toggle { flex: 1; min-inline-size: 0; display: flex; align-items: center; gap: 6px; border: 0; background: none; color: inherit; font: inherit; text-align: start;
      cursor: pointer; padding: 6px 4px; border-radius: var(--ecms-radius-s); }
    .toggle:hover { background: var(--ecms-surface-2); }
    .chev { font-size: 16px; color: var(--ecms-text-3); flex: none; }
    .caption { min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; font: var(--ecms-font-body); }
    .dot { inline-size: 8px; block-size: 8px; border-radius: 50%; box-shadow: inset 0 0 0 2px var(--ecms-warn); flex: none; }
    .row-btns { display: flex; gap: 0; flex: none; }
    .item-body { display: flex; flex-direction: column; gap: var(--ecms-space-3); padding: var(--ecms-space-2) var(--ecms-space-3) var(--ecms-space-3); border-block-start: 1px solid var(--ecms-border); }
    .line { display: flex; align-items: flex-start; gap: 4px; }
    .grow { flex: 1; min-inline-size: 0; }
    .add { align-self: flex-start; }
    .cdk-drag-preview { box-shadow: var(--ecms-elevation-3); border-radius: var(--ecms-radius-m); background: var(--ecms-surface); }
    .cdk-drag-placeholder { opacity: .35; }
    .cdk-drag-animating, .items.cdk-drop-list-dragging .item:not(.cdk-drag-placeholder) { transition: transform 200ms var(--ecms-ease); }
    @media (prefers-reduced-motion: reduce) { .cdk-drag-animating, .items.cdk-drop-list-dragging .item { transition: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InspectorField {
  protected readonly TID = TID;
  readonly field = input.required<BlockField>();
  readonly value = input<unknown>(null);
  /** the field's path inside the section data */
  readonly path = input.required<FieldPath>();
  readonly ctx = input.required<FieldContext>();
  /** not `change`: the native change events of the inputs inside bubble through this element too */
  readonly fieldChange = output<FieldChange>();

  private readonly i18n = inject(I18nService);
  private readonly injector = inject(Injector);
  private readonly media = inject(MediaStore);
  private readonly toast = inject(Toast);
  protected readonly lang = this.i18n.lang;
  protected readonly capturing = signal(false);
  protected readonly control = computed(() => controlOf(this.field()));
  protected readonly key = computed(() => pathKey(this.path()));
  protected readonly testId = computed(() => TID.cms.field(this.key()));
  protected readonly label = computed(() => this.i18n.l(this.field().label));
  protected readonly hint = computed(() => (this.field().hint ? this.i18n.l(this.field().hint) : null));
  protected readonly error = computed(() => {
    const c = this.control();
    // a list shows its items' problems inside them; this is the field's own
    const own = c === 'list' || c === 'lines' ? this.ctx().issues.get(this.key()) : issueUnder(this.ctx().issues, this.key());
    return own ? this.i18n.t('cms.inspector.invalid') : null;
  });
  protected readonly missingBoth = computed(() => ({
    ar: !!this.field().required && missingUnder(this.ctx().missing.ar, this.key()),
    en: !!this.field().required && missingUnder(this.ctx().missing.en, this.key()),
  }));

  /* ------------------------------------------------------------------ typed views of the value */

  protected readonly lValue = computed<L>(() => {
    const v = this.value() as Partial<L> | null;
    return { ar: typeof v?.ar === 'string' ? v.ar : '', en: typeof v?.en === 'string' ? v.en : '' };
  });
  protected readonly strValue = computed(() => (typeof this.value() === 'string' ? (this.value() as string) : ''));
  protected readonly linkValue = computed(() => (this.value() && typeof this.value() === 'object' ? (this.value() as SiteLink) : null));
  protected readonly mediaValue = computed(() => (this.value() && typeof this.value() === 'object' ? (this.value() as SiteMediaRef) : null));
  protected readonly listValue = computed(() => (Array.isArray(this.value()) ? (this.value() as unknown[]) : []));
  protected readonly tagValues = computed(() => this.listValue().filter((t): t is string => typeof t === 'string'));
  protected readonly optKey = computed(() => optionKey(this.value()));
  /** a product-tour tab's icon may be empty (its schema is nullable); item icons elsewhere may not */
  protected readonly allowNullIcon = computed(() => this.value() === null);
  /** the text of url / number / video / tag inputs, kept while it is not a valid value yet */
  protected readonly text = linkedSignal(() => (this.control() === 'tags' ? '' : this.strValue()));
  protected readonly localError = signal<string | null>(null);

  protected readonly optionText = (key: unknown): string => {
    if (key === '' || key === null || key === undefined) return this.i18n.t('cms.inspector.none');
    const o = this.field().options?.find((x) => x.value === String(key));
    return o ? this.i18n.l(o.label) : String(key);
  };

  /* ------------------------------------------------------------------ lists */

  protected readonly itemFields = computed(() => visibleFields(this.field().item ?? [], this.ctx().variant));
  protected readonly lineField = computed(() => this.field().item?.[0] ?? null);
  protected readonly canAdd = computed(() => canAddItem(this.field(), this.listValue().length));
  protected readonly canRemove = computed(() => canRemoveItem(this.field(), this.listValue().length));
  protected readonly canAddTag = computed(() => this.field().max === undefined || this.tagValues().length < this.field().max!);
  private readonly opened = signal<ReadonlySet<number>>(new Set());

  protected isOpen(i: number): boolean {
    return this.opened().has(i);
  }
  protected toggle(i: number): void {
    this.opened.update((s) => {
      const n = new Set(s);
      if (n.has(i)) n.delete(i);
      else n.add(i);
      return n;
    });
  }
  protected caption(item: unknown): string {
    return itemCaption(this.field(), item, this.lang());
  }
  protected itemLabel(i: number): string {
    return this.i18n.t('cms.inspector.itemN', { n: i + 1 });
  }
  protected itemMissing(i: number): boolean {
    const k = `${this.key()}.${i}`;
    return missingUnder(this.ctx().missing.ar, k) || missingUnder(this.ctx().missing.en, k);
  }
  protected missingAt(i: number): { ar: boolean; en: boolean } {
    const k = `${this.key()}.${i}`;
    return { ar: this.ctx().missing.ar.has(k), en: this.ctx().missing.en.has(k) };
  }
  protected childPath(i: number, key: string): FieldPath {
    return [...this.path(), i, key];
  }
  protected asRecord(v: unknown): Record<string, unknown> {
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  }
  protected asL(v: unknown): L {
    const o = v as Partial<L> | null;
    return { ar: typeof o?.ar === 'string' ? o.ar : '', en: typeof o?.en === 'string' ? o.en : '' };
  }

  protected async add(): Promise<void> {
    if (!this.canAdd()) return;
    let item = newListItem(this.field());
    const need = itemPrerequisite(this.field());
    if (need) {
      const pick = await openMediaPicker(this.injector);
      if (!pick) return;
      item = { ...(item as Record<string, unknown>), [need.key]: { mediaId: pick.media.id } };
    }
    const list = this.listValue();
    this.emit([...list, item]);
    this.opened.update((s) => new Set(s).add(list.length));
  }
  protected duplicate(i: number): void {
    const list = this.listValue();
    if (!this.canAdd()) return;
    this.emit(insertAt(list, i + 1, structuredClone(list[i])));
    this.opened.set(new Set([i + 1]));
  }
  protected remove(i: number): void {
    if (!this.canRemove()) return;
    this.emit(removeAt(this.listValue(), i));
    this.opened.set(new Set());
  }
  protected move(from: number, to: number): void {
    const list = this.listValue();
    if (to < 0 || to >= list.length) return;
    this.emit(moveItem(list, from, to));
    const open = this.opened();
    this.opened.set(new Set([...open].map((x) => (x === from ? to : x === to ? from : x))));
  }
  protected drop(e: CdkDragDrop<unknown>): void {
    if (e.previousIndex !== e.currentIndex) this.move(e.previousIndex, e.currentIndex);
  }
  protected setItem(i: number, v: unknown): void {
    const list = [...this.listValue()];
    list[i] = v;
    this.emit(list);
  }

  /* ------------------------------------------------------------------ value inputs */

  protected emit(value: unknown): void {
    if (!this.ctx().readonly) this.fieldChange.emit({ path: this.path(), value });
  }

  /** a plain text: an optional one is stored as null when empty (the blog block's tag) */
  protected emitText(v: string): void {
    this.emit(!v && !this.field().required ? null : v);
  }

  protected onSelect(key: string): void {
    if (key === '' && this.control() === 'mock') return this.emit(null);
    this.emit(selectValue(key, this.value()));
  }

  protected onUrl(v: string): void {
    this.text.set(v);
    const s = v.trim();
    if (!s) {
      this.localError.set(null);
      return this.emit(null);
    }
    if (isSafeHref(s)) {
      this.localError.set(null);
      this.emit(s);
    } else this.localError.set(this.i18n.t('cms.link.unsafe'));
  }

  protected onNumber(v: string): void {
    this.text.set(v);
    const s = toLatinDigits(v.trim());
    if (NUMBER_RE.test(s)) {
      this.localError.set(null);
      this.emit(s);
    } else this.localError.set(this.i18n.t('cms.inspector.numberInvalid'));
  }

  protected onVideo(v: string): void {
    this.text.set(v);
    if (!v.trim()) {
      this.localError.set(null);
      return this.emit(null);
    }
    const id = parseYoutubeId(v);
    if (id) {
      this.localError.set(null);
      this.emit(id);
    } else this.localError.set(this.i18n.t('cms.inspector.videoInvalid'));
  }

  /** «التقاط صورة الغلاف الآن»: the video's poster from YouTube into the library, set as the section's `poster`. */
  protected async capturePoster(): Promise<void> {
    const id = this.strValue();
    if (!id || this.capturing()) return;
    this.capturing.set(true);
    try {
      const row = await this.media.capturePoster(id);
      if (this.strValue() === id) this.fieldChange.emit({ path: [...this.path().slice(0, -1), 'poster'], value: { mediaId: row.id } });
    } catch (e) {
      this.toast.error(e, 'cms.inspector.posterFailed');
    } finally {
      this.capturing.set(false);
    }
  }

  protected addTag(): void {
    const t = this.text().trim().toLowerCase();
    if (!t) return this.localError.set(null);
    if (!TAG_RE.test(t)) return this.localError.set(this.i18n.t('cms.inspector.tagInvalid'));
    this.localError.set(null);
    this.text.set('');
    if (!this.tagValues().includes(t) && this.canAddTag()) this.emit([...this.tagValues(), t]);
  }

  protected removeTag(t: string): void {
    this.emit(this.tagValues().filter((x) => x !== t));
  }
}
