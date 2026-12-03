// Copied from ECMS Pro apps/web/src/app/shared/site-editor/media-field.ts (commit 22554e87), unchanged.
import { ChangeDetectionStrategy, Component, Injector, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import type { L, SiteMediaRef } from '@exam/shared';
import { I18nService } from '../../core/i18n/i18n.service';
import { BilingualText } from './bilingual-text';
import { ALT_MAX } from './media-edit.dialog';
import { openMediaPicker } from './media-picker.dialog';
import { MediaStore, thumbSrc } from './media-store';

/**
 * An image field of the inspector (`{mediaId, alt?}`): the thumbnail and its alt text, «اختيار صورة» / «تغيير» (the
 * media picker), «إزالة» when the field is optional, and an alt text for this place only («نص بديل خاص بهذا
 * الموضع»; empty = the library's).
 */
@Component({
  selector: 'ecms-media-field',
  imports: [TranslocoPipe, TuiButton, TuiIcon, BilingualText],
  template: `
    <div class="head">
      <span class="label">{{ label() }}@if (required()) {<span class="req" aria-hidden="true">*</span>}</span>
    </div>
    @if (value(); as v) {
      <div class="box">
        @if (media(); as m) {
          <img class="thumb" [src]="thumb()" [alt]="i18n.l(v.alt?.ar ? v.alt : m.alt)" />
        } @else {
          <span class="thumb unknown" aria-hidden="true"><tui-icon icon="@tui.image" /></span>
        }
        <div class="info">
          <bdi class="alt" [class.missing]="altMissing()">{{ altText() || ('cms.media.noAlt' | transloco) }}</bdi>
          @if (!readonly()) {
            <div class="btns">
              <button tuiButton type="button" size="xs" appearance="secondary" [attr.data-testid]="testId()" (click)="pick(v.mediaId)">{{ 'cms.media.change' | transloco }}</button>
              @if (!required()) {
                <button tuiButton type="button" size="xs" appearance="flat" (click)="valueChange.emit(null)">{{ 'common.remove' | transloco }}</button>
              }
              <button tuiButton type="button" size="xs" appearance="flat" [iconEnd]="ownAlt() ? '@tui.chevron-up' : '@tui.chevron-down'"
                      (click)="ownAlt.set(!ownAlt())">{{ 'cms.media.ownAlt' | transloco }}</button>
            </div>
          }
        </div>
      </div>
      @if (ownAlt()) {
        <ecms-bilingual-text [label]="'cms.media.ownAlt' | transloco" kind="text" [value]="v.alt ?? empty" [max]="ALT_MAX" [readonly]="readonly()"
                             [path]="path() + '.alt'" [hint]="'cms.media.ownAltHint' | transloco" (valueChange)="setAlt(v, $event)" />
      }
    } @else {
      <div class="none">
        <span class="thumb unknown" aria-hidden="true"><tui-icon icon="@tui.image-plus" /></span>
        @if (!readonly()) {
          <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.image" [attr.data-testid]="testId()" (click)="pick(null)">{{ 'cms.media.pick' | transloco }}</button>
        } @else { <span class="muted">—</span> }
      </div>
    }
    @if (hint()) { <small class="field-hint">{{ hint() }}</small> }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .head { min-block-size: 20px; }
    .label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .req { color: var(--ecms-text-3); margin-inline-start: 2px; }
    .box, .none { display: flex; gap: var(--ecms-space-3); align-items: center; padding: var(--ecms-space-2); border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .thumb { inline-size: 72px; block-size: 54px; flex: none; border-radius: var(--ecms-radius-s); object-fit: cover; background: var(--ecms-surface-3); }
    .unknown { display: grid; place-items: center; color: var(--ecms-text-3); }
    .unknown tui-icon { font-size: 22px; }
    .info { display: flex; flex-direction: column; gap: 4px; min-inline-size: 0; flex: 1; }
    .alt { font: var(--ecms-font-caption); overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .alt.missing { color: var(--ecms-warn); }
    .btns { display: flex; flex-wrap: wrap; gap: 4px; }
    .muted { color: var(--ecms-text-3); }
    .field-hint { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MediaField {
  protected readonly ALT_MAX = ALT_MAX;
  protected readonly empty: L = { ar: '', en: '' };
  readonly label = input('');
  readonly value = input<SiteMediaRef | null>(null);
  readonly required = input(false);
  readonly readonly = input(false);
  readonly hint = input<string | null>(null);
  readonly path = input('');
  readonly testId = input<string | null>(null);
  readonly valueChange = output<SiteMediaRef | null>();

  protected readonly i18n = inject(I18nService);
  private readonly store = inject(MediaStore);
  private readonly injector = inject(Injector);
  protected readonly ownAlt = signal(false);
  protected readonly media = computed(() => {
    const v = this.value();
    return v ? (this.store.byId().get(v.mediaId) ?? null) : null;
  });
  protected readonly thumb = computed(() => {
    const m = this.media();
    return m ? (thumbSrc(m) ?? '') : '';
  });
  protected readonly altText = computed(() => {
    const own = this.value()?.alt;
    if (own && (own.ar.trim() || own.en.trim())) return this.i18n.l(own);
    const m = this.media();
    return m ? this.i18n.l(m.alt) : this.value() ? `#${this.value()!.mediaId}` : '';
  });
  protected readonly altMissing = computed(() => {
    const own = this.value()?.alt;
    const m = this.media();
    return !!m && !own?.ar.trim() && !m.alt.ar.trim();
  });

  constructor() {
    void this.store.load();
    // an image the first page of the library does not hold (older, or a poster captured on save): fetch that one row
    effect(() => {
      const id = this.value()?.mediaId;
      if (id && !this.store.loading() && !this.store.byId().has(id)) untracked(() => void this.store.ensure(id));
    });
  }

  protected async pick(current: number | null): Promise<void> {
    const res = await openMediaPicker(this.injector, current);
    if (!res) return;
    this.store.remember(res.media);
    const keep = this.value()?.alt;
    this.valueChange.emit(keep && (keep.ar || keep.en) ? { mediaId: res.media.id, alt: keep } : { mediaId: res.media.id });
  }

  protected setAlt(v: SiteMediaRef, alt: L): void {
    const next: SiteMediaRef = { mediaId: v.mediaId };
    if (alt.ar.trim() || alt.en.trim()) next.alt = alt;
    this.valueChange.emit(next);
  }
}
