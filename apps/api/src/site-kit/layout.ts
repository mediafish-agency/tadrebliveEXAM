// Copied from ECMS Pro apps/api/src/site-kit/layout.ts (commit 22554e87), changed: exam (03 D10): exam's default nav and footer, the product name without a mark, no "Powered by"; no consent
// banner, analytics, RUM or form texts until tracking (M6).
/**
 * The document around a page (docs/DESIGN.md §9.3–9.5, §9.11): `<head>` (SEO, the one font preload, the hashed CSS and
 * the deferred site.js), the skip link, the announcement bar (home page only), the sticky header with its `<details>`
 * menu, `<main id="main">`, the footer and the JSON config block site.js reads (no inline script anywhere).
 */
import { SITE_CONFIG_SCRIPT_ID, type CmsNavLink, type L, type Lang, type SiteClientConfig } from '@exam/shared';
import { attrs, html, join, trusted, type SafeHtml } from './html.js';
import { CHROME, t, tl } from './i18n.js';
import { icon, spriteFor } from './icons.js';
import { jsonLdScript, scriptJson } from './jsonld.js';
import { num, numText } from './num.js';
import type { SitePageType } from './page-types.js';
import { headSeo, type HeadSeo } from './seo.js';
import { dirOf, hrefOf, type RenderCtx } from './context.js';
import type { SiteAssetUrls } from './types.js';
import { langPath, linkRel } from './url.js';

const l = (ar: string, en: string): L => ({ ar, en });

/** The student site's login (the SPA, apps/web). */
export const SIGN_IN = '/learn/login';

/** Nav when `cms_globals.nav` was never published. */
const DEFAULT_NAV: CmsNavLink[] = [
  { label: l('من نحن', 'About us'), href: '/about' },
  { label: l('تواصل معنا', 'Contact us'), href: '/contact' },
];

/** Footer columns when `cms_globals.footer` was never published. */
const DEFAULT_FOOTER: { title: L; links: CmsNavLink[] }[] = [
  { title: l('تدريب لايف', 'tadreb.live'), links: DEFAULT_NAV },
  { title: l('حسابك', 'Your account'), links: [{ label: l('دخول', 'Sign in'), href: SIGN_IN }] },
];

export interface DocumentInput {
  ctx: RenderCtx;
  seo: HeadSeo;
  main: SafeHtml;
  /** RUM grouping: one of the closed SITE_PAGE_TYPES (page-types.ts) */
  pageType: SitePageType;
  assets?: SiteAssetUrls;
  /** the other language's public path (the switch is hidden when the page is not offered in it) */
  otherLangPath: string | null;
  /** extra JSON-LD of the page (Organization, BlogPosting …); the blocks' own come from ctx.jsonLd */
  jsonLd?: Record<string, unknown>[];
}

/* ------------------------------------------------------------------ header */

function isCurrent(ctx: RenderCtx, href: string): boolean {
  // an anchor on a page («/#tour», «/#faq») is a place on that page, never the current page itself
  if (href.includes('#')) return false;
  const p = href.split('?')[0] || '/';
  return p === ctx.path || (p !== '/' && p !== '/en' && ctx.path.startsWith(`${p}/`));
}

function navLinks(ctx: RenderCtx, items: readonly CmsNavLink[]): SafeHtml[] {
  return items.flatMap((it) => {
    const label = tl(it.label, ctx.lang);
    const href = hrefOf(ctx, it.href);
    if (!label || !href) return [];
    const { rel, target } = linkRel(href);
    return [html`<a${attrs({ href, rel, target, 'aria-current': isCurrent(ctx, href) ? 'page' : null })}>${numText(label)}</a>`];
  });
}

function langSwitch(ctx: RenderCtx, other: string | null, cls: string): SafeHtml {
  if (!other) return html``;
  const to: Lang = ctx.lang === 'ar' ? 'en' : 'ar';
  return html`<a${attrs({ class: cls || null, href: other, lang: to, hreflang: to, dir: to === 'ar' ? 'rtl' : null })}>${CHROME.langName[to]}</a>`;
}

