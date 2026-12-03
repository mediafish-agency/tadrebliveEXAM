// Copied from ECMS Pro apps/web/src/app/features/admin/content/global-frame.ts (commit 22554e87), changed: injectCmsAccess reads SITE_EDITOR_ACCESS (exam has no per-permission roles).
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TID, type CmsGlobalKey } from '@exam/shared';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { AppDatePipe, NumPipe } from '../../../core/i18n/pipes';
import { PageHeader } from '../../../core/ui/page-header';
import { PublishChip, SaveStateLine } from '../../../shared/site-editor/editor-ui';
import { SITE_EDITOR_ACCESS } from '../../../shared/site-editor/editor-api';
import { EmptyState } from '../../../shared/ui/empty-state';
import { CmsApi } from './cms-api';
import { GlobalEditorState } from './global-editor.state';
import { OpenGlobalEditors } from './open-globals';

/**
 * A `cms_globals` editor for a screen: loads the key, autosaves its draft with If-Match and is disposed with the screen.
 * Call it in a field initializer (an injection context).
 */
export function injectGlobalEditor<K extends CmsGlobalKey>(key: K): GlobalEditorState<K> {
  const api = inject(CmsApi);
  const toast = inject(Toast);
  const open = inject(OpenGlobalEditors, { optional: true });
  const state = new GlobalEditorState<K>({
    key,
    load: () => api.global(key),
    save: (rev, draft) => api.saveGlobal(key, rev, draft),
    publish: (rev) => api.publishGlobal(key, rev),
    onSaveFailed: (e) => toast.error(e, 'cms.save.failed'),
  });
  void state.load();
  const any = state as unknown as GlobalEditorState<CmsGlobalKey>;
  open?.add(any);
  // closing or reloading the tab with a change not stored yet: it is sent, and the browser asks to stay
  const beforeUnload = (e: BeforeUnloadEvent) => {
    if (!state.saver.unsaved()) return;
    void state.saver.flush();
    e.preventDefault();
  };
  window.addEventListener('beforeunload', beforeUnload);
  inject(DestroyRef).onDestroy(() => {
    open?.remove(any);
    window.removeEventListener('beforeunload', beforeUnload);
    // a pending change still goes out when the screen closes (the saver drops nothing it was given)
    void state.saver.flush().finally(() => state.dispose());
  });
  return state;
}

/** What the signed-in admin may do (SITE_EDITOR_ACCESS, provided by content.routes.ts). */
export function injectCmsAccess() {
  const access = inject(SITE_EDITOR_ACCESS);
  return {
    edit: computed(() => access().edit),
    publish: computed(() => access().publish),
    media: computed(() => access().media),
  };
}

/**
 * The frame of every site-wide content screen (navigation, footer, SEO defaults, announcement, consent texts, signup
 * texts…): the title, the publish state («مسودة» / «منشورة» / «تعديلات غير منشورة»), the save state, «نشر», the conflict
 * and «لم يُحفظ» notices, and the loading / error states around the screen's own fields.
 */
