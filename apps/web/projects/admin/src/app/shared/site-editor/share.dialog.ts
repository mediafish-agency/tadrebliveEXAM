// Copied from ECMS Pro apps/web/src/app/shared/site-editor/share.dialog.ts (commit 22554e87), unchanged.
import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiSegmented } from '@taiga-ui/kit';
import { correction, generate } from 'lean-qr';
import { toSvgDataURL } from 'lean-qr/extras/svg';
import { TID, type CmsPreviewTokenResponse, type Lang } from '@exam/shared';
import { AppDatePipe } from '../../core/i18n/pipes';
import { CopyButton } from '../../core/ui/copy-button';
import { dialogContext } from '../../core/ui/dialogs';
import { shareUrl } from './preview';

export interface ShareDialogData {
  link: CmsPreviewTokenResponse;
  origin: string;
  englishOffered: boolean;
}

/**
 * «معاينة على الهاتف»: a 24-hour link to the draft (anyone who has it can see the draft until it expires) as text to
 * copy and as a QR code to scan with the phone. The page behind it is the same sandboxed, noindex preview.
 */
@Component({
  selector: 'ecms-share-dialog',
  imports: [TranslocoPipe, TuiButton, TuiIcon, TuiSegmented, AppDatePipe, CopyButton],
  template: `
    <div class="dialog-form">
      @if (ctx.data.englishOffered) {
        <tui-segmented size="s" class="lang" [activeItemIndex]="lang() === 'ar' ? 0 : 1" (activeItemIndexChange)="lang.set($event === 0 ? 'ar' : 'en')">
          <button type="button">العربية</button><button type="button">English</button>
        </tui-segmented>
      }
      <img class="qr" [src]="qr()" [alt]="'cms.share.qrAlt' | transloco" width="200" height="200" />
      <div class="url">
        <bdi dir="ltr" class="text" [attr.data-testid]="TID.cms.shareLink">{{ url() }}</bdi>
        <ecms-copy-button [value]="url()" />
      </div>
      <p class="note"><tui-icon icon="@tui.clock" />{{ 'cms.share.expires' | transloco: { at: (ctx.data.link.expiresAt | appDate: 'datetime') } }}</p>
      <p class="note warn"><tui-icon icon="@tui.triangle-alert" />{{ 'cms.share.warning' | transloco }}</p>
      <div class="dialog-actions">
        <a tuiButton appearance="secondary" iconStart="@tui.external-link" [href]="url()" target="_blank" rel="noopener noreferrer">{{ 'cms.share.open' | transloco }}</a>
        <button tuiButton type="button" appearance="accent" (click)="ctx.dismiss()">{{ 'common.close' | transloco }}</button>
      </div>
    </div>
  `,
  styles: `
    .lang { align-self: center; }
    .qr { align-self: center; inline-size: 200px; block-size: 200px; image-rendering: pixelated; border-radius: var(--ecms-radius-m); box-shadow: inset 0 0 0 1px var(--ecms-border); }
    .url { display: flex; align-items: center; gap: var(--ecms-space-2); padding: var(--ecms-space-2) var(--ecms-space-3); border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .text { flex: 1; min-inline-size: 0; overflow-wrap: anywhere; font: var(--ecms-font-caption); text-align: start; }
    .note { display: flex; align-items: flex-start; gap: 6px; margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .note tui-icon { font-size: 16px; flex: none; }
    .warn { color: var(--ecms-warn); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShareDialog {
  protected readonly TID = TID;
  protected readonly ctx = dialogContext<ShareDialogData, void>();
  protected readonly lang = signal<Lang>('ar');
  protected readonly url = computed(() => shareUrl(this.ctx.data.origin, this.ctx.data.link.url, this.lang()));
  protected readonly qr = computed(() => toSvgDataURL(generate(this.url(), { minCorrectionLevel: correction.M }), { on: 'black', off: 'white', pad: 4 }));
}
