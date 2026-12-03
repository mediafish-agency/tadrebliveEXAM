// Copied from ECMS Pro apps/web/src/app/shared/site-editor/link-picker.ts (commit 22554e87), changed: exam's built-in target (the student SPA's sign-in).
import { ChangeDetectionStrategy, Component, InjectionToken, Injector, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiChip, TuiSegmented } from '@taiga-ui/kit';
import { catchError, map, of } from 'rxjs';
import { isSafeHref, isWhatsAppHref, type L, type SiteLink } from '@exam/shared';
import { I18nService } from '../../core/i18n/i18n.service';
import { EcmsDialogs, dialogContext } from '../../core/ui/dialogs';
import { BilingualText } from './bilingual-text';
import { SITE_EDITOR_API } from './editor-api';
import { normalizeHref, pagePublicPath, type LinkTargetKind } from './links';
import { LabelFor } from './label-for';

/** The anchors of the page being edited (the page editor provides it; a post has none). */
export const SITE_EDITOR_ANCHORS = new InjectionToken<() => string[]>('SITE_EDITOR_ANCHORS');

/** Same-site routes that are not CMS pages, offered under «صفحات ثابتة». */
const BUILT_IN_TARGETS: readonly { href: string; key: string }[] = [
  { href: '/learn/login', key: 'signin' },
];

interface LinkDialogData {
  href: string | null;
  /** the selected text (Markdown) or the link's label, shown as context */
  label?: string;
}

/**
 * «اختيار الرابط»: a CMS page (by its public path), a URL from the allowlist (https, mailto:, tel:, wa.me, a same-site
 * path) or an in-page anchor. Closes with the href; an unsafe value can never be returned.
 */
