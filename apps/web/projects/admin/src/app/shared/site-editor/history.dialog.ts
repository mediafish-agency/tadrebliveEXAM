// Copied from ECMS Pro apps/web/src/app/shared/site-editor/history.dialog.ts (commit 22554e87), unchanged.
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading } from '@taiga-ui/kit';
import { firstValueFrom, type Observable } from 'rxjs';
import { TID, type CmsVersionDto } from '@exam/shared';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { AppDatePipe, NumPipe } from '../../core/i18n/pipes';
import { dialogContext } from '../../core/ui/dialogs';
import { EmptyState } from '../ui/empty-state';

export interface HistoryDialogData {
  versions: () => Observable<CmsVersionDto[]>;
  /** the version that is live now */
  currentNo: number | null;
  /** copies a version into the draft (cms:edit) */
  restore: ((versionNo: number) => Promise<void>) | null;
}

/**
 * «سجل النشر»: the published versions (the last 30 are kept), newest first, with who published them and their note;
 * «استعادة» copies one into the draft — it goes live only after «نشر».
 */
@Component({
  selector: 'ecms-history-dialog',
  imports: [TuiButtonLoading, TranslocoPipe, TuiBadge, TuiButton, TuiIcon, TuiLoader, EmptyState, AppDatePipe, NumPipe],
  template: `
    <div class="dialog-form">
      <tui-loader [loading]="loading()" [overlay]="true">
        @if (failed()) {
          <ecms-empty-state icon="cloud-off" [title]="'cms.history.loadError' | transloco" [message]="'errors.generic' | transloco" />
        } @else if (!loading() && !versions().length) {
          <ecms-empty-state icon="history" [title]="'cms.history.empty' | transloco" [message]="'cms.history.emptyHint' | transloco" />
        } @else {
          <ol class="list">
            @for (v of versions(); track v.id) {
              <li class="row">
                <span class="no"><bdi dir="ltr">v{{ v.versionNo | num }}</bdi></span>
                <span class="info">
                  <span class="when">{{ v.publishedAt | appDate: 'datetime' }}@if (v.versionNo === d.currentNo) { <span tuiBadge size="s" appearance="positive">{{ 'cms.history.live' | transloco }}</span> }</span>
                  <span class="who">{{ v.publishedByName || ('cms.history.unknown' | transloco) }}</span>
                  @if (v.note) { <bdi class="note">{{ v.note }}</bdi> }
                </span>
                @if (d.restore) {
                  <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.history" [loading]="busy() === v.versionNo"
                          [disabled]="busy() !== null" [attr.data-testid]="TID.cms.restore(v.versionNo)" (click)="restore(v)">{{ 'cms.history.restore' | transloco }}</button>
                }
              </li>
            }
          </ol>
        }
      </tui-loader>
      <p class="hint"><tui-icon icon="@tui.info" />{{ 'cms.history.hint' | transloco }}</p>
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.close' | transloco }}</button>
      </div>
    </div>
  `,
  styles: `
    .list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; max-block-size: 56dvh; overflow: auto; min-block-size: 80px; }
    .row { display: flex; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-2) 0; border-block-end: 1px solid var(--ecms-border); }
    .row:last-child { border-block-end: 0; }
    .no { flex: none; inline-size: 48px; font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .info { flex: 1; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .when { display: flex; align-items: center; gap: 6px; font: var(--ecms-font-body); }
    .who, .note { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .hint { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HistoryDialog {
  protected readonly TID = TID;
  protected readonly ctx = dialogContext<HistoryDialogData, number>();
  protected readonly d = this.ctx.data;
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  protected readonly versions = signal<CmsVersionDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly failed = signal(false);
  protected readonly busy = signal<number | null>(null);

  constructor() {
    firstValueFrom(this.d.versions())
      .then((v) => this.versions.set([...v].sort((a, b) => b.versionNo - a.versionNo)))
      .catch(() => this.failed.set(true))
      .finally(() => this.loading.set(false));
  }

  protected async restore(v: CmsVersionDto): Promise<void> {
    if (!this.d.restore) return;
    const ok = await this.confirm.ask({
      title: this.i18n.t('cms.history.restoreTitle', { n: v.versionNo }), message: this.i18n.t('cms.history.restoreMessage'),
      confirmText: this.i18n.t('cms.history.restore'), icon: 'history',
    });
    if (!ok) return;
    this.busy.set(v.versionNo);
    this.ctx.busy(true);
    try {
      await this.d.restore(v.versionNo);
      this.toast.success(this.i18n.t('cms.history.restored'));
      this.ctx.close(v.versionNo);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(null);
      this.ctx.busy(false);
    }
  }
}
