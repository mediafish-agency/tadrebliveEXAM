// Copied from ECMS Pro apps/web/src/app/shared/site-editor/inspector.ts (commit 22554e87), changed: no legal version field (exam has no legal page kind).
import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { of } from 'rxjs';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiChevron, TuiSegmented, TuiSelect, TuiSwitch, TuiTabs } from '@taiga-ui/kit';
import {
  ANCHOR_RE, CMS_SLUG_RE, SECTION_BACKGROUNDS, SECTION_SPACINGS, TID, type BlockField, type CmsPageKind, type Lang, type SiteSection,
} from '@exam/shared';
import { I18nService } from '../../core/i18n/i18n.service';
import { LabelPipe } from '../../core/i18n/pipes';
import { BilingualText } from './bilingual-text';
import { BlockThumb } from './block-thumb';
import { LangDots } from './editor-ui';
import { InspectorField, type FieldChange, type FieldContext } from './inspector-field';
import { blockOf, completeness, variantOf, visibleFields } from './inspector-model';
import { pagePublicPath } from './links';
import { SITE_EDITOR_API, type PageAddressRule } from './editor-api';
import type { PageEditorState } from './page-editor.state';
import { SeoPanel } from './seo-panel';
import { LabelFor } from './label-for';

type SectionTab = 'content' | 'design' | 'visibility';
type PageTab = 'page' | 'seo';

/** Kinds whose address is fixed when the editor API gives no rule (the renderer routes them by kind). */
const FIXED_SLUG_KINDS: ReadonlySet<CmsPageKind> = new Set(['home', 'system_404', 'system_500']);

/**
 * The inspector (end side of the editor, docs/SAAS-DESIGN.md §5.3), generated from the block's field hints:
 *  - a section: «المحتوى» (its fields), «التصميم» (layout, background, spacing, anchor), «الظهور» (per language);
 *  - nothing selected: the page itself — «الصفحة» (title, address, languages, menus) and «محركات
 *    البحث» (the SEO panel).
 */