function brand(ctx: RenderCtx): SafeHtml {
  return html`<a class="brand" href="${langPath('/', ctx.lang)}" aria-label="${t('homeLabel', ctx.lang, { product: ctx.product, tagline: t('tagline', ctx.lang) })}"><span class="brand-text"><span class="brand-name">${ctx.product}</span> <span class="brand-tag">${t('tagline', ctx.lang)}</span></span></a>`;
}

function header(ctx: RenderCtx, other: string | null): SafeHtml {
  const { lang } = ctx;
  const nav = ctx.globals.nav;
  const items = navLinks(ctx, nav?.items?.length ? nav.items : DEFAULT_NAV);
  const children = nav?.items?.flatMap((it) => navLinks(ctx, it.children ?? [])) ?? [];
  const cta = nav?.cta ?? null;
  const ctaLabel = tl(cta?.label, lang);
  const ctaHref = hrefOf(ctx, cta?.href);
  const signin = SIGN_IN;
  const ctaBtn = (cls: string) => (ctaLabel && ctaHref ? html`<a class="${cls}" href="${ctaHref}"><span>${numText(ctaLabel)}</span></a>` : '');
  const signinLink = (cls: string | null) => html`<a${attrs({ class: cls, href: signin })}>${t('signin', lang)}</a>`;
  const menu = html`<details class="menu" data-menu><summary aria-label="${t('menu', lang)}">${icon('menu')}</summary><nav class="menu-panel" aria-label="${t('mainNav', lang)}">${items}${children}${signinLink(null)}${langSwitch(ctx, other, '')}${ctaBtn('btn btn-primary')}</nav></details>`;
  const actions = html`<div class="header-actions">${langSwitch(ctx, other, 'btn btn-quiet btn-s lang-switch')}${signinLink('btn btn-quiet btn-s')}${ctaBtn('btn btn-primary btn-s')}${menu}</div>`;
  return html`<header class="site-header"><div class="wrap">${brand(ctx)}<nav class="main-nav" aria-label="${t('mainNav', lang)}">${items}</nav>${actions}</div></header>`;
}

/* ------------------------------------------------------------------ announcement */

function announcement(ctx: RenderCtx, now: Date): SafeHtml {
  const a = ctx.globals.announcement;
  if (!a?.enabled || ctx.page?.kind !== 'home') return html``;
  if (a.startsAt && Date.parse(a.startsAt) > now.getTime()) return html``;
  if (a.endsAt && Date.parse(a.endsAt) <= now.getTime()) return html``;
  const text = tl(a.text, ctx.lang);
  if (!text) return html``;
  const tag = t('announcementTag', ctx.lang);
  const href = a.link ? hrefOf(ctx, a.link.href) : null;
  const label = a.link ? tl(a.link.label, ctx.lang) : '';
  return html`<div class="announce" role="region" aria-label="${t('announcement', ctx.lang)}"><div class="wrap"><span class="tag" aria-hidden="true">${tag}</span><span><span class="sr-only-desk">${tag}:</span> ${numText(text)}</span>${
    href && label ? html`<a class="link" href="${href}">${numText(label)}</a>` : ''}</div></div>`;
}

/* ------------------------------------------------------------------ footer */

/** Built once (native ICU memory per instance, freed only by a GC: see blocks/data.ts CAIRO_DAY). */
const CAIRO_YEAR = new Intl.DateTimeFormat('en', { timeZone: 'Africa/Cairo', year: 'numeric' });

