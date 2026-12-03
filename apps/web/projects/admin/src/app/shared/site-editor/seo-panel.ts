// Copied from ECMS Pro apps/web/src/app/shared/site-editor/seo-panel.ts (commit 22554e87), changed: exam's site name in the search preview.
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiSegmented, TuiSwitch } from '@taiga-ui/kit';
import { CMS_LIMITS, SEO_LIMITS, TID, seoTitle, type L, type Lang, type SiteSeo } from '@exam/shared';
import { I18nService } from '../../core/i18n/i18n.service';
import { BilingualText } from './bilingual-text';
import { englishPath } from './links';
import { MediaField } from './media-field';
import { MediaStore, variantFor } from './media-store';

/** Cut a preview text the way a search result does (by characters, with «…»). */
export function clip(text: string, max: number): string {
  const chars = [...text.trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('');
}

/** «ecms.tadreb.live › en › pricing»: the breadcrumb Google shows above the title. */
export function crumbs(origin: string, path: string): string {
  const host = origin.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const parts = path.split('/').filter(Boolean);
  return [host, ...parts].join(' › ');
}

/**
 * The page's `<title>` as the site renders it (site-kit seo.ts documentTitle): its own part — the SEO title, else the
 * page title, nothing for the home page — then the SEO defaults' template when it holds `{{page}}`, else the shared
 * rule «{page} | {site}»; the site name alone when there is no own part.
 */
export function documentTitle(own: string, pageTitle: string, site: string, template: string | null, home: boolean): string {
  const part = own.trim() || (home ? '' : pageTitle.trim());
  if (!part) return site;
  return template?.includes('{{page}}')
    ? template.replace(/\{\{(page|site)\}\}/g, (_, k: string) => (k === 'page' ? part : site))
    : seoTitle(part, site);
}

/**
 * The SEO panel (docs/SAAS-DESIGN.md §1.5, §5.3): the title and description per language with counters (≤ 60 / ≤ 160
 * — publish refuses longer ones; empty = the page title / the site defaults), the previews of a Google result and of
 * the WhatsApp and Facebook cards, the share image (its 1200×630 JPEG variant) and «noindex».
 */
@Component({
  selector: 'ecms-seo-panel',
  imports: [FormsModule, TranslocoPipe, TuiIcon, TuiSegmented, TuiSwitch, BilingualText, MediaField],
  template: `
    <div class="panel">
      <ecms-bilingual-text [label]="'cms.seo.title' | transloco" [value]="seo().title" [max]="limits.titleMax" [hardMax]="limits.titleHardMax"
                           [readonly]="readonly()" path="seo.title" [hint]="'cms.seo.titleHint' | transloco" (valueChange)="patch({ title: $event })" />
      <ecms-bilingual-text kind="textarea" [label]="'cms.seo.description' | transloco" [value]="seo().description" [max]="limits.descriptionMax"
                           [hardMax]="limits.descriptionHardMax" [readonly]="readonly()" path="seo.description" [hint]="'cms.seo.descriptionHint' | transloco"
                           (valueChange)="patch({ description: $event })" />
      <ecms-media-field [label]="'cms.seo.ogImage' | transloco" [value]="ogRef()" [readonly]="readonly()" path="seo.ogImage"
                        [hint]="'cms.seo.ogImageHint' | transloco" (valueChange)="patch({ ogImageMediaId: $event?.mediaId ?? null })" />
      <label class="switch">
        <input tuiSwitch type="checkbox" [disabled]="readonly()" [attr.data-testid]="TID.cms.field('seo.noindex')"
               [ngModel]="seo().noindex" (ngModelChange)="patch({ noindex: !!$event })" />
        <span class="sw-text">{{ 'cms.seo.noindex' | transloco }}<small>{{ 'cms.seo.noindexHint' | transloco }}</small></span>
      </label>

      <div class="previews">
        <div class="pv-head">
          <h3>{{ 'cms.seo.previews' | transloco }}</h3>
          <tui-segmented size="s" [activeItemIndex]="lang() === 'ar' ? 0 : 1" (activeItemIndexChange)="lang.set($event === 0 ? 'ar' : 'en')">
            <button type="button">العربية</button><button type="button">English</button>
          </tui-segmented>
        </div>

        <figure class="google" [attr.dir]="dir()" [attr.lang]="lang()">
          <figcaption>{{ 'cms.seo.google' | transloco }}</figcaption>
          <div class="g-site"><span class="g-fav" aria-hidden="true"></span><span class="g-name">{{ siteName()[lang()] || siteName().ar }}</span></div>
          <bdi dir="ltr" class="g-url">{{ crumb() }}</bdi>
          <p class="g-title">{{ clip(shownTitle(), limits.titleMax) }}</p>
          <p class="g-desc">{{ clip(shownDescription(), limits.descriptionMax) || ('cms.seo.noDescription' | transloco) }}</p>
          @if (seo().noindex) { <p class="g-noindex"><tui-icon icon="@tui.eye-off" />{{ 'cms.seo.hiddenFromSearch' | transloco }}</p> }
        </figure>

        <figure class="card wa" [attr.dir]="dir()" [attr.lang]="lang()">
          <figcaption>{{ 'cms.seo.whatsapp' | transloco }}</figcaption>
          <div class="wa-bubble">
            <div class="wa-card">
              @if (ogSrc()) { <img [src]="ogSrc()" alt="" class="wa-img" /> }
              <div class="wa-text">
                <strong>{{ clip(shownTitle(), 80) }}</strong>
                <span>{{ clip(shownDescription(), 100) }}</span>
                <bdi dir="ltr" class="host">{{ host() }}</bdi>
              </div>
            </div>
            <bdi dir="ltr" class="wa-link">{{ fullUrl() }}</bdi>
          </div>
        </figure>

        <figure class="card fb" [attr.dir]="dir()" [attr.lang]="lang()">
          <figcaption>{{ 'cms.seo.facebook' | transloco }}</figcaption>
          <div class="fb-card">
            <div class="fb-img">@if (ogSrc()) { <img [src]="ogSrc()" alt="" /> } @else { <tui-icon icon="@tui.image" /> }</div>
            <div class="fb-text">
              <bdi dir="ltr" class="fb-host">{{ host().toUpperCase() }}</bdi>
              <strong>{{ clip(shownTitle(), 88) }}</strong>
              <span>{{ clip(shownDescription(), 110) }}</span>
            </div>
          </div>
        </figure>
      </div>
    </div>
  `,
  styles: `
    .panel { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .switch { display: flex; align-items: flex-start; gap: var(--ecms-space-2); cursor: pointer; }
    .sw-text { display: flex; flex-direction: column; gap: 2px; }
    .sw-text small { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .previews { display: flex; flex-direction: column; gap: var(--ecms-space-3); padding-block-start: var(--ecms-space-3); border-block-start: 1px solid var(--ecms-border); }
    .pv-head { display: flex; align-items: center; justify-content: space-between; gap: var(--ecms-space-2); }
    h3 { margin: 0; font: var(--ecms-font-subheading); }
    figure { margin: 0; display: flex; flex-direction: column; gap: 4px; }
    figcaption { font: var(--ecms-font-caption); color: var(--ecms-text-3); }
    .google { padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m); background: #fff; color: #202124; box-shadow: inset 0 0 0 1px var(--ecms-border);
      font-family: Arial, var(--ecms-font); }
    .g-site { display: flex; align-items: center; gap: 8px; font-size: 14px; }
    .g-fav { inline-size: 18px; block-size: 18px; border-radius: 50%; background: #f1f3f4 url('/brand/mark.svg') center / 12px no-repeat; }
    .g-url { display: block; font-size: 12px; color: #4d5156; text-align: start; }
    .g-title { margin: 4px 0 2px; font-size: 18px; line-height: 1.3; color: #1a0dab; }
    .g-desc { margin: 0; font-size: 13px; line-height: 1.55; color: #4d5156; }
    .g-noindex { display: flex; align-items: center; gap: 4px; margin: 6px 0 0; font-size: 12px; color: #b3261e; }
    .wa-bubble { align-self: flex-start; max-inline-size: 320px; padding: 4px; border-radius: 8px; background: #d9fdd3; color: #111b21; box-shadow: 0 1px 0 rgb(0 0 0 / 13%); }
    .wa-card { border-radius: 6px; overflow: hidden; background: #c8efc2; }
    .wa-img { display: block; inline-size: 100%; aspect-ratio: 1200 / 630; object-fit: cover; }
    .wa-text { display: flex; flex-direction: column; gap: 2px; padding: 6px 8px; font-size: 13px; line-height: 1.4; }
    .wa-text span { color: #54656f; }
    .host { font-size: 12px; color: #667781; text-align: start; }
    .wa-link { display: block; padding: 4px 6px 2px; font-size: 13px; color: #027eb5; overflow-wrap: anywhere; text-align: start; }
    .fb-card { max-inline-size: 420px; border: 1px solid #dadde1; background: #f0f2f5; color: #050505; font-family: Helvetica, Arial, var(--ecms-font); }
    .fb-img { aspect-ratio: 1.91 / 1; background: #e4e6eb; display: grid; place-items: center; color: #8a8d91; overflow: hidden; }
    .fb-img img { inline-size: 100%; block-size: 100%; object-fit: cover; }
    .fb-text { display: flex; flex-direction: column; gap: 2px; padding: 8px 12px; font-size: 14px; }
    .fb-text span { color: #65676b; font-size: 13px; }
    .fb-host { font-size: 12px; color: #65676b; text-align: start; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SeoPanel {
  protected readonly TID = TID;
  protected readonly limits = { ...SEO_LIMITS, titleMax: CMS_LIMITS.seoTitleMax, descriptionMax: CMS_LIMITS.seoDescriptionMax };
  readonly seo = input.required<SiteSeo>();
  /** the page title (the SEO title falls back to it) */
  readonly pageTitle = input<L>({ ar: '', en: '' });
  /** the page's Arabic public path ('/', '/pricing') */
  readonly path = input('/');
  /** the site name shown by Google (site-kit context.ts PRODUCT_NAME) */
  readonly siteName = input<L>({ ar: 'تدريب لايف', en: 'tadreb.live' });
  /** the live SEO defaults' `<title>` template (`{{page}}` / `{{site}}`); null = the shared «{page} | {site}» */
  readonly titleTemplate = input<L | null>(null);
  /** the home page: without an SEO title of its own its `<title>` is the site name alone */
  readonly home = input(false);
  /** what the site shows without a description of the page's own (the SEO defaults', a post's summary) */
  readonly fallbackDescription = input<L | null>(null);
  /** the share image the site uses without one of the page's own (the SEO defaults', a blog post's cover) */
  readonly fallbackOgImageId = input<number | null>(null);
  readonly origin = input('https://ecms.tadreb.live');
  readonly readonly = input(false);
  readonly seoChange = output<Partial<SiteSeo>>();

  private readonly i18n = inject(I18nService);
  private readonly media = inject(MediaStore);
  protected readonly clip = clip;
  protected readonly lang = signal<Lang>(this.i18n.lang());
  protected readonly dir = computed(() => (this.lang() === 'ar' ? 'rtl' : 'ltr'));
  protected readonly localPath = computed(() => (this.lang() === 'en' ? englishPath(this.path()) : this.path()));
  protected readonly crumb = computed(() => crumbs(this.origin(), this.localPath()));
  protected readonly host = computed(() => this.origin().replace(/^https?:\/\//, '').replace(/\/$/, ''));
  protected readonly fullUrl = computed(() => `${this.origin().replace(/\/$/, '')}${this.localPath() === '/' ? '' : this.localPath()}`);
  protected readonly shownTitle = computed(() => {
    const lang = this.lang();
    const site = this.siteName()[lang] || this.siteName().ar;
    return documentTitle(this.seo().title[lang], this.pageTitle()[lang] || this.pageTitle().ar, site, this.titleTemplate()?.[lang] ?? null, this.home());
  });
  /** the site's description: the page's own, else the fallback (no other language: the site never mixes them) */
  protected readonly shownDescription = computed(() => this.seo().description[this.lang()].trim() || (this.fallbackDescription()?.[this.lang()] ?? '').trim());
  protected readonly ogRef = computed(() => (this.seo().ogImageMediaId ? { mediaId: this.seo().ogImageMediaId! } : null));
  /** the share image the site uses: the page's own, else the fallback */
  private readonly ogId = computed(() => this.seo().ogImageMediaId ?? this.fallbackOgImageId());
  protected readonly ogSrc = computed(() => {
    const id = this.ogId();
    const m = id ? this.media.byId().get(id) : null;
    return m ? (m.ogVariant?.path ?? variantFor(m, 1200)?.path ?? null) : null;
  });

  constructor() {
    // a fallback image the library's first page does not hold: fetch that one row
    effect(() => {
      const id = this.ogId();
      if (id && !this.media.loading() && !this.media.byId().has(id)) untracked(() => void this.media.ensure(id));
    });
  }

  protected patch(p: Partial<SiteSeo>): void {
    if (!this.readonly()) this.seoChange.emit(p);
  }
}