@Component({
  selector: 'ecms-inspector',
  imports: [
    FormsModule, TranslocoPipe, TuiButton, TuiChevron, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiSegmented, TuiSelect, TuiSwitch,
    TuiTabs, TuiTextfield, BilingualText, BlockThumb, InspectorField, LabelPipe, LangDots, SeoPanel,
  ],
  template: `
    <div class="insp" [attr.data-testid]="TID.cms.inspector">
      @if (section(); as s) {
        @let b = block();
        <header class="head">
          <span class="ico" aria-hidden="true"><tui-icon [icon]="'@tui.' + (b?.icon ?? 'square')" /></span>
          <div class="ttl">
            <h2>{{ b ? (b.label | l) : s.type }}</h2>
            <span class="sub">{{ variantLabel() }}</span>
          </div>
          <ecms-lang-dots [ar]="dot('ar')" [en]="dot('en')" />
          <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.x" (click)="close.emit()">{{ 'common.close' | transloco }}</button>
        </header>

        @if (!b) {
          <div class="notice bad" role="alert"><tui-icon icon="@tui.circle-alert" /><span>{{ 'cms.inspector.unknownBlock' | transloco: { type: s.type } }}</span></div>
        } @else {
          <tui-tabs class="tabs" [activeItemIndex]="sectionTabs.indexOf(tab())" (activeItemIndexChange)="tab.set(sectionTabs[$event]!)">
            @for (t of sectionTabs; track t) {
              <button tuiTab type="button" role="tab" [attr.aria-selected]="tab() === t" [id]="'insp-tab-' + t" aria-controls="insp-panel">{{ ('cms.inspector.tab.' + t) | transloco }}</button>
            }
          </tui-tabs>
          <div class="body" role="tabpanel" id="insp-panel" [attr.aria-labelledby]="'insp-tab-' + tab()">
            @switch (tab()) {
              @case ('content') {
                @for (f of fields(); track f.key) {
                  <ecms-inspector-field [field]="f" [value]="data()[f.key]" [path]="[f.key]" [ctx]="fieldCtx()" (fieldChange)="onField($event)" />
                }
              }
              @case ('design') {
                <div class="variants" role="radiogroup" [attr.aria-label]="'cms.inspector.layout' | transloco">
                  <span class="label">{{ 'cms.inspector.layout' | transloco }}</span>
                  <div class="vgrid">
                    @for (v of b.variants; track v.value) {
                      <button type="button" role="radio" class="variant" [attr.aria-checked]="variant() === v.value" [class.on]="variant() === v.value"
                              [disabled]="readonly()" (click)="state().setVariant(s.id, v.value)">
                        <ecms-block-thumb [type]="s.type" [variant]="v.value" />
                        <span>{{ v.label | l }}</span>
                      </button>
                    }
                  </div>
                </div>
                <tui-textfield tuiChevron [stringify]="bgText">
                  <label tuiLabel>{{ 'cms.inspector.background' | transloco }}</label>
                  <input tuiSelect [disabled]="readonly()" [ngModel]="s.design?.background ?? 'default'" (ngModelChange)="state().setDesign(s.id, { background: $event })" />
                  <tui-data-list *tuiDropdown>
                    @for (o of backgrounds; track o) { <button tuiOption type="button" [value]="o">{{ bgText(o) }}</button> }
                  </tui-data-list>
                </tui-textfield>
                <div class="field">
                  <span class="label">{{ 'cms.inspector.spacing' | transloco }}</span>
                  <tui-segmented size="s" [activeItemIndex]="spacings.indexOf(s.design?.spacing ?? 'm')" (activeItemIndexChange)="!readonly() && state().setDesign(s.id, { spacing: spacings[$event]! })">
                    @for (o of spacings; track o) { <button type="button">{{ ('cms.inspector.spacing_' + o) | transloco }}</button> }
                  </tui-segmented>
                </div>
                <div class="field">
                  <tui-textfield iconStart="@tui.hash" [invalid]="!anchorOk()">
                    <label tuiLabel>{{ 'cms.inspector.anchor' | transloco }}</label>
                    <input tuiInput dir="ltr" autocomplete="off" [readOnly]="readonly()" [ngModel]="anchorText()" (ngModelChange)="onAnchor(s, $event)"
                           [attr.data-testid]="TID.cms.field('anchor')" />
                  </tui-textfield>
                  @if (!anchorOk()) { <tui-error [error]="'cms.inspector.anchorInvalid' | transloco" /> }
                  @else { <small class="field-hint">{{ 'cms.inspector.anchorHint' | transloco }}</small> }
                </div>
              }
              @case ('visibility') {
                @for (l of allLangs; track l) {
                  <label class="switch" [class.off]="!offered(l)">
                    <input tuiSwitch type="checkbox" [disabled]="readonly() || !offered(l)" [ngModel]="!s.hidden?.[l]" (ngModelChange)="state().setHidden(s.id, l, !$event)"
                           [attr.data-testid]="TID.cms.field('visible.' + l)" />
                    <span class="sw-text">{{ ('cms.inspector.showIn.' + l) | transloco }}
                      @if (!offered(l)) { <small>{{ 'cms.inspector.notOffered' | transloco }}</small> }</span>
                  </label>
                }
                <small class="field-hint">{{ 'cms.inspector.visibilityHint' | transloco }}</small>
              }
            }
          </div>
        }
      } @else if (state().meta(); as m) {
        <header class="head">
          <span class="ico" aria-hidden="true"><tui-icon icon="@tui.file-text" /></span>
          <div class="ttl"><h2>{{ 'cms.inspector.pageTitle' | transloco }}</h2><span class="sub">{{ 'cms.inspector.pageHint' | transloco }}</span></div>
        </header>
        <tui-tabs class="tabs" [activeItemIndex]="pageTabs.indexOf(pageTab())" (activeItemIndexChange)="pageTab.set(pageTabs[$event]!)">
          @for (t of pageTabs; track t) {
            <button tuiTab type="button" role="tab" [attr.aria-selected]="pageTab() === t" [id]="'insp-ptab-' + t" aria-controls="insp-ppanel">{{ ('cms.inspector.tab.' + t) | transloco }}</button>
          }
        </tui-tabs>
        <div class="body" role="tabpanel" id="insp-ppanel" [attr.aria-labelledby]="'insp-ptab-' + pageTab()">
          @if (pageTab() === 'page') {
            <ecms-bilingual-text [label]="'cms.page.title' | transloco" [value]="m.title" [max]="120" [required]="true" [readonly]="readonly()" path="page.title"
                                 [missing]="{ ar: !m.title.ar.trim(), en: m.langs.includes('en') && !m.title.en.trim() }" (valueChange)="state().setTitle($event)" />
            <div class="field">
              @if (fixedSlug()) {
                <span class="label">{{ 'cms.page.slug' | transloco }}</span>
                <bdi dir="ltr" class="fixed-path">{{ publicPath() || '—' }}</bdi>
                <small class="field-hint">{{ (m.kind === 'system_404' || m.kind === 'system_500' ? 'cms.page.slugSystem' : 'cms.page.slugFixed') | transloco }}</small>
              } @else {
                <tui-textfield iconStart="@tui.link" [invalid]="!slugOk() || !!slugRefused()">
                  <label tuiLabel>{{ 'cms.page.slug' | transloco }}@if (slugPrefix()) { · <bdi dir="ltr" class="prefix">/{{ slugPrefix() }}…</bdi>}</label>
                  <input tuiInput dir="ltr" autocomplete="off" spellcheck="false" [readOnly]="readonly()" [ngModel]="slugRest()" (ngModelChange)="onSlug($event)"
                         [attr.data-testid]="TID.cms.field('page.slug')" />
                </tui-textfield>
                @if (!slugOk()) { <tui-error [error]="'cms.page.slugInvalid' | transloco" /> }
                @else if (slugRefused(); as code) {
                  <tui-error [error]="(code === 'cms_slug_taken' ? 'cms.page.slugTaken' : 'cms.page.slugReserved') | transloco" [attr.data-testid]="TID.cms.field('page.slug') + '-error'" />
                }
                @else { <small class="field-hint"><bdi dir="ltr">{{ publicPath() }}</bdi> · {{ 'cms.page.slugHint' | transloco }}</small> }
              }
            </div>
            <label class="switch">
              <input tuiSwitch type="checkbox" [disabled]="readonly()" [ngModel]="m.langs.includes('en')" (ngModelChange)="setEnglish($event)"
                     [attr.data-testid]="TID.cms.field('page.en')" />
              <span class="sw-text">{{ 'cms.page.english' | transloco }}<small>{{ 'cms.page.englishHint' | transloco }}</small></span>
            </label>
            <fieldset class="nav">
              <legend class="label">{{ 'cms.page.menus' | transloco }}</legend>
              <label class="switch"><input tuiSwitch type="checkbox" [disabled]="readonly()" [ngModel]="m.nav.header" (ngModelChange)="state().setNav({ ...m.nav, header: !!$event })" />
                <span>{{ 'cms.page.inHeader' | transloco }}</span></label>
              <label class="switch"><input tuiSwitch type="checkbox" [disabled]="readonly()" [ngModel]="m.nav.footer" (ngModelChange)="state().setNav({ ...m.nav, footer: !!$event })" />
                <span>{{ 'cms.page.inFooter' | transloco }}</span></label>
            </fieldset>
          } @else {
            <ecms-seo-panel [seo]="state().doc().seo" [pageTitle]="m.title" [path]="publicPath() || '/'" [origin]="origin()" [readonly]="readonly()"
                            [home]="m.kind === 'home'" [titleTemplate]="seoDefaults()?.titleTemplate ?? null"
                            [fallbackDescription]="seoDefaults()?.description ?? null" [fallbackOgImageId]="seoDefaults()?.ogImageMediaId ?? null"
                            (seoChange)="state().setSeo($event)" />
          }
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: block; container-type: inline-size; }
    .insp { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .head { display: flex; align-items: center; gap: var(--ecms-space-2); }
    .ico { display: grid; place-items: center; inline-size: 36px; block-size: 36px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); flex: none; }
    .ico tui-icon { font-size: 18px; }
    .ttl { flex: 1; min-inline-size: 0; display: flex; flex-direction: column; }
    h2 { margin: 0; font: var(--ecms-font-heading); }
    .sub { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .tabs { border-block-end: 1px solid var(--ecms-border); }
    .body { display: flex; flex-direction: column; gap: var(--ecms-space-4); padding-block: var(--ecms-space-2); }
    .label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .field { display: flex; flex-direction: column; gap: var(--ecms-space-1); }
    .field-hint { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .variants { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .vgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: var(--ecms-space-2); }
    .variant { display: flex; flex-direction: column; gap: 4px; padding: 6px; border: 0; border-radius: var(--ecms-radius-m); background: var(--ecms-surface);
      box-shadow: inset 0 0 0 1px var(--ecms-border); color: inherit; font: var(--ecms-font-caption); cursor: pointer; text-align: center; }
    .variant.on { box-shadow: inset 0 0 0 2px var(--ecms-ink); }
    .variant:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .switch { display: flex; align-items: flex-start; gap: var(--ecms-space-2); cursor: pointer; min-block-size: 32px; }
    .switch.off { opacity: .6; }
    .sw-text { display: flex; flex-direction: column; gap: 2px; }
    .sw-text small { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .nav { display: flex; flex-direction: column; gap: var(--ecms-space-2); margin: 0; padding: 0; border: 0; }
    tui-textfield { inline-size: 100%; }
    .prefix { color: var(--ecms-text-3); }
    .fixed-path { align-self: flex-start; padding: 6px 10px; border-radius: var(--ecms-radius-s); background: var(--ecms-surface-2); font: var(--ecms-font-body); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Inspector {
  protected readonly TID = TID;
  readonly state = input.required<PageEditorState>();
  readonly readonly = input(false);
  /** the public site's origin (SEO previews) */
  readonly origin = input('https://ecms.tadreb.live');
  readonly close = output<void>();

  private readonly i18n = inject(I18nService);
  private readonly api = inject(SITE_EDITOR_API);
  protected readonly lang = this.i18n.lang;
  protected readonly sectionTabs: readonly SectionTab[] = ['content', 'design', 'visibility'];
  protected readonly pageTabs: readonly PageTab[] = ['page', 'seo'];
  protected readonly allLangs: readonly Lang[] = ['ar', 'en'];
  protected readonly backgrounds = SECTION_BACKGROUNDS;
  protected readonly spacings = SECTION_SPACINGS;
  protected readonly tab = signal<SectionTab>('content');
  protected readonly pageTab = signal<PageTab>('page');

  protected readonly section = computed<SiteSection | null>(() => this.state().selected());
  protected readonly block = computed(() => (this.section() ? blockOf(this.section()!.type) : null));
  protected readonly variant = computed(() => (this.section() ? variantOf(this.section()!) : null));
  protected readonly data = computed(() => (this.section()?.data ?? {}) as Record<string, unknown>);
  protected readonly fields = computed<BlockField[]>(() => (this.block() ? visibleFields(this.block()!.fields, this.variant()) : []));
  protected readonly variantLabel = computed(() => {
    const b = this.block();
    const v = b?.variants.find((x) => x.value === this.variant());
    return v ? this.i18n.l(v.label) : '';
  });
  protected readonly fieldCtx = computed<FieldContext>(() => {
    const s = this.section();
    const missing = s ? this.state().missing().get(s.id) : undefined;
    return {
      variant: this.variant(),
      data: this.data(),
      missing: missing ?? { ar: new Set(), en: new Set() },
      issues: (s && this.state().issues().get(s.id)) || new Map(),
      readonly: this.readonly(),
    };
  });


  /* anchor and slug keep what was typed until it is valid */
  protected readonly anchorText = linkedSignal(() => this.section()?.anchor ?? '');
  protected readonly anchorOk = computed(() => !this.anchorText() || ANCHOR_RE.test(this.anchorText()));
  /** where this kind of page may live (the site's routing: SiteEditorApi.pageAddress) */
  private readonly address = computed<PageAddressRule>(() => {
    const kind = this.state().meta()?.kind ?? 'standard';
    return this.api.pageAddress?.(kind) ?? (FIXED_SLUG_KINDS.has(kind) ? { fixed: true } : { fixed: false, prefix: '' });
  });
  protected readonly fixedSlug = computed(() => this.address().fixed);
  /** the site's live SEO defaults (the SEO tab's previews) */
  protected readonly seoDefaults = toSignal(this.api.seoDefaults?.() ?? of(null), { initialValue: null });
  protected readonly slugPrefix = computed(() => { const a = this.address(); return a.fixed ? '' : a.prefix; });
  protected readonly slug = linkedSignal(() => this.state().meta()?.slug ?? '');
  /** the part after the prefix, as typed */
  protected readonly slugRest = computed(() => (this.slug().startsWith(this.slugPrefix()) ? this.slug().slice(this.slugPrefix().length) : this.slug()));
  protected readonly slugOk = computed(() => this.slug().startsWith(this.slugPrefix()) && CMS_SLUG_RE.test(this.slug()) && this.slug().length <= 120);
  /** the server refused the address shown (another page has it, or it is reserved) */
  protected readonly slugRefused = computed(() => {
    const e = this.state().slugError();
    return e && e.slug === this.slug() ? e.code : null;
  });
  protected readonly publicPath = computed(() => {
    const m = this.state().meta();
    return m ? (pagePublicPath({ kind: m.kind, slug: this.slug() }) ?? '') : '';
  });

  protected readonly bgText = (v: unknown): string => this.i18n.t(`cms.inspector.bg_${String(v)}`);

  protected dot(lang: Lang) {
    const s = this.section();
    if (!s) return 'off' as const;
    const m = this.state().missing().get(s.id);
    return completeness(s, this.state().langs(), lang, m?.[lang] ?? new Set());
  }

  protected offered(lang: Lang): boolean {
    return this.state().langs().includes(lang);
  }

  protected onField(e: FieldChange): void {
    const s = this.section();
    if (s && !this.readonly()) this.state().setField(s.id, e.path, e.value);
  }

  protected onAnchor(s: SiteSection, v: string): void {
    const a = v.trim().toLowerCase();
    this.anchorText.set(a);
    if (!a || ANCHOR_RE.test(a)) this.state().setAnchor(s.id, a || null);
  }

  protected onSlug(v: string): void {
    const rest = v.trim().toLowerCase().replace(/^\/+/, '');
    const slug = this.slugPrefix() + (rest.startsWith(this.slugPrefix()) ? rest.slice(this.slugPrefix().length) : rest);
    this.slug.set(slug);
    if (this.slugOk()) this.state().setMeta({ slug });
  }

  protected setEnglish(on: boolean): void {
    this.state().setMeta({ langs: on ? ['ar', 'en'] : ['ar'] });
  }
}
