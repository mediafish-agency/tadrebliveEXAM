// Copied from ECMS Pro apps/api/src/site-kit/api.ts (commit 22554e87), changed: exam (03 D10): no plans, settings, posts or campaign keys; the site key is cms/site-key.ts; renderCoursePage(); the courses for the courses block; renderCategoryPage() (S6).
/**
 * The site-kit SEAM: the only entry points of the public-site renderer. The site server (apps/api/src/site) renders
 * published pages with renderPlatformPage(), the course and category pages with renderCoursePage() and
 * renderCategoryPage(), and the built-in 404 / 500 with renderPlatformView(); the draft preview renders the draft with
 * renderPreviewDocument(). The same input renders the same HTML in both, so the preview matches production. Pure,
 * like the rest of site-kit: no Nest, no DB, no env, no I/O — the caller loads the data (the site server: published
 * rows; the preview: the draft) and passes it in.
 */
import type { Lang } from '@exam/shared';
import { composeSections, pageHeroFor } from './blocks/index.js';
import { categoryMain } from './category.js';
import { PRODUCT_NAME, type RenderCtx } from './context.js';
import { courseHeader, courseJsonLd } from './course.js';
import { buildCsp, type SiteCspMode } from './csp.js';
import { html } from './html.js';
import { t, tl } from './i18n.js';
import { organization, website } from './jsonld.js';
import { renderDocument } from './layout.js';
import { PAGE_KIND_TYPES } from './page-types.js';
import { sitePagePath } from './paths.js';
import { pageComplete, type HeadSeo } from './seo.js';
import type { SiteAssetUrls, SiteCategoryView, SiteCourseView, SiteGlobalsView, SiteMediaView, SitePageView } from './types.js';
import { langPath } from './url.js';
import { renderView, type SiteView } from './views.js';

export type { SiteCspMode } from './csp.js';
export type { SiteAssetUrls, SiteCategoryView, SiteCourseView, SiteGlobalsView, SiteMediaView, SitePageView } from './types.js';
export type { SiteView } from './views.js';
/** The public path of a CMS page (the preview's `path`). */
export { sitePagePath } from './paths.js';
/** The closed list of page types in the config block. */
export { SITE_PAGE_TYPES, isSitePageType, type SitePageType } from './page-types.js';

/* ------------------------------------------------------------------ inputs */

interface SiteRenderBase {
  lang: Lang;
  /**
   * the public path rendered, without the query ('/', '/en/pricing'): canonical, hreflang and the active nav item derive
   * from it (the preview passes the page's public path, never /__preview/…)
   */
  path: string;
  /** the allowlisted query keys the page reads; never the tracking keys */
  query?: Readonly<Record<string, string>>;
  /** the site origin for canonical, OG and JSON-LD URLs (`https://exam.tadreb.live`) */
  origin: string;
  page: SitePageView;
  globals: SiteGlobalsView;
  /** every media row the page and the globals reference, by id (a missing id renders nothing) */
  media: ReadonlyMap<number, SiteMediaView>;
  /** the chosen courses in `lang` (the BFF's catalog) for the courses block; omitted = none (the block is left out live) */
  courses?: readonly SiteCourseView[];
  /** omitted = `/site.css` and `/site.js` without a version (the preview: no-store, so nothing caches them stale) */
  assets?: SiteAssetUrls;
}

/** The site server: a published page. */
export interface PlatformRenderInput extends SiteRenderBase {
  preview: false;
  csp: 'site';
}

/** The draft preview: a page draft inside the editor's sandboxed iframe. */
export interface PreviewRenderInput extends SiteRenderBase {
  preview: true;
  csp: 'preview';
}

/**
 * A course page (/courses/<slug>, live or previewed): the course from the BFF's catalog, and the CMS page of kind
 * `course` at that address when there is one (its sections under the course header, its SEO texts first).
 */
