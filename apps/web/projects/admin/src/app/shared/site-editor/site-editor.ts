// Copied from ECMS Pro apps/web/src/app/shared/site-editor/site-editor.ts (commit 22554e87), changed: no scheduled publish in the publish dialog.
import {
  ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, Injector, computed, effect, inject, input, signal, untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { BreakpointObserver } from '@angular/cdk/layout';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiHint, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiProgress, TuiSegmented } from '@taiga-ui/kit';
import { catchError, firstValueFrom, map, of } from 'rxjs';
import { SITE_DOC_LIMITS, TID, type Lang } from '@exam/shared';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { NumPipe } from '../../core/i18n/pipes';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { EmptyState } from '../ui/empty-state';
import { BlockCatalogDialog, type BlockChoice } from './block-catalog.dialog';
import { sectionCaption } from './doc-ops';
import { SITE_EDITOR_ACCESS, SITE_EDITOR_API } from './editor-api';
import { PublishChip, SaveStateLine } from './editor-ui';
import { HistoryDialog, type HistoryDialogData } from './history.dialog';
import { Inspector } from './inspector';
import { blockOf, fieldTrail } from './inspector-model';
import { SITE_EDITOR_ANCHORS } from './link-picker';
import { pagePublicPath } from './links';
import { MediaStore } from './media-store';
import { Outline } from './outline';
import { PageEditorState } from './page-editor.state';
import { PreviewTokenKeeper } from './preview';
import { PreviewPane } from './preview-pane';
import { changeSummary, issuePerLanguage, publishIssues } from './publish-check';
import { PublishDialog, type PublishDialogData, type PublishDialogResult } from './publish.dialog';
import { ShareDialog, type ShareDialogData } from './share.dialog';

type Pane = 'outline' | 'preview' | 'inspector';

/**
 * The page editor (docs/SAAS-DESIGN.md §5.3) — reusable: scope 'platform' (the marketing site, /admin/content) now,
 * 'center' (a center's website) in Phase 3, through SITE_EDITOR_API. Outline (start) · live preview (centre) ·
 * inspector (end); below 1100 px one pane at a time. The top bar carries the status chip, the save state, the
 * conflict notice, «معاينة على الهاتف», «سجل النشر» and «نشر».
 */