@Component({
  selector: 'ecms-link-dialog',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiChip, TuiError, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiSegmented, TuiTextfield],
  template: `
    <div class="dialog-form">
      <tui-segmented size="s" class="tabs" [activeItemIndex]="tabIndex()" (activeItemIndexChange)="tab.set(tabs[$event]!)">
        @for (t of tabs; track t) { <button type="button">{{ ('cms.link.tab.' + t) | transloco }}</button> }
      </tui-segmented>

      @switch (tab()) {
        @case ('page') {
          <tui-textfield iconStart="@tui.search">
            <label tuiLabel>{{ 'cms.link.searchPages' | transloco }}</label>
            <input tuiInput [ngModel]="q()" (ngModelChange)="q.set($event)" autocomplete="off" />
          </tui-textfield>
          <div class="list" role="listbox" [attr.aria-label]="'cms.link.tab.page' | transloco">
            @for (p of pageOptions(); track p.href) {
              <button type="button" role="option" class="opt" [attr.aria-selected]="href() === p.href" [class.on]="href() === p.href" (click)="href.set(p.href)">
                <tui-icon [icon]="p.builtIn ? '@tui.lock' : '@tui.file-text'" />
                <span class="t"><bdi>{{ p.title }}</bdi><bdi dir="ltr" class="path">{{ p.href }}</bdi></span>
              </button>
            } @empty {
              <p class="muted">{{ 'cms.link.noPages' | transloco }}</p>
            }
          </div>
        }
        @case ('url') {
          <tui-textfield iconStart="@tui.link">
            <label tuiLabel>{{ 'cms.link.url' | transloco }}</label>
            <input tuiInput dir="ltr" autocomplete="off" inputmode="url" [ngModel]="url()" (ngModelChange)="url.set($event)" (blur)="url.set(normalize(url()))" />
          </tui-textfield>
          @if (url().trim() && !urlOk()) { <tui-error [error]="'cms.link.unsafe' | transloco" /> }
          <small class="field-hint">{{ 'cms.link.urlHint' | transloco }}</small>
          <div class="chips">
            <button tuiChip type="button" size="s" (click)="url.set('https://wa.me/20')"><tui-icon icon="@tui.message-circle" />{{ 'cms.link.whatsapp' | transloco }}</button>
            <button tuiChip type="button" size="s" (click)="url.set('tel:+20')"><tui-icon icon="@tui.phone" />{{ 'cms.link.phone' | transloco }}</button>
            <button tuiChip type="button" size="s" (click)="url.set('mailto:')"><tui-icon icon="@tui.mail" />{{ 'cms.link.email' | transloco }}</button>
          </div>
        }
        @case ('anchor') {
          <div class="list" role="listbox" [attr.aria-label]="'cms.link.tab.anchor' | transloco">
            @for (a of anchors; track a) {
              <button type="button" role="option" class="opt" [attr.aria-selected]="href() === '#' + a" [class.on]="href() === '#' + a" (click)="href.set('#' + a)">
                <tui-icon icon="@tui.hash" /><bdi dir="ltr">#{{ a }}</bdi>
              </button>
            } @empty {
              <p class="muted">{{ 'cms.link.noAnchors' | transloco }}</p>
            }
          </div>
        }
      }

      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" appearance="accent" [disabled]="!result()" (click)="ctx.close(result()!)">{{ 'cms.link.choose' | transloco }}</button>
      </div>
    </div>
  `,
  styles: `
    .tabs { align-self: flex-start; }
    .list { display: flex; flex-direction: column; max-block-size: 320px; overflow: auto; border-radius: var(--ecms-radius-m); box-shadow: inset 0 0 0 1px var(--ecms-border); }
    .opt {
      display: flex; align-items: center; gap: var(--ecms-space-3); padding: 10px var(--ecms-space-3); border: 0; background: none; color: inherit;
      font: inherit; text-align: start; cursor: pointer; min-block-size: 44px; border-block-end: 1px solid var(--ecms-border);
    }
    .opt:last-child { border-block-end: 0; }
    .opt:hover { background: var(--ecms-surface-2); }
    .opt.on { background: var(--ecms-ink-soft); box-shadow: inset calc(3px * var(--tui-inline, 1)) 0 0 var(--ecms-signal); }
    .opt tui-icon { font-size: 18px; color: var(--ecms-text-2); flex: none; }
    .t { display: flex; flex-direction: column; min-inline-size: 0; }
    .path { font: var(--ecms-font-caption); color: var(--ecms-text-3); text-align: start; }
    .chips { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .chips tui-icon { font-size: 14px; margin-inline-end: 4px; }
    .muted { color: var(--ecms-text-2); padding: var(--ecms-space-3); margin: 0; }
    .field-hint { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LinkDialog {
  protected readonly ctx = dialogContext<LinkDialogData, string>();
  private readonly api = inject(SITE_EDITOR_API, { optional: true });
  private readonly i18n = inject(I18nService);
  protected readonly anchors: string[] = inject(SITE_EDITOR_ANCHORS, { optional: true })?.() ?? [];
  protected readonly tabs: readonly LinkTargetKind[] = ['page', 'url', 'anchor'];

  private readonly pages = toSignal(
    (this.api?.pages() ?? of([])).pipe(map((list) => list.filter((p) => p.status !== 'archived')), catchError(() => of([]))),
    { initialValue: [] },
  );
  private readonly initial = this.ctx.data.href ?? '';
  protected readonly tab = signal<LinkTargetKind>(
    this.initial.startsWith('#') ? 'anchor' : this.initial && !this.initial.startsWith('/') ? 'url' : 'page',
  );
  protected readonly tabIndex = computed(() => this.tabs.indexOf(this.tab()));
  protected readonly q = signal('');
  protected readonly href = signal<string | null>(this.initial.startsWith('/') || this.initial.startsWith('#') ? this.initial : null);
  protected readonly url = signal(this.initial && !this.initial.startsWith('/') && !this.initial.startsWith('#') ? this.initial : '');

  protected readonly pageOptions = computed(() => {
    const q = this.q().trim().toLowerCase();
    const lang = this.i18n.lang();
    const fromCms = this.pages()
      .map((p) => ({ href: pagePublicPath(p), title: p.title[lang] || p.title.ar || p.slug, builtIn: false }))
      .filter((p): p is { href: string; title: string; builtIn: boolean } => !!p.href);
    const builtIn = BUILT_IN_TARGETS.map((b) => ({ href: b.href, title: this.i18n.t(`cms.link.builtIn.${b.key}`), builtIn: true }));
    return [...fromCms, ...builtIn].filter((p) => !q || p.title.toLowerCase().includes(q) || p.href.includes(q));
  });

  protected readonly urlOk = computed(() => isSafeHref(normalizeHref(this.url())));

  /** what «اختيار» returns for the open tab */
  protected readonly result = computed<string | null>(() => {
    if (this.tab() === 'url') return this.urlOk() ? normalizeHref(this.url()) : null;
    const h = this.href();
    if (!h) return null;
    if (this.tab() === 'anchor' && !h.startsWith('#')) return null;
    if (this.tab() === 'page' && !h.startsWith('/')) return null;
    return isSafeHref(h) ? h : null;
  });

  protected normalize(v: string): string {
    return normalizeHref(v);
  }
}

/** Open the link dialog; resolves with the chosen href or null. */
export function openLinkDialog(injector: Injector, data: LinkDialogData): Promise<string | null> {
  const dialogs = injector.get(EcmsDialogs);
  const i18n = injector.get(I18nService);
  return dialogs.open<string, LinkDialogData>(LinkDialog, { data, label: i18n.t('cms.link.title'), size: 'm', injector });
}

/** The way a link's target is shown in the inspector: an icon and the target text. */
export function linkTargetIcon(href: string): string {
  if (href.startsWith('#')) return '@tui.hash';
  if (href.startsWith('mailto:')) return '@tui.mail';
  if (href.startsWith('tel:')) return '@tui.phone';
  if (isWhatsAppHref(href)) return '@tui.message-circle';
  if (href.startsWith('/')) return '@tui.file-text';
  return '@tui.external-link';
}

/**
 * A link field of the inspector (`{label: L, href}`): the bilingual label and the target, «تغيير» opens the dialog.
 * An optional link (the catalog's nullable links) can be added and removed; a required one always exists.
 */
@Component({
  selector: 'ecms-link-field',
  imports: [TranslocoPipe, TuiButton, TuiIcon, BilingualText],
  template: `
    @if (value(); as v) {
      <div class="link" [attr.data-testid]="testId()">
        <ecms-bilingual-text [label]="label()" [value]="v.label" [max]="60" [required]="required()" [missing]="missing()" [readonly]="readonly()"
                             [path]="path() + '.label'" (valueChange)="emit({ label: $event, href: v.href })" />
        <div class="target">
          <tui-icon [icon]="icon(v.href)" />
          <bdi dir="ltr" class="href">{{ v.href }}</bdi>
          @if (!readonly()) {
            <button tuiButton type="button" size="xs" appearance="secondary" (click)="pick(v.href, v.label)">{{ 'cms.link.change' | transloco }}</button>
            @if (!required()) {
              <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.x" (click)="emit(null)">{{ 'cms.link.remove' | transloco }}</button>
            }
          }
        </div>
        @if (error()) { <small class="err">{{ error() }}</small> }
      </div>
    } @else {
      <div class="empty">
        <span class="label">{{ label() }}</span>
        @if (!readonly()) {
          <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.link" [attr.data-testid]="testId()" (click)="pick(null, null)">
            {{ 'cms.link.add' | transloco }}
          </button>
        } @else { <span class="muted">—</span> }
      </div>
    }
    @if (hint()) { <small class="field-hint">{{ hint() }}</small> }
  `,
  styles: `
    :host { display: block; }
    .link { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .target {
      display: flex; align-items: center; gap: var(--ecms-space-2); padding: 6px var(--ecms-space-2); border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); min-inline-size: 0;
    }
    .target tui-icon { font-size: 16px; color: var(--ecms-text-2); flex: none; }
    .href { flex: 1; min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; font: var(--ecms-font-caption); text-align: start; }
    .empty { display: flex; align-items: center; justify-content: space-between; gap: var(--ecms-space-2); }
    .label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .muted { color: var(--ecms-text-3); }
    .err { color: var(--ecms-bad); font: var(--ecms-font-caption); }
    .field-hint { display: block; margin-block-start: var(--ecms-space-1); color: var(--ecms-text-3); font: var(--ecms-font-caption); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LinkField {
  readonly label = input('');
  readonly value = input<SiteLink | null>(null);
  readonly required = input(false);
  readonly missing = input<{ ar: boolean; en: boolean }>({ ar: false, en: false });
  readonly readonly = input(false);
  readonly hint = input<string | null>(null);
  readonly error = input<string | null>(null);
  readonly path = input('');
  readonly testId = input<string | null>(null);
  readonly valueChange = output<SiteLink | null>();
  private readonly injector = inject(Injector);
  protected readonly icon = linkTargetIcon;

  protected async pick(href: string | null, label: L | null): Promise<void> {
    const next = await openLinkDialog(this.injector, { href, label: label ? label.ar : undefined });
    if (!next) return;
    this.emit({ label: label ?? { ar: '', en: '' }, href: next });
  }

  protected emit(v: SiteLink | null): void {
    this.valueChange.emit(v);
  }
}