export type CourseRenderInput = (Omit<PlatformRenderInput, 'page'> | Omit<PreviewRenderInput, 'page'>) & { course: SiteCourseView; page: SitePageView | null };

/** A category page (/categories, /categories/<id>, S6): the BFF's category tree, and the category shown (null = the root). */
export type CategoryRenderInput = Omit<PlatformRenderInput, 'page'> & { categories: readonly SiteCategoryView[]; category: SiteCategoryView | null };

/** The site server: one of the site's own views (the built-in 404 / 500). */
export interface PlatformViewRenderInput extends Omit<SiteRenderBase, 'page'> {
  view: SiteView;
  preview: false;
  csp: 'site';
}

/* ------------------------------------------------------------------ output */

/**
 * A complete response: the caller writes `status`, every header and `html` as they are, adding only its own headers
 * (the site server: X-ECMS-Renderer, ETag; the preview: nothing).
 */
export interface RenderResult {
  status: number;
  headers: Record<string, string>;
  html: string;
  /** sections left out of a live page (invalid, hidden or failed to render): the site server logs the failures */
  skipped?: { id: string; reason: 'invalid' | 'hidden' | 'error'; error?: unknown }[];
}

/* ------------------------------------------------------------------ entry points */

/** Render a published platform page (404 / 500 system pages answer their status). */
export function renderPlatformPage(input: PlatformRenderInput): RenderResult {
  return renderPage(input);
}

/** Render a page draft for the editor's preview: always 200, never indexed, never cached, sandboxed. */
export function renderPreviewDocument(input: PreviewRenderInput): RenderResult {
  return renderPage(input);
}

/** Render a course page: always offered in both languages (the catalog has every chosen course in both). */
export function renderCoursePage(input: CourseRenderInput): RenderResult {
  const { course: c, page, lang } = input;
  const ctx = contextOf(input, page);
  const header = courseHeader(ctx, c);
  // the header is the h1: a hero among the sections renders as an h2
  const composed = page ? composeSections(page.doc.sections, ctx, () => html``) : { html: html``, skipped: [] };
  const path = `/courses/${c.slug}`;
  const other: Lang = lang === 'ar' ? 'en' : 'ar';
  const noindex = page?.doc.seo.noindex ?? false;
  const description = tl(page?.doc.seo.description, lang) || c.summary;
  const seo: HeadSeo = {
    title: tl(page?.doc.seo.title, lang) || c.title, description, path: input.path, alternates: { ar: langPath(path, 'ar'), en: langPath(path, 'en') },
    ogType: 'website', ogImageMediaId: page?.doc.seo.ogImageMediaId ?? null, noindex,
  };
  const doc = renderDocument({
    ctx, seo, main: html`${header}${composed.html}`, pageType: 'course', assets: input.assets, otherLangPath: langPath(path, other), jsonLd: [courseJsonLd(ctx, c, description)],
  });
  return finish(input, ctx, doc, 200, noindex, composed.skipped);
}

/** Render a category page: offered in both languages, as the course pages (the tree is the same in both). */
export function renderCategoryPage(input: CategoryRenderInput): RenderResult {
  const { category: c, lang } = input;
  const ctx = contextOf(input, null);
  const path = c ? `/categories/${c.id}` : '/categories';
  const other: Lang = lang === 'ar' ? 'en' : 'ar';
  const seo: HeadSeo = {
    title: c?.name ?? t('categories', lang), description: c?.description ?? '', path: input.path, alternates: { ar: langPath(path, 'ar'), en: langPath(path, 'en') },
    ogType: 'website', ogImageMediaId: null, noindex: false,
  };
  const doc = renderDocument({ ctx, seo, main: categoryMain(ctx, input.categories, c), pageType: 'page', assets: input.assets, otherLangPath: langPath(path, other) });
  return finish(input, ctx, doc, 200, false, []);
}