@Component({
  selector: 'ecms-global-frame',
  imports: [NgTemplateOutlet, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiLoader, AppDatePipe, EmptyState, NumPipe, PageHeader, PublishChip, SaveStateLine],
  template: `
    <ng-template #bar>
      @if (state().value()) {
        <ecms-publish-chip [state]="state().publishState()" />
        <ecms-save-state [state]="state().saver.state()" />
        @if (access.publish() && !readonly()) {
          <button tuiButton type="button" appearance="accent" size="m" iconStart="@tui.send" [loading]="state().publishing()"
                  [disabled]="state().saver.state() === 'stale' || state().publishState() === 'published' || state().missing().size > 0"
                  [attr.data-testid]="CMS_TID.globalPublish" (click)="publish()">{{ 'cms.editor.publish' | transloco }}</button>
        }
      }
    </ng-template>
    @if (section()) {
      <header class="sec">
        <div class="sec-ttl"><h2>{{ title() }}</h2>@if (subtitle()) { <p>{{ subtitle() }}</p> }</div>
        <div class="sec-acts"><ng-container [ngTemplateOutlet]="bar" /></div>
      </header>
    } @else {
      <ecms-page-header [title]="title()" [subtitle]="subtitle()"><ng-container [ngTemplateOutlet]="bar" /></ecms-page-header>
    }

    @if (state().saver.state() === 'stale') {
      <div class="notice warn" role="alert" [attr.data-testid]="TID.cms.stale">
        <tui-icon icon="@tui.triangle-alert" /><span class="grow">{{ 'cms.save.staleMessage' | transloco }}</span>
        <button tuiButton type="button" size="s" appearance="secondary" (click)="reload()">{{ 'cms.save.reload' | transloco }}</button>
      </div>
    } @else if (state().saver.state() === 'invalid' || state().problems().length) {
      <div class="notice bad" role="alert"><tui-icon icon="@tui.circle-alert" /><span>{{ 'cms.global.problems' | transloco }}</span></div>
    } @else if (state().value() && state().missing().size && access.publish()) {
      <div class="notice warn"><tui-icon icon="@tui.languages" /><span>{{ 'cms.global.incomplete' | transloco: { n: (state().missing().size | num) } }}</span></div>
    }
    @if (state().publishedAt(); as at) {
      <p class="live"><tui-icon icon="@tui.globe" />{{ 'cms.global.publishedAt' | transloco: { at: (at | appDate: 'datetime') } }}</p>
    }

    <tui-loader [loading]="state().loading()" [overlay]="true" class="body">
      @if (state().loadError()) {
        <div class="card">
          <ecms-empty-state icon="cloud-off" [title]="'cms.global.loadError' | transloco" [message]="toast.message(state().loadError())">
            <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" (click)="state().load()">{{ 'common.retry' | transloco }}</button>
          </ecms-empty-state>
        </div>
      } @else if (state().value()) {
        <ng-content />
      } @else {
        <div class="card skeleton"></div>
      }
    </tui-loader>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .grow { flex: 1; }
    .notice { align-items: center; }
    .live { display: flex; align-items: center; gap: 6px; margin: calc(-1 * var(--ecms-space-2)) 0 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .live tui-icon { font-size: 14px; }
    .body { display: block; min-block-size: 120px; }
    .skeleton { min-block-size: 240px; }
    .sec { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-3); }
    .sec-ttl { flex: 1 1 220px; min-inline-size: 0; }
    .sec-ttl h2 { margin: 0; font: var(--ecms-font-heading); }
    .sec-ttl p { margin: 2px 0 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .sec-acts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-3); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GlobalFrame {
  protected readonly CMS_TID = TID.cms;
  protected readonly TID = TID;
  readonly state = input.required<GlobalEditorState<CmsGlobalKey>>();
  readonly title = input.required<string>();
  readonly subtitle = input<string | null>(null);
  /** the screen is read-only for this user (no cms:edit) */
  readonly readonly = input(false);
  /** one of several globals on a screen (a tab): a section bar instead of the page header */
  readonly section = input(false);

  protected readonly access = injectCmsAccess();
  protected readonly toast = inject(Toast);
  private readonly confirm = inject(ConfirmService);
  private readonly i18n = inject(I18nService);

  protected async publish(): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('cms.global.publishTitle', { name: this.title() }), message: this.i18n.t('cms.global.publishMessage'),
      confirmText: this.i18n.t('cms.editor.publish'), icon: 'send',
    });
    if (!ok) return;
    const out = await this.state().publish();
    if (out.ok) this.toast.success(this.i18n.t('cms.publish.published'));
    else if (out.reason === 'incomplete') this.toast.error({ message: this.i18n.t('cms.global.incomplete', { n: this.state().missing().size }) });
    else if (out.reason === 'invalid') this.toast.error(out.error ?? { message: this.i18n.t('cms.global.problems') }, 'cms.global.problems');
    else if (out.reason === 'error') this.toast.error(out.error, 'cms.publish.failed');
  }

  protected async reload(): Promise<void> {
    const ok = await this.confirm.ask({ title: this.i18n.t('cms.save.reloadTitle'), message: this.i18n.t('cms.save.reloadMessage'), confirmText: this.i18n.t('cms.save.reload') });
    if (ok) await this.state().load();
  }
}
