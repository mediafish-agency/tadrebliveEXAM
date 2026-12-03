// Copied from ECMS Pro apps/web/src/app/shared/site-editor/outline.ts (commit 22554e87), unchanged.
import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, input, output } from '@angular/core';
import { CdkDrag, CdkDragHandle, CdkDragPlaceholder, CdkDropList, type CdkDragDrop } from '@angular/cdk/drag-drop';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiHint, TuiIcon } from '@taiga-ui/core';
import { TID, type SiteSection } from '@exam/shared';
import { I18nService } from '../../core/i18n/i18n.service';
import { NumPipe } from '../../core/i18n/pipes';
import { sectionCaption } from './doc-ops';
import { LangDots } from './editor-ui';
import { blockOf, completeness, variantOf } from './inspector-model';
import type { PageEditorState } from './page-editor.state';

/**
 * The outline (start side of the editor): the page's sections in order — drag to reorder (Alt+↑ / Alt+↓ with the
 * keyboard), the eye hides a section, duplicate, delete; each row shows the block, its caption, its anchor, the
 * completeness dots and a warning when its data is invalid. «إضافة قسم» opens the catalog; the first row selects
 * the page itself (its settings and SEO).
 */
@Component({
  selector: 'ecms-outline',
  imports: [CdkDrag, CdkDragHandle, CdkDragPlaceholder, CdkDropList, TranslocoPipe, TuiButton, TuiHint, TuiIcon, LangDots, NumPipe],
  template: `
    <nav class="outline" [attr.aria-label]="'cms.outline.title' | transloco" [attr.data-testid]="TID.cms.outline">
      <button type="button" class="page-row" [class.on]="!state().selectedId()" (click)="state().select(null)">
        <tui-icon icon="@tui.file-cog" /><span>{{ 'cms.outline.pageSettings' | transloco }}</span>
      </button>
      <div class="head">
        <h2>{{ 'cms.outline.title' | transloco }}</h2>
        <bdi dir="ltr" class="count">{{ rows().length | num }} / 40</bdi>
      </div>
      <ol class="rows" cdkDropList [cdkDropListDisabled]="readonly()" (cdkDropListDropped)="drop($event)">
        @for (r of rows(); track r.s.id; let i = $index) {
          <li class="row" cdkDrag cdkDragLockAxis="y" [class.on]="r.s.id === state().selectedId()" [class.hidden]="r.hiddenAll" [class.bad]="r.invalid">
            <div class="ph" *cdkDragPlaceholder></div>
            @if (!readonly()) {
              <button type="button" class="grip" cdkDragHandle tabindex="-1" [attr.aria-label]="'cms.inspector.drag' | transloco"><tui-icon icon="@tui.grip-vertical" /></button>
            }
            <button type="button" class="pick" [attr.aria-current]="r.s.id === state().selectedId() ? 'true' : null" [attr.data-testid]="TID.cms.section(r.s.id)"
                    (click)="state().select(r.s.id); selected.emit(r.s.id)" (keydown)="key($event, i)">
              <tui-icon [icon]="'@tui.' + r.icon" class="b-ico" />
              <span class="txt">
                <span class="name">{{ r.name }}</span>
                @if (r.variant || r.caption) {
                  <span class="sub">@if (r.variant) {<span class="variant">{{ r.variant }}</span>}@if (r.variant && r.caption) {<span aria-hidden="true">·</span>}@if (r.caption) {<bdi class="caption">{{ r.caption }}</bdi>}</span>
                }
                <span class="meta">
                  <ecms-lang-dots [ar]="r.ar" [en]="r.en" />
                  @if (r.s.anchor) { <bdi dir="ltr" class="anchor">#{{ r.s.anchor }}</bdi> }
                  @if (r.hiddenAll) { <span class="hid"><tui-icon icon="@tui.eye-off" />{{ 'cms.outline.hidden' | transloco }}</span> }
                  @else if (r.hiddenIn) { <span class="hid"><tui-icon icon="@tui.eye-off" />{{ ('cms.outline.hiddenIn.' + r.hiddenIn) | transloco }}</span> }
                  @if (r.invalid) { <span class="err"><tui-icon icon="@tui.circle-alert" />{{ 'cms.outline.invalid' | transloco }}</span> }
                </span>
              </span>
            </button>
            @if (!readonly()) {
              <div class="acts">
                <button tuiIconButton type="button" size="xs" appearance="flat" [iconStart]="r.hiddenAll ? '@tui.eye-off' : '@tui.eye'"
                        [tuiHint]="(r.hiddenAll ? 'cms.outline.show' : 'cms.outline.hide') | transloco" [attr.aria-pressed]="r.hiddenAll"
                        [attr.data-testid]="TID.cms.sectionHide(r.s.id)" (click)="state().toggleHidden(r.s.id)">{{ (r.hiddenAll ? 'cms.outline.show' : 'cms.outline.hide') | transloco }}</button>
                <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.copy-plus" [disabled]="state().sectionsFull()"
                        [tuiHint]="'cms.outline.duplicate' | transloco" [attr.data-testid]="TID.cms.sectionDuplicate(r.s.id)"
                        (click)="state().duplicate(r.s.id)">{{ 'cms.outline.duplicate' | transloco }}</button>
                <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.trash-2" [tuiHint]="'common.delete' | transloco"
                        [attr.data-testid]="TID.cms.sectionDelete(r.s.id)" (click)="remove.emit(r.s.id)">{{ 'common.delete' | transloco }}</button>
              </div>
            }
          </li>
        } @empty {
          <li class="empty">{{ 'cms.outline.empty' | transloco }}</li>
        }
      </ol>
      @if (!readonly()) {
        <button tuiButton type="button" appearance="secondary" size="m" iconStart="@tui.plus" class="add" [disabled]="state().sectionsFull()"
                [attr.data-testid]="TID.cms.addSection" (click)="add.emit()">{{ 'cms.outline.add' | transloco }}</button>
        <small class="hint">{{ 'cms.outline.keyboardHint' | transloco }}</small>
      }
    </nav>
  `,
  styles: `
    .outline { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .page-row { display: flex; align-items: center; gap: var(--ecms-space-2); padding: 10px var(--ecms-space-3); border: 0; border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); color: inherit; font: var(--ecms-font-label); cursor: pointer; text-align: start; min-block-size: 44px; }
    .page-row.on { background: var(--ecms-ink-soft); box-shadow: inset calc(3px * var(--tui-inline, 1)) 0 0 var(--ecms-signal); }
    .page-row tui-icon { font-size: 18px; color: var(--ecms-text-2); }
    .head { display: flex; align-items: baseline; justify-content: space-between; margin-block-start: var(--ecms-space-2); }
    h2 { margin: 0; font: var(--ecms-font-overline); color: var(--ecms-text-2); }
    .count { font: var(--ecms-font-caption); color: var(--ecms-text-3); }
    .rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
    .row { position: relative; display: flex; align-items: stretch; gap: 0; border-radius: var(--ecms-radius-m); background: var(--ecms-surface);
      box-shadow: inset 0 0 0 1px var(--ecms-border); }
    .row.on { box-shadow: inset 0 0 0 2px var(--ecms-ink); }
    .row.on::before { content: ''; position: absolute; inset-block: 6px; inset-inline-start: -1px; inline-size: 3px; border-radius: 2px; background: var(--ecms-signal); }
    .row.hidden .txt { opacity: .6; }
    .row.bad { box-shadow: inset 0 0 0 1px var(--ecms-bad); }
    .grip { display: grid; place-items: center; inline-size: 22px; border: 0; background: none; color: var(--ecms-text-3); cursor: grab; flex: none; }
    .pick { flex: 1; min-inline-size: 0; display: flex; align-items: flex-start; gap: var(--ecms-space-2); padding: 8px 6px; border: 0; background: none;
      color: inherit; font: inherit; text-align: start; cursor: pointer; border-radius: var(--ecms-radius-m); }
    .pick:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: -2px; }
    .b-ico { font-size: 18px; color: var(--ecms-text-2); flex: none; margin-block-start: 1px; }
    .txt { flex: 1; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .name { font: var(--ecms-font-label); color: var(--ecms-text); overflow-wrap: anywhere; }
    .sub { display: flex; align-items: baseline; gap: 4px; min-inline-size: 0; font: var(--ecms-font-caption); color: var(--ecms-text-3); white-space: nowrap; }
    .variant { flex: none; }
    .caption { min-inline-size: 0; color: var(--ecms-text-2); overflow: clip visible; text-overflow: ellipsis; }
    .meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; font: var(--ecms-font-caption); min-block-size: 18px; }
    .anchor { color: var(--ecms-info); }
    .hid, .err { display: inline-flex; align-items: center; gap: 2px; color: var(--ecms-text-3); }
    .err { color: var(--ecms-bad); }
    .hid tui-icon, .err tui-icon { font-size: 12px; }
    /* the row's actions sit over its bottom end corner (the meta line leaves room), shown on hover, focus and selection:
       the block's name keeps the whole width */
    .acts { position: absolute; inset-block-end: 3px; inset-inline-end: 3px; display: flex; gap: 0; border-radius: var(--ecms-radius-s);
      background: var(--ecms-surface); box-shadow: 0 0 0 1px var(--ecms-border); opacity: 0; pointer-events: none; transition: opacity var(--ecms-dur) var(--ecms-ease); }
    .row:hover .acts, .row:focus-within .acts, .row.on .acts { opacity: 1; pointer-events: auto; }
    .row:hover .meta, .row:focus-within .meta, .row.on .meta { padding-inline-end: 84px; }
    @media (hover: none) { .acts { opacity: 1; pointer-events: auto; } .meta { padding-inline-end: 84px; } }
    .ph { block-size: 52px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); box-shadow: inset 0 0 0 1px dashed var(--ecms-border-strong); }
    .cdk-drag-preview { box-shadow: var(--ecms-elevation-3); }
    .cdk-drag-animating, .rows.cdk-drop-list-dragging .row:not(.cdk-drag-placeholder) { transition: transform 200ms var(--ecms-ease); }
    @media (prefers-reduced-motion: reduce) { .cdk-drag-animating, .rows.cdk-drop-list-dragging .row { transition: none; } .acts { transition: none; } }
    .empty { padding: var(--ecms-space-4); color: var(--ecms-text-2); text-align: center; font: var(--ecms-font-caption); }
    .add { align-self: stretch; }
    .hint { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Outline {
  protected readonly TID = TID;
  readonly state = input.required<PageEditorState>();
  readonly readonly = input(false);
  /** «إضافة قسم» */
  readonly add = output<void>();
  /** «حذف» (the page confirms first) */
  readonly remove = output<string>();
  /** a section was picked in the outline (the preview scrolls to it) */
  readonly selected = output<string>();

  private readonly i18n = inject(I18nService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly rows = computed(() => {
    const lang = this.i18n.lang();
    const st = this.state();
    const langs = st.langs();
    return st.doc().sections.map((s: SiteSection) => {
      const b = blockOf(s.type);
      const v = b?.variants.find((x) => x.value === variantOf(s));
      const missing = st.missing().get(s.id);
      const hiddenAll = st.isHiddenEverywhere(s);
      const hiddenIn = !hiddenAll ? langs.find((l) => s.hidden?.[l]) ?? null : null;
      return {
        s,
        icon: b?.icon ?? 'square-dashed',
        name: b ? b.label[lang] || b.label.ar : s.type,
        variant: b && b.variants.length > 1 && v ? v.label[lang] || v.label.ar : '',
        caption: sectionCaption(s, lang),
        hiddenAll,
        hiddenIn,
        invalid: (st.issues().get(s.id)?.size ?? 0) > 0,
        ar: completeness(s, langs, 'ar', missing?.ar ?? new Set()),
        en: completeness(s, langs, 'en', missing?.en ?? new Set()),
      };
    });
  });

  protected drop(e: CdkDragDrop<unknown>): void {
    if (e.previousIndex !== e.currentIndex) this.state().moveSection(e.previousIndex, e.currentIndex);
  }

  /** Alt+↑ / Alt+↓ move the focused section (the drag handle's keyboard equivalent). */
  protected key(e: KeyboardEvent, i: number): void {
    if (!e.altKey || this.readonly() || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const to = e.key === 'ArrowUp' ? i - 1 : i + 1;
    if (to < 0 || to >= this.rows().length) return;
    const id = this.rows()[i]!.s.id;
    this.state().moveSection(i, to);
    // keep the focus on the moved row
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(`[data-testid="${TID.cms.section(id)}"]`)?.focus(), { injector: this.injector });
  }
}