/** Render one of the site's own views (the built-in 404 / 500). */
export function renderPlatformView(input: PlatformViewRenderInput): RenderResult {
  const ctx = contextOf(input, null);
  const v = renderView(ctx, input.view);
  const html = renderDocument({ ctx, seo: v.seo, main: v.main, pageType: v.pageType, assets: input.assets, otherLangPath: v.otherLangPath, jsonLd: v.jsonLd });
  const headers = liveHeaders(ctx, v.seo.noindex);
  return { status: v.status, headers, html };
}

/* ------------------------------------------------------------------ the page */

const BASE_HEADERS = { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff' } as const;

function contextOf(input: Omit<SiteRenderBase, 'page'> & { preview: boolean }, page: SitePageView | null): RenderCtx {
  return {
    lang: input.lang, preview: input.preview, origin: input.origin.replace(/\/+$/, ''), path: input.path, query: input.query ?? {}, page,
    globals: input.globals, media: input.media, courses: input.courses ?? [], product: PRODUCT_NAME[input.lang], needs: {}, h1: false, jsonLd: [],
  };
}

function liveHeaders(ctx: RenderCtx, noindex: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    ...BASE_HEADERS, 'Content-Security-Policy': buildCsp('site', ctx.needs), 'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cache-Control': 'public, max-age=0, must-revalidate',
  };
  if (noindex) headers['X-Robots-Tag'] = 'noindex';
  return headers;
}

function renderPage(input: PlatformRenderInput | PreviewRenderInput): RenderResult {
  const { page, lang } = input;
  const ctx = contextOf(input, page);
  const title = tl(page.title, lang) || page.slug;
  const composed = composeSections(page.doc.sections, ctx, () => pageHeroFor(title));
  const system = page.kind === 'system_404' || page.kind === 'system_500';

  // a language is offered when the page lists it AND it is complete (hreflang, the language switch)
  const offered = (l: Lang) => page.langs.includes(l) && pageComplete(page.doc, page.title, l);
  const pathIn = (l: Lang) => sitePagePath(page, l);
  const alternates: Partial<Record<Lang, string>> = {};
  if (!system && offered('ar') && offered('en')) {
    const ar = pathIn('ar');
    const en = pathIn('en');
    if (ar && en) Object.assign(alternates, { ar, en });
  }
  const other: Lang = lang === 'ar' ? 'en' : 'ar';
  const otherLangPath = !system && offered(other) ? pathIn(other) : null;
  const noindex = page.doc.seo.noindex || system;
  const seo: HeadSeo = {
    title: tl(page.doc.seo.title, lang) || (page.kind === 'home' ? '' : title), description: tl(page.doc.seo.description, lang), path: input.path, alternates,
    ogType: 'website', ogImageMediaId: page.doc.seo.ogImageMediaId, noindex,
  };

  const jsonLd = page.kind === 'home' ? [organization(ctx), website(ctx)] : [];
  const doc = renderDocument({ ctx, seo, main: composed.html, pageType: PAGE_KIND_TYPES[page.kind], assets: input.assets, otherLangPath, jsonLd });
  const status = page.kind === 'system_404' ? 404 : page.kind === 'system_500' ? 500 : 200;
  return finish(input, ctx, doc, status, noindex, composed.skipped);
}

/** The headers of a rendered document: the preview's (sandboxed, never cached, always 200) or the live site's. */
function finish(input: { preview: boolean }, ctx: RenderCtx, html: string, status: number, noindex: boolean, skipped: RenderResult['skipped']): RenderResult {
  if (input.preview) {
    const headers: Record<string, string> = {
      ...BASE_HEADERS, 'Content-Security-Policy': buildCsp('preview'), 'X-Frame-Options': 'SAMEORIGIN', 'X-Robots-Tag': 'noindex',
      // the token is in the URL: never send it to anyone in a Referer
      'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
    };
    return { status: 200, headers, html, skipped };
  }
  return { status, headers: liveHeaders(ctx, noindex), html, skipped };
}

