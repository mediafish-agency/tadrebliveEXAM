// Copied from ECMS Pro apps/api/src/site-kit/views.ts (commit 22554e87), changed: exam: the built-in 404 / 500 only (no blog, help or /signin).
/**
 * The site's own views (not CMS pages): the built-in 404 / 500 used until the editable system pages are published. Each
 * returns its `<main>` content and its SEO; layout.ts wraps it.
 */
import { html, type SafeHtml } from './html.js';
import { t } from './i18n.js';
import type { SitePageType } from './page-types.js';
import type { HeadSeo } from './seo.js';
import { button, type RenderCtx } from './context.js';

export interface View {
  main: SafeHtml;
  seo: HeadSeo;
  pageType: SitePageType;
  status: number;
  jsonLd?: Record<string, unknown>[];
  /** the other language's path of this view, when it exists there */
  otherLangPath: string | null;
}

export type SiteView = { kind: 'not-found' } | { kind: 'error' };

const seo = (ctx: RenderCtx, title: string): HeadSeo =>
  ({ title, description: '', path: ctx.path, alternates: {}, ogType: 'website', ogImageMediaId: null, noindex: true });

const homeButton = (ctx: RenderCtx, kind: 'primary' | 'secondary') => button(ctx, { label: { ar: t('homePage', 'ar'), en: t('homePage', 'en') }, href: '/' }, kind);

function notFound(ctx: RenderCtx): View {
  const { lang } = ctx;
  const main = html`<section class="page-hero system-page" aria-labelledby="page-title"><div class="wrap"><h1 id="page-title">${t('notFoundTitle', lang)}</h1><p>${t('notFoundBody', lang)}</p><div class="hero-cta">${homeButton(ctx, 'primary')}</div></div></section>`;
  return { main, seo: seo(ctx, t('notFoundTitle', lang)), pageType: 'not-found', status: 404, otherLangPath: null };
}

function serverError(ctx: RenderCtx): View {
  const { lang } = ctx;
  const main = html`<section class="page-hero system-page" aria-labelledby="page-title"><div class="wrap"><h1 id="page-title">${t('errorTitle', lang)}</h1><p>${t('errorBody', lang)}</p><div class="hero-cta"><a class="btn btn-primary btn-l" href="${ctx.path}"><span>${t('retry', lang)}</span></a>${homeButton(ctx, 'secondary')}</div></div></section>`;
  return { main, seo: seo(ctx, t('errorTitle', lang)), pageType: 'error', status: 500, otherLangPath: null };
}

/** Render a view's content (the caller wraps it in the document). */
export function renderView(ctx: RenderCtx, v: SiteView): View {
  return v.kind === 'not-found' ? notFound(ctx) : serverError(ctx);
}
