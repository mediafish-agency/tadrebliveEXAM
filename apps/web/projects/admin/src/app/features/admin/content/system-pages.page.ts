// Copied from ECMS Pro apps/web/src/app/features/admin/content/system-pages.page.ts (commit 22554e87), unchanged.
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { TID, type CmsPageKind, type CmsPageListItem, type L } from '@exam/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { AppDatePipe } from '../../../core/i18n/pipes';
import { PageHeader } from '../../../core/ui/page-header';
import { PublishChip } from '../../../shared/site-editor/editor-ui';
import { EmptyState } from '../../../shared/ui/empty-state';
import { CmsApi } from './cms-api';
import { injectCmsAccess } from './global-frame';

/** The editable error pages: ecms-site answers 404 / 500 with them (looked up by kind; they have no address). */
export const SYSTEM_PAGES: readonly { kind: CmsPageKind; slug: string; code: string; icon: string; title: L }[] = [
  { kind: 'system_404', slug: '404', code: '404', icon: 'file-question-mark', title: { ar: 'الصفحة غير موجودة', en: 'Page not found' } },
  { kind: 'system_500', slug: '500', code: '500', icon: 'server-crash', title: { ar: 'حدث خطأ في الموقع', en: 'Something went wrong' } },
];

/**
 * /admin/content/system-pages «صفحات الأخطاء»: the 404 page (an address that does not exist) and the 500 page (the
 * site could not show a page), edited like any page. A missing one can be created here.
 */
@Component({
  selector: 'ecms-cms-system-pages-page',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiLoader, AppDatePipe, EmptyState, PageHeader, PublishChip],
  providers: [provideTranslocoScope('cms')],
  template: `
    <section class="page narrow">
      <ecms-page-header [title]="'cms.system.title' | transloco" [subtitle]="'cms.system.subtitle' | transloco" />
      <tui-loader [loading]="loading()" [overlay]="true">
        @if (error()) {
          <div class="card"><ecms-empty-state icon="cloud-off" [title]="'cms.pages.loadError' | transloco" [message]="'errors.generic' | transloco">
            <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" (click)="load()">{{ 'common.retry' | transloco }}</button>
          </ecms-empty-state></div>
        } @else {
          <ul class="list" role="list">
            @for (s of rows(); track s.def.kind) {
              <li class="card item">
                <span class="code" aria-hidden="true"><bdi dir="ltr">{{ s.def.code }}</bdi></span>
                <div class="main">
                  <span class="name">{{ s.page ? (i18n.l(s.page.title) || s.def.code) : i18n.l(s.def.title) }}</span>
                  <span class="desc">{{ ('cms.system.when.' + s.def.code) | transloco }}</span>
                  @if (s.page) { <span class="desc">{{ 'cms.system.updated' | transloco: { at: (s.page.draftUpdatedAt | appDate: 'datetime') } }}</span> }
                </div>
                @if (s.page) {
                  <ecms-publish-chip [state]="s.page.publishState" />
                  <a tuiButton appearance="secondary" size="s" iconStart="@tui.pencil" [routerLink]="['/content/pages', s.page.id]" [attr.data-testid]="'cms-page-' + s.page.id">{{ 'common.edit' | transloco }}</a>
                } @else if (access.edit()) {
                  <span class="missing"><tui-icon icon="@tui.circle-alert" />{{ 'cms.system.missing' | transloco }}</span>
                  <button tuiButton type="button" appearance="accent" size="s" iconStart="@tui.plus" [loading]="creating() === s.def.kind"
                          [attr.data-testid]="CMS_TID.createSystemPage(s.def.kind)" (click)="create(s.def)">{{ 'cms.system.create' | transloco }}</button>
                }
              </li>
            }
          </ul>
        }
      </tui-loader>
    </section>
  `,
  styles: `
    .list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .item { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3) var(--ecms-space-4); }
    .code { display: grid; place-items: center; inline-size: 56px; block-size: 56px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2);
      font: var(--ecms-font-kpi); font-size: 20px; flex: none; }
    .main { flex: 1 1 220px; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .name { font: var(--ecms-font-subheading); }
    .desc { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .missing { display: inline-flex; align-items: center; gap: 4px; color: var(--ecms-warn); font: var(--ecms-font-caption); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CmsSystemPagesPage {
  protected readonly CMS_TID = TID.cms;
  private readonly api = inject(CmsApi);
  private readonly router = inject(Router);
  private readonly toast = inject(Toast);
  protected readonly i18n = inject(I18nService);
  protected readonly access = injectCmsAccess();
  private readonly pages = signal<CmsPageListItem[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal(false);
  protected readonly creating = signal<CmsPageKind | null>(null);
  protected readonly rows = computed(() => SYSTEM_PAGES.map((def) => ({ def, page: this.pages().find((p) => p.kind === def.kind) ?? null })));

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(false);
    try {
      this.pages.set(await firstValueFrom(this.api.pages()));
    } catch {
      this.error.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  protected async create(def: (typeof SYSTEM_PAGES)[number]): Promise<void> {
    this.creating.set(def.kind);
    try {
      const page = await firstValueFrom(this.api.createPage({ slug: def.slug, kind: def.kind, title: def.title }));
      this.toast.success(this.i18n.t('cms.pages.created'));
      void this.router.navigate(['/content/pages', page.id]);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.creating.set(null);
    }
  }
}