@Component({
  selector: 'ecms-site-editor',
  imports: [
    RouterLink, TranslocoPipe, TuiButton, TuiHint, TuiIcon, TuiLoader, TuiProgress, TuiSegmented, EmptyState, Inspector, NumPipe, Outline, PreviewPane,
    PublishChip, SaveStateLine,
  ],
  providers: [
    MediaStore,
    { provide: SITE_EDITOR_ANCHORS, useFactory: () => { const ed = inject(SiteEditor); return () => ed.anchors(); } },
  ],
  host: { '(document:keydown)': 'shortcut($event)', '(window:beforeunload)': 'beforeUnload($event)' },
  template: `
    @if (state.loadError(); as err) {
      <ecms-empty-state icon="file-x" [title]="'cms.editor.loadError' | transloco" [message]="loadMessage(err)">
        <a tuiButton appearance="secondary" [routerLink]="backLink()">{{ 'cms.editor.back' | transloco }}</a>
        <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" (click)="state.reload()">{{ 'common.retry' | transloco }}</button>
      </ecms-empty-state>
    } @else {
      <header class="top">
        <a tuiIconButton appearance="flat" size="s" iconStart="@tui.arrow-left" class="back" [routerLink]="backLink()">{{ 'cms.editor.back' | transloco }}</a>
        <div class="ttl">
          <h1>{{ title() }}</h1>
          @if (path()) { <bdi dir="ltr" class="path">{{ path() }}</bdi> }
        </div>
        <ecms-publish-chip [state]="state.publishState()" [at]="state.meta()?.publishAt ?? null" [testId]="true" />
        <ecms-save-state [state]="state.saveState()" />
        <div class="actions">
          <button tuiIconButton type="button" appearance="secondary" size="s" iconStart="@tui.smartphone" [tuiHint]="'cms.editor.share' | transloco"
                  [attr.data-testid]="TID.cms.shareLink" (click)="share()">{{ 'cms.editor.share' | transloco }}</button>
          <button tuiIconButton type="button" appearance="secondary" size="s" iconStart="@tui.history" [tuiHint]="'cms.editor.history' | transloco"
                  [attr.data-testid]="TID.cms.history" (click)="history()">{{ 'cms.editor.history' | transloco }}</button>
          @if (access.publish) {
            <button tuiButton type="button" appearance="accent" size="s" iconStart="@tui.send" [disabled]="!state.meta() || state.saveState() === 'stale'"
                    [attr.data-testid]="TID.cms.publish" (click)="publish()">{{ 'cms.editor.publish' | transloco }}</button>
          }
        </div>
      </header>

      @if (state.saveState() === 'stale') {
        <div class="notice warn banner" role="alert" [attr.data-testid]="TID.cms.stale">
          <tui-icon icon="@tui.triangle-alert" /><span>{{ 'cms.save.staleMessage' | transloco }}</span>
          <button tuiButton type="button" size="s" appearance="secondary" (click)="reloadAfterConflict()">{{ 'cms.save.reload' | transloco }}</button>
        </div>
      } @else if (state.saveState() === 'invalid') {
        <div class="notice bad banner" role="alert">
          <tui-icon icon="@tui.circle-alert" /><span>{{ 'cms.save.invalidMessage' | transloco }}</span>
          @if (firstInvalid()) { <button tuiButton type="button" size="s" appearance="secondary" (click)="focusSection(firstInvalid())">{{ 'cms.save.show' | transloco }}</button> }
        </div>
      } @else if (state.publishState() === 'scheduled') {
        <!-- the publish job publishes the draft as it is at the time: say so while editing -->
        <div class="notice info banner" role="status" [attr.data-testid]="TID.cms.status + '-scheduled-note'">
          <tui-icon icon="@tui.calendar-clock" /><span>{{ 'cms.editor.scheduledNote' | transloco }}</span>
        </div>
      }
      @if (sizePct() >= 75) {
        <div class="size" [class.over]="state.docTooLarge()">
          <span>{{ 'cms.editor.size' | transloco: { pct: (sizePct() | num) } }}</span>
          <progress tuiProgressBar size="xs" max="100" [value]="sizePct()"></progress>
        </div>
      }

      @if (narrow()) {
        <tui-segmented size="s" class="panes" [activeItemIndex]="paneOrder.indexOf(pane())" (activeItemIndexChange)="pane.set(paneOrder[$event]!)">
          @for (p of paneOrder; track p) { <button type="button">{{ ('cms.editor.pane.' + p) | transloco }}</button> }
        </tui-segmented>
      }

      <div class="body">
        <div class="grid" [class.narrow]="narrow()" [attr.data-pane]="pane()" [attr.inert]="state.loading() || null">
          <aside class="col outline" [attr.aria-label]="'cms.outline.title' | transloco">
            <ecms-outline [state]="state" [readonly]="!access.edit" (add)="addSection()" (remove)="removeSection($event)" (selected)="onOutlineSelect()" />
          </aside>
          <section class="col preview" [attr.aria-label]="'cms.preview.title' | transloco">
            <ecms-preview-pane [keeper]="keeper" [reload]="state.previewReload()" [lang]="previewLang()" [englishOffered]="state.langs().includes('en')"
                               [scrollY]="state.scrollY()" [selectedId]="state.selectedId()" (langChange)="previewLang.set($event)"
                               (sectionSelect)="selectFromPreview($event)" (scrolled)="state.scrollY.set($event)" (link)="previewLink($event)" />
          </section>
          <aside class="col inspector" [attr.aria-label]="'cms.inspector.title' | transloco">
            <ecms-inspector [state]="state" [readonly]="!access.edit" [origin]="origin" (close)="state.select(null)" />
          </aside>
        </div>
        @if (state.loading()) { <div class="busy"><tui-loader size="l" /></div> }
      </div>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; block-size: 100%; min-block-size: 0; background: var(--ecms-canvas); }
    .top { display: flex; align-items: center; flex-wrap: wrap; gap: var(--ecms-space-2) var(--ecms-space-3); padding: var(--ecms-space-2) var(--ecms-space-4);
      background: var(--ecms-surface); box-shadow: 0 1px 0 var(--ecms-border); }
    .back { flex: none; }
    .back::before { transform: scaleX(var(--tui-inline, 1)); }
    .ttl { display: flex; flex-direction: column; min-inline-size: 0; flex: 1 1 160px; }
    h1 { margin: 0; font: var(--ecms-font-heading); overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .path { align-self: flex-start; font: var(--ecms-font-caption); color: var(--ecms-text-3); }
    .actions { display: flex; gap: var(--ecms-space-2); margin-inline-start: auto; }
    .banner { margin: var(--ecms-space-2) var(--ecms-space-4) 0; align-items: center; }
    .banner span { flex: 1; }
    .size { display: flex; align-items: center; gap: var(--ecms-space-2); margin: var(--ecms-space-2) var(--ecms-space-4) 0; font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .size progress { flex: 0 1 200px; }
    .size.over { color: var(--ecms-bad); }
    .panes { align-self: center; margin-block-start: var(--ecms-space-2); }
    /* the columns fill what is left of the viewport and scroll on their own (the top bar and the preview stay put) */
    .body { flex: 1; min-block-size: 0; display: flex; position: relative; }
    .grid { flex: 1; min-inline-size: 0; display: grid; grid-template-columns: 300px minmax(0, 1fr) 400px; grid-template-rows: minmax(0, 1fr); }
    .busy { position: absolute; inset: 0; display: grid; place-items: center; background: color-mix(in srgb, var(--ecms-canvas) 70%, transparent); }
    .col { min-block-size: 0; overflow: auto; }
    .outline { padding: var(--ecms-space-3); border-inline-end: 1px solid var(--ecms-border); background: var(--ecms-surface); }
    .inspector { padding: var(--ecms-space-3) var(--ecms-space-4); border-inline-start: 1px solid var(--ecms-border); background: var(--ecms-surface); }
    .preview { overflow: hidden; display: flex; flex-direction: column; }
    @media (max-width: 1599.98px) { .grid { grid-template-columns: 260px minmax(0, 1fr) 360px; } }
    .grid.narrow { grid-template-columns: minmax(0, 1fr); }
    .grid.narrow .col { display: none; border: 0; }
    .grid.narrow[data-pane='outline'] .outline, .grid.narrow[data-pane='inspector'] .inspector { display: block; }
    .grid.narrow[data-pane='preview'] .preview { display: flex; }
    @media (max-width: 599.98px) { .top { padding-inline: var(--ecms-space-3); } .actions { margin-inline-start: 0; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SiteEditor {
  protected readonly TID = TID;
  readonly pageId = input.required<number>();
  /** where «رجوع» goes (the pages list) */
  readonly backLink = input<string | unknown[]>('..');

  private readonly api = inject(SITE_EDITOR_API);
  protected readonly access = inject(SITE_EDITOR_ACCESS)();
  private readonly i18n = inject(I18nService);
  private readonly toast = inject(Toast);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly confirm = inject(ConfirmService);
  private readonly media = inject(MediaStore);
  private readonly injector = inject(Injector);
  protected readonly origin = inject(DOCUMENT).location.origin;

  readonly state = new PageEditorState({
    api: this.api, onSaveFailed: (e) => this.toast.error(e, 'cms.save.failed'), onSlugRefused: (e) => this.toast.error(e, 'cms.page.slugTaken'),
  });
  readonly keeper = new PreviewTokenKeeper(() => this.api.previewToken(this.pageId()));
  protected readonly previewLang = signal<Lang>('ar');
  protected readonly paneOrder: readonly Pane[] = ['outline', 'preview', 'inspector'];
  protected readonly pane = signal<Pane>('preview');
  protected readonly narrow = toSignal(inject(BreakpointObserver).observe('(max-width: 1099.98px)').pipe(map((r) => r.matches)), { initialValue: false });
  private readonly pages = toSignal(this.api.pages().pipe(catchError(() => of(null))), { initialValue: null });

  protected readonly title = computed(() => {
    const m = this.state.meta();
    return m ? this.i18n.l(m.title) || m.slug : '';
  });
  protected readonly path = computed(() => {
    const m = this.state.meta();
    if (!m) return null;
    // a refused address is not the page's: the top bar keeps the stored one
    return pagePublicPath(this.state.slugError()?.slug === m.slug ? { kind: m.kind, slug: this.state.storedSlug() } : m);
  });
  protected readonly sizePct = computed(() => Math.round((this.state.docBytes() / SITE_DOC_LIMITS.maxBytes) * 100));
  readonly anchors = computed(() => this.state.doc().sections.map((s) => s.anchor).filter((a): a is string => !!a));
  protected readonly firstInvalid = computed(() => {
    for (const [id, issues] of this.state.issues()) if (issues.size) return id;
    return null;
  });

  constructor() {
    effect(() => {
      const id = this.pageId();
      untracked(() => {
        void this.state.load(id);
        this.keeper.stop();
        this.keeper.start();
      });
    });
    // English preview only for a page offered in English
    effect(() => {
      if (!this.state.langs().includes('en') && untracked(this.previewLang) === 'en') this.previewLang.set('ar');
    });
    void this.media.load();
    inject(DestroyRef).onDestroy(() => {
      this.state.dispose();
      this.keeper.stop();
    });
  }

  /** The route's canDeactivate: save what is pending; ask before leaving with changes that could not be saved. */
  async canLeave(): Promise<boolean> {
    if (!this.state.saver.unsaved()) return true;
    if (await this.state.saver.flush()) return true;
    return this.confirm.ask({ title: this.i18n.t('cms.editor.leaveTitle'), message: this.i18n.t('cms.editor.leaveMessage'), danger: true, confirmText: this.i18n.t('cms.editor.leave') });
  }

  protected beforeUnload(e: BeforeUnloadEvent): void {
    if (this.state.saver.unsaved()) {
      void this.state.saver.flush();
      e.preventDefault();
    }
  }

  /** Ctrl/⌘+S saves now. */
  protected shortcut(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void this.state.saver.flush();
    }
  }

  protected loadMessage(err: unknown): string {
    return (err as { status?: number }).status === 404 ? this.i18n.t('cms.editor.notFound') : this.toast.message(err);
  }

  protected async addSection(): Promise<void> {
    const choice = await this.dialogs.open<BlockChoice>(BlockCatalogDialog, { label: this.i18n.t('cms.catalog.title'), size: 'l', injector: this.injector });
    if (!choice) return;
    if (!this.state.addSection(choice.type, choice.variant)) {
      this.toast.info(this.i18n.t('cms.outline.full'));
      return;
    }
    if (this.narrow()) this.pane.set('inspector');
  }

  protected async removeSection(id: string): Promise<void> {
    const s = this.state.doc().sections.find((x) => x.id === id);
    if (!s) return;
    const ok = await this.confirm.ask({
      title: this.i18n.t('cms.outline.deleteTitle'), message: this.sectionName(id), danger: true, confirmText: this.i18n.t('common.delete'), icon: 'trash-2',
    });
    if (ok) this.state.remove(id);
  }

  protected onOutlineSelect(): void {
    if (this.narrow()) this.pane.set('inspector');
  }

  protected selectFromPreview(id: string): void {
    this.state.select(id);
    if (this.narrow()) this.pane.set('inspector');
  }

  protected focusSection(id: string | null): void {
    this.state.select(id);
    if (this.narrow()) this.pane.set('inspector');
  }

  protected previewLink(href: string): void {
    this.toast.info(this.i18n.t('cms.preview.linkBlocked', { href }));
  }

  protected async reloadAfterConflict(): Promise<void> {
    const ok = await this.confirm.ask({ title: this.i18n.t('cms.save.reloadTitle'), message: this.i18n.t('cms.save.reloadMessage'), confirmText: this.i18n.t('cms.save.reload') });
    if (ok) await this.state.reload();
  }

  /** «القسم 3: شبكة المزايا · المزايا الأساسية» */
  sectionName(id: string): string {
    const i = this.state.doc().sections.findIndex((s) => s.id === id);
    const s = this.state.doc().sections[i];
    if (!s) return id;
    const b = blockOf(s.type);
    const caption = sectionCaption(s, this.i18n.lang());
    return `${i + 1}. ${b ? this.i18n.l(b.label) : s.type}${caption ? ` · ${caption}` : ''}`;
  }

  private fieldName(sectionId: string | null, path: string): string {
    if (!sectionId) {
      const key = path.startsWith('seo.description') ? 'cms.seo.description' : path.startsWith('seo.ogImage') ? 'cms.seo.ogImage' : path.startsWith('seo') ? 'cms.seo.title'
        : path === 'langs' ? 'cms.page.english' : path === 'title' ? 'cms.page.title' : path === 'slug' ? 'cms.page.slug' : 'cms.inspector.pageTitle';
      return this.i18n.t(key);
    }
    const s = this.state.doc().sections.find((x) => x.id === sectionId);
    return s ? fieldTrail(s.type, path, this.i18n.lang()).join(' › ') : path;
  }

  protected async publish(): Promise<void> {
    if (!this.state.meta()) return;
    // the address shown was refused: publishing now would keep the old one without saying so
    if (this.state.slugError()) {
      this.focusSection(null);
      this.toast.error({ message: this.i18n.t('cms.page.slugFixFirst') });
      return;
    }
    await this.state.saver.flush();
    const pagePaths = this.pages() ? new Set(this.pages()!.map((p) => pagePublicPath(p)).filter((p): p is string => !!p)) : null;
    if (pagePaths && this.path()) pagePaths.add(this.path()!);
    const doc = this.state.doc();
    const data: PublishDialogData = {
      title: this.title(),
      issues: publishIssues({ doc, langs: this.state.langs(), media: this.media.byId(), pagePaths, page: { title: this.state.meta()!.title, kind: this.state.meta()!.kind } }),
      summary: changeSummary(this.state.baseline(), doc),
      baseline: this.state.baselineKind(),
      sectionName: (id) => this.sectionName(id),
      perLanguage: (issue) => issuePerLanguage(doc, issue),
      fieldName: (sid, p) => this.fieldName(sid, p),
      publish: (opts) => this.state.publish(opts),
    };
    const res = await this.dialogs.open<PublishDialogResult, PublishDialogData>(PublishDialog, {
      data, label: this.i18n.t('cms.publish.title', { title: data.title }), size: 'm', injector: this.injector,
    });
    if (!res) return;
    if ('done' in res) this.toast.success(this.i18n.t('cms.publish.published'));
    else if ('goto' in res) this.focusSection(res.goto);
  }

  protected async history(): Promise<void> {
    const m = this.state.meta();
    if (!m) return;
    await this.dialogs.open<number, HistoryDialogData>(HistoryDialog, {
      data: {
        versions: () => this.api.versions(m.id),
        currentNo: m.publishedVersionNo,
        restore: this.access.edit ? (v) => this.state.restore(v) : null,
      },
      label: this.i18n.t('cms.history.title'), size: 'm', injector: this.injector,
    });
  }

  protected async share(): Promise<void> {
    const m = this.state.meta();
    if (!m) return;
    try {
      await this.state.saver.flush();
      const link = await firstValueFrom(this.api.shareLink(m.id));
      await this.dialogs.open<void, ShareDialogData>(ShareDialog, {
        data: { link, origin: this.origin, englishOffered: this.state.langs().includes('en') }, label: this.i18n.t('cms.share.title'), size: 's', injector: this.injector,
      });
    } catch (e) {
      this.toast.error(e, 'cms.share.failed');
    }
  }
}
