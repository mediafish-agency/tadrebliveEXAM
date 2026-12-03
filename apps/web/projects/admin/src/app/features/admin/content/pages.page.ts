// Copied from ECMS Pro apps/web/src/app/features/admin/content/pages.page.ts (commit 22554e87), changed: every admin may edit (no permissions).
import { ChangeDetectionStrategy, Component, Injector, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiSwitch } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { TID, type CmsPageListItem } from '@exam/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { AppDatePipe } from '../../../core/i18n/pipes';
import { PageHeader } from '../../../core/ui/page-header';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { PublishChip } from '../../../shared/site-editor/editor-ui';
import { pagePublicPath } from '../../../shared/site-editor/links';
import { EmptyState } from '../../../shared/ui/empty-state';
import { CmsApi } from './cms-api';
import { NewPageDialog } from './new-page.dialog';
import { LabelFor } from '../../../shared/site-editor/label-for';

/**
 * /content/pages «صفحات الموقع»: every CMS page (home first), its public address, kind, publish state, last
 * edit, languages and menus; «صفحة جديدة»; a row opens the page editor. Archived pages behind a switch.
 */
@Component({
  selector: 'ecms-cms-pages-page',
  imports: [FormsModule, TranslocoPipe, TuiBadge, TuiButton, TuiInput, TuiLabel, LabelFor, TuiLoader, TuiSwitch, TuiTextfield, AppDatePipe, EmptyState, PageHeader, PublishChip],
  providers: [provideTranslocoScope('cms')],
  template: `
    <section class="page">
      <ecms-page-header [title]="'cms.pages.title' | transloco" [subtitle]="'cms.pages.subtitle' | transloco">
        <button tuiButton type="button" appearance="accent" iconStart="@tui.plus" [attr.data-testid]="TID.cms.newPage" (click)="create()">{{ 'cms.pages.new' | transloco }}</button>
      </ecms-page-header>
      <div class="tools">
        <tui-textfield iconStart="@tui.search" class="search">
          <label tuiLabel>{{ 'cms.pages.search' | transloco }}</label>
          <input tuiInput autocomplete="off" [ngModel]="q()" (ngModelChange)="q.set($event)" />
        </tui-textfield>
        <label class="switch"><input tuiSwitch type="checkbox" [ngModel]="archived()" (ngModelChange)="toggleArchived($event)" />{{ 'cms.pages.archived' | transloco }}</label>
      </div>
      <div class="card flush">
        <tui-loader [loading]="loading()" [overlay]="true">
          @if (error()) {
            <ecms-empty-state icon="cloud-off" [title]="'cms.pages.loadError' | transloco" [message]="'errors.generic' | transloco">
              <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" (click)="load()">{{ 'common.retry' | transloco }}</button>
            </ecms-empty-state>
          } @else if (!rows().length && !loading()) {
            <ecms-empty-state icon="file-text" [title]="(q() ? 'cms.pages.noMatch' : 'cms.pages.empty') | transloco" [message]="'cms.pages.emptyHint' | transloco" />
          } @else {
            <div class="table-wrap">
              <table class="simple rows">
                <thead>
                  <tr>
                    <th>{{ 'cms.pages.col.title' | transloco }}</th><th>{{ 'cms.pages.col.kind' | transloco }}</th><th>{{ 'cms.pages.col.status' | transloco }}</th>
                    <th>{{ 'cms.pages.col.updated' | transloco }}</th><th>{{ 'cms.pages.col.langs' | transloco }}</th>
                  </tr>
                </thead>
                <tbody>
                  @for (p of rows(); track p.id) {
                    <tr tabindex="0" [attr.data-testid]="TID.cms.pageRow(p.id)" (click)="open(p)" (keydown.enter)="open(p)">
                      <td><div class="t">
                        <span class="name">{{ i18n.l(p.title) || p.slug }}</span>
                        <bdi dir="ltr" class="path">{{ pathOf(p) ?? ('cms.kinds.' + p.kind | transloco) }}</bdi>
                      </div></td>
                      <td>{{ ('cms.kinds.' + p.kind) | transloco }}
                        @if (p.nav.header || p.nav.footer) {
                          <small class="when">{{ ('cms.pages.inMenus.' + (p.nav.header && p.nav.footer ? 'both' : p.nav.header ? 'header' : 'footer')) | transloco }}</small>
                        }
                      </td>
                      <td><ecms-publish-chip [state]="p.publishState" />
                        @if (p.publishAt && p.publishState === 'scheduled') { <small class="when">{{ p.publishAt | appDate: 'datetime' }}</small> }
                      </td>
                      <td class="date">{{ p.draftUpdatedAt | appDate: 'datetime' }}</td>
                      <td><span class="langs">@for (l of p.langs; track l) { <span tuiBadge size="s" appearance="neutral">{{ l === 'ar' ? 'ع' : 'EN' }}</span> }</span></td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </tui-loader>
      </div>
    </section>
  `,
  styles: `
    .tools { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); }
    .search { flex: 1 1 260px; max-inline-size: 420px; }
    .switch { display: inline-flex; align-items: center; gap: var(--ecms-space-2); cursor: pointer; }
    .rows tbody tr { cursor: pointer; }
    .rows tbody tr:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: -2px; }
    .t { display: flex; flex-direction: column; gap: 2px; }
    .name { font-weight: 500; }
    .path { align-self: flex-start; font: var(--ecms-font-caption); color: var(--ecms-text-3); }
    .mini { font-size: 14px; color: var(--ecms-text-3); margin-inline-start: 4px; vertical-align: middle; }
    .when { display: block; font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .date { white-space: nowrap; color: var(--ecms-text-2); }
    .langs { display: inline-flex; gap: 4px; }
    @media (max-width: 719.98px) {
      .rows thead { display: none; }
      .rows tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px var(--ecms-space-3); padding: var(--ecms-space-3); border-block-end: 1px solid var(--ecms-border); }
      .rows td { border: 0; padding: 0; }
      .rows td:first-child { grid-column: 1 / -1; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CmsPagesPage {
  protected readonly TID = TID;
  private readonly api = inject(CmsApi);
  private readonly router = inject(Router);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly toast = inject(Toast);
  private readonly injector = inject(Injector);
  protected readonly i18n = inject(I18nService);
  protected readonly pages = signal<CmsPageListItem[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal(false);
  protected readonly q = signal('');
  protected readonly archived = signal(false);
  protected readonly pathOf = pagePublicPath;

  protected readonly rows = computed(() => {
    const q = this.q().trim().toLowerCase();
    return this.pages().filter((p) => !q || p.slug.includes(q) || p.title.ar.includes(q) || p.title.en.toLowerCase().includes(q));
  });

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(false);
    try {
      this.pages.set(await firstValueFrom(this.api.pages(this.archived())));
    } catch {
      this.error.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  protected toggleArchived(on: boolean): void {
    this.archived.set(on);
    void this.load();
  }

  protected open(p: CmsPageListItem): void {
    void this.router.navigate(['/content/pages', p.id]);
  }

  protected async create(): Promise<void> {
    const created = await this.dialogs.open<{ id: number }>(NewPageDialog, { label: this.i18n.t('cms.pages.newTitle'), size: 'm', injector: this.injector });
    if (!created) return;
    this.toast.success(this.i18n.t('cms.pages.created'));
    void this.router.navigate(['/content/pages', created.id]);
  }
}