function footer(ctx: RenderCtx, other: string | null, now: Date): SafeHtml {
  const { lang } = ctx;
  const f = ctx.globals.footer;
  const columns = f?.columns?.length ? f.columns : DEFAULT_FOOTER;
  const cols = columns.map((c, i) => {
    const id = `f-col-${i}`;
    const links = c.links.flatMap((lk) => {
      const label = tl(lk.label, lang);
      const href = hrefOf(ctx, lk.href);
      return label && href ? [html`<li><a href="${href}">${numText(label)}</a></li>`] : [];
    });
    return html`<nav aria-labelledby="${id}"><h2 id="${id}">${tl(c.title, lang)}</h2><ul role="list">${links}</ul></nav>`;
  });
  const social = ctx.globals.social
    ? Object.entries(ctx.globals.social).filter(([, u]) => typeof u === 'string' && u.startsWith('https://')).map(([k, u]) => html`<li><a class="link" href="${u!}" rel="noopener" lang="en" dir="ltr">${k === 'x' ? 'X' : k[0]!.toUpperCase() + k.slice(1)}</a></li>`)
    : [];
  const year = CAIRO_YEAR.format(now);
  const legal = tl(f?.legalLine, lang);
  const copyright = legal ? numText(legal.replace('{{year}}', year)) : html`© ${num(year)} ${ctx.product}. ${lang === 'ar' ? 'جميع الحقوق محفوظة.' : 'All rights reserved.'}`;
  const langLink = other
    ? html`<a${attrs({ class: 'lang', href: other, lang: lang === 'ar' ? 'en' : 'ar', hreflang: lang === 'ar' ? 'en' : 'ar', dir: lang === 'ar' ? null : 'rtl' })}>${icon('languages')}${CHROME.langName[lang === 'ar' ? 'en' : 'ar']}</a>`
    : '';
  return html`<footer class="site-footer"><div class="wrap"><div class="footer-grid"><div class="footer-about">${brand(ctx)}<p>${t('footerAbout', lang)}</p>${
    social.length ? html`<ul class="social" role="list" aria-label="${t('social', lang)}">${social}</ul>` : ''}</div>${cols}</div><div class="footer-bottom"><span>${copyright}</span>${langLink}</div></div></footer>`;
}

/* ------------------------------------------------------------------ the document */

export function renderDocument(d: DocumentInput, now: Date = new Date()): string {
  const { ctx } = d;
  const { lang } = ctx;
  const config: SiteClientConfig = {
    // no analytics or Core Web Vitals until tracking and its consent banner (M6)
    v: 1, lang, hostKind: 'platform', pageType: d.pageType, consent: { version: ctx.globals.consentTexts?.version ?? 1 }, collect: false, rumSample: 0,
    // the editor's frame only: site.js talks to the editor (click-to-select, scroll restore)
    ...(ctx.preview ? { preview: true as const } : {}),
  };
  const body = join([announcement(ctx, now), header(ctx, d.otherLangPath), html`<main id="main">${d.main}</main>`, footer(ctx, d.otherLangPath, now)]);
  const sprite = spriteFor(body.html);
  const assets = d.assets ?? { css: '/site.css', js: '/site.js' };
  const font = assets.fonts?.[lang];
  const head = html`<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">${headSeo(ctx, d.seo)}<meta name="theme-color" content="#F5F4F1"><link rel="icon" href="/favicon.ico" sizes="any">${
    font ? html`<link rel="preload" href="${font}" as="font" type="font/woff2" crossorigin>` : ''}<link rel="stylesheet" href="${assets.css}"><script src="${assets.js}" defer></script>${jsonLdScript([...(d.jsonLd ?? []), ...ctx.jsonLd])}`;
  const data = trusted(`<script type="application/json" id="${SITE_CONFIG_SCRIPT_ID}">${scriptJson(config)}</script>`);
  return `<!doctype html>\n<html lang="${lang}" dir="${dirOf(lang)}"><head>${head.html}</head><body>${sprite.html}<a class="skip-link" href="#main">${t('skip', lang)}</a>${body.html}${data.html}</body></html>`;
}
