// Copied from ECMS Pro apps/web/src/app/shared/site-editor/media-picker.dialog.ts (commit 22554e87), unchanged.
import { ChangeDetectionStrategy, Component, Injector, computed, inject, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import type { CmsMediaDto, L } from '@exam/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { EcmsDialogs, dialogContext } from '../../core/ui/dialogs';
import { BilingualText } from './bilingual-text';
import { SITE_EDITOR_ACCESS } from './editor-api';
import { ALT_MAX } from './media-edit.dialog';
import { MediaLibrary } from './media-library';
import { MediaStore, variantFor } from './media-store';

export interface MediaPick {
  media: CmsMediaDto;
  /** an alt text for this use only (empty = the library's) */
  alt?: L;
}

interface PickerData {
  selectedId: number | null;
}

/**
 * «اختيار صورة»: the library in pick mode (upload included). An image without an Arabic alt text cannot be chosen
 * until one is written here — it is saved to the library, so every later use has it too.
 */
@Component({
  selector: 'ecms-media-picker-dialog',
  imports: [TuiButtonLoading, TranslocoPipe, TuiButton, TuiIcon, BilingualText, MediaLibrary],
  template: `
    <div class="dialog-form">
      <ecms-media-library mode="pick" [selectedId]="chosen()?.id ?? null" [canUpload]="canUpload" (pick)="choose($event)" (uploaded)="choose($event)" />
      @if (chosen(); as m) {
        @if (!m.alt.ar.trim()) {
          <div class="notice warn" role="status"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'cms.media.altRequired' | transloco }}</span></div>
          <ecms-bilingual-text [label]="'cms.media.alt' | transloco" kind="textarea" [value]="alt()" [max]="ALT_MAX" [required]="true"
                               [missing]="{ ar: !alt().ar.trim(), en: !alt().en.trim() }" path="alt" (valueChange)="alt.set($event)" />
        }
      }
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" appearance="accent" [disabled]="!ready()" [loading]="busy()" (click)="confirm()">{{ 'cms.media.choose' | transloco }}</button>
      </div>
    </div>
  `,
  styles: `ecms-media-library { max-block-size: 60dvh; overflow: auto; padding: 2px; }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MediaPickerDialog {
  protected readonly ALT_MAX = ALT_MAX;
  protected readonly ctx = dialogContext<PickerData, MediaPick>();
  private readonly store = inject(MediaStore);
  private readonly toast = inject(Toast);
  protected readonly canUpload = inject(SITE_EDITOR_ACCESS, { optional: true })?.().media ?? false;
  protected readonly chosen = signal<CmsMediaDto | null>(this.store.byId().get(this.ctx.data.selectedId ?? -1) ?? null);
  protected readonly alt = signal<L>({ ar: '', en: '' });
  protected readonly busy = signal(false);
  protected readonly ready = computed(() => {
    const m = this.chosen();
    return !!m && (!!m.alt.ar.trim() || !!this.alt().ar.trim());
  });

  protected choose(m: CmsMediaDto): void {
    this.chosen.set(m);
    this.alt.set({ ...m.alt });
  }

  protected async confirm(): Promise<void> {
    const m = this.chosen();
    if (!m || !this.ready()) return;
    if (m.alt.ar.trim()) return this.ctx.close({ media: m });
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const alt = { ar: this.alt().ar.trim(), en: this.alt().en.trim() };
      const saved = await this.store.update(m.id, { alt });
      this.ctx.close({ media: saved });
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}

/** Open the picker (the caller's injector must provide MediaStore and SITE_EDITOR_API). */
export function openMediaPicker(injector: Injector, selectedId: number | null = null): Promise<MediaPick | null> {
  const dialogs = injector.get(EcmsDialogs);
  const i18n = injector.get(I18nService);
  return dialogs.open<MediaPick, PickerData>(MediaPickerDialog, { data: { selectedId }, label: i18n.t('cms.media.pickTitle'), size: 'l', injector });
}

/** The path a Markdown image uses: the 1280 variant (or the closest), always under /files/. */
export function mediaSrc(media: Pick<CmsMediaDto, 'variants'>): string {
  return variantFor(media, 1280)?.path ?? '';
}
