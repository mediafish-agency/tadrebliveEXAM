// Copied from ECMS Pro apps/web/src/app/shared/site-editor/media-edit.dialog.ts (commit 22554e87), unchanged.
import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton } from '@taiga-ui/core';
import { TID, type L } from '@exam/shared';
import { dialogContext } from '../../core/ui/dialogs';
import { BilingualText } from './bilingual-text';

export interface MediaEditData {
  /** what to show: an object URL of the chosen file, or the library thumbnail */
  src: string;
  alt: L;
  focal: { x: number; y: number } | null;
  /** a new upload: the confirm button says «رفع» */
  upload?: boolean;
}

export interface MediaEditResult {
  alt: L;
  focal: { x: number; y: number } | null;
}

/** Max characters of an alt text (siteMediaRefSchema `alt` = lText(200)). */
export const ALT_MAX = 200;

/**
 * The alt text (required in Arabic; English for the English pages) and the focal point of an image: a click on the
 * picture (or the arrow keys) sets the point the crops keep in view — the 1200×630 share image is cut around it.
 */
@Component({
  selector: 'ecms-media-edit-dialog',
  imports: [TranslocoPipe, TuiButton, BilingualText],
  template: `
    <div class="dialog-form">
      <div class="stage">
        <button type="button" class="pic" [attr.aria-label]="'cms.media.focalHint' | transloco"
                (click)="setFocal($event)" (keydown)="nudge($event)">
          <span class="frame">
            <img [src]="ctx.data.src" alt="" draggable="false" />
            <span class="focal" [style.left.%]="focal().x * 100" [style.top.%]="focal().y * 100" aria-hidden="true"></span>
          </span>
        </button>
        <small class="field-hint">{{ (ctx.data.upload ? 'cms.media.focalHint' : 'cms.media.focalHintEdit') | transloco }}</small>
      </div>
      <ecms-bilingual-text [label]="'cms.media.alt' | transloco" [value]="alt()" [max]="ALT_MAX" [required]="true" kind="textarea"
                           [missing]="{ ar: !alt().ar.trim(), en: !alt().en.trim() }" [hint]="'cms.media.altHint' | transloco"
                           path="alt" [testId]="TID.cms.mediaAlt" (valueChange)="alt.set($event)" />
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" appearance="accent" [disabled]="!valid()" (click)="ctx.close({ alt: trimmed(), focal: focalSet() ? focal() : null })">
          {{ (ctx.data.upload ? 'cms.media.uploadConfirm' : 'common.save') | transloco }}
        </button>
      </div>
    </div>
  `,
  styles: `
    .stage { display: flex; flex-direction: column; gap: var(--ecms-space-1); }
    .pic {
      display: block; padding: 0; border: 0; border-radius: var(--ecms-radius-m); overflow: hidden; cursor: crosshair;
      background: var(--ecms-surface-2); text-align: center; direction: ltr;
    }
    .frame { position: relative; display: inline-block; vertical-align: top; }
    .pic:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    img { display: block; max-inline-size: 100%; max-block-size: 320px; user-select: none; }
    .focal {
      position: absolute; inline-size: 22px; block-size: 22px; margin: -11px 0 0 -11px; border-radius: 50%;
      box-shadow: 0 0 0 2px #fff, 0 0 0 4px rgb(0 0 0 / 55%); background: rgb(255 255 255 / 20%); pointer-events: none;
    }
    .field-hint { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MediaEditDialog {
  protected readonly TID = TID;
  protected readonly ALT_MAX = ALT_MAX;
  protected readonly ctx = dialogContext<MediaEditData, MediaEditResult>();
  protected readonly alt = signal<L>({ ...this.ctx.data.alt });
  protected readonly focal = signal(this.ctx.data.focal ?? { x: 0.5, y: 0.5 });
  protected readonly focalSet = signal(!!this.ctx.data.focal);
  protected readonly trimmed = computed<L>(() => ({ ar: this.alt().ar.trim(), en: this.alt().en.trim() }));
  /** the Arabic alt text is required (the English one is checked on publish of an English page) */
  protected readonly valid = computed(() => !!this.trimmed().ar);

  /** x / y from the image's left / top (images are never mirrored), rounded to 1%. */
  protected setFocal(e: MouseEvent): void {
    const img = (e.currentTarget as HTMLElement).querySelector('img');
    // positions are measured on the picture itself (the frame shrinks to it)
    if (!img || e.detail === 0) return; // a keyboard "click" (Enter / Space) keeps the point
    const r = img.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const round = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;
    this.focal.set({ x: round((e.clientX - r.left) / r.width), y: round((e.clientY - r.top) / r.height) });
    this.focalSet.set(true);
  }

  protected nudge(e: KeyboardEvent): void {
    const step = 0.05;
    const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const m = d[e.key];
    if (!m) return;
    e.preventDefault();
    const f = this.focal();
    const clamp = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;
    this.focal.set({ x: clamp(f.x + m[0]), y: clamp(f.y + m[1]) });
    this.focalSet.set(true);
  }
}
