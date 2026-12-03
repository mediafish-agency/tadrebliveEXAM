// Copied from ECMS Pro apps/api/src/site-kit/seo.ts (commit 22554e87), unchanged.
/**
 * The `<head>` SEO of a page (docs/SAAS-DESIGN.md §1.5): `<title>` and description per language, `rel=canonical` (the
 * public path, never the query), `hreflang` ar-EG / en / x-default ONLY when both languages are offered and complete,
 * Open Graph and Twitter cards with the 1200×630 JPEG variant, the allowlisted verification tags, noindex.
 */
import { HREFLANG, OG_IMAGE, VERIFICATION_META_NAMES, VERIFICATION_VALUE_RE, missingRequired, parseSection, seoTitle, type Lang, type SitePageDoc } from '@exam/shared';
import { attrs, html, join, type SafeHtml } from './html.js';
import { fill, tl } from './i18n.js';
import { ogImage, type RenderCtx } from './context.js';

export interface HeadSeo {
  /** the page's own title ('' = the site name alone) */
  title: string;
  description: string;
  /** public path of this page in this language, without the query */
  path: string;
  /** public paths of the language versions: only those offered AND complete; both or none are emitted */
  alternates: Partial<Record<Lang, string>>;
  ogType: 'website' | 'article';
  ogImageMediaId: number | null;
  noindex: boolean;
}

/**
 * `<title>`: the page's own part + the site, by the shared rule (seoTitle(): «{page} | {site}», the copy deck's counts and
 * the CMS counter use it), or the SEO defaults' template when it holds `{{page}}`; the site name alone for an empty part.
 */
export function documentTitle(ctx: RenderCtx, page: string): string {
  const p = page.trim();
  if (!p) return ctx.product;
  const template = tl(ctx.globals.seoDefaults?.titleTemplate, ctx.lang);
  return template.includes('{{page}}') ? fill(template, { page: p, site: ctx.product }) : seoTitle(p, ctx.product);
}

/** true when the page's sections are complete in `lang` (every visible section passes, the title is set). */
export function pageComplete(doc: SitePageDoc, title: { ar: string; en: string }, lang: Lang): boolean {
  if (!title[lang]?.trim()) return false;
  return doc.sections.every((raw) => {
    const r = parseSection(raw);
    return !r.success || missingRequired(r.data, lang).length === 0;
  });
}

export function headSeo(ctx: RenderCtx, s: HeadSeo): SafeHtml {
  const { lang, origin } = ctx;
  const title = documentTitle(ctx, s.title);
  const description = s.description || tl(ctx.globals.seoDefaults?.description, lang);
  const canonical = origin + s.path;
  const alt = s.alternates.ar && s.alternates.en
    ? join([
      html`<link rel="alternate" hreflang="${HREFLANG.ar}" href="${origin + s.alternates.ar}">`,
      html`<link rel="alternate" hreflang="${HREFLANG.en}" href="${origin + s.alternates.en}">`,
      html`<link rel="alternate" hreflang="${HREFLANG.default}" href="${origin + s.alternates.ar}">`,
    ])
    : '';
  const og = ogImage(ctx, s.ogImageMediaId) ?? ogImage(ctx, ctx.globals.seoDefaults?.ogImageMediaId);
  const ogTags = join([
    html`<meta property="og:type" content="${s.ogType}">`,
    html`<meta property="og:site_name" content="${ctx.product}">`,
    html`<meta property="og:title" content="${title}">`,
    description ? html`<meta property="og:description" content="${description}">` : '',
    html`<meta property="og:url" content="${canonical}">`,
    html`<meta property="og:locale" content="${lang === 'ar' ? 'ar_EG' : 'en_US'}">`,
    og ? html`<meta property="og:image" content="${origin + og.path}"><meta property="og:image:type" content="${OG_IMAGE.mime}"><meta property="og:image:width" content="${og.width}"><meta property="og:image:height" content="${og.height}">` : '',
    html`<meta name="twitter:card" content="${og ? 'summary_large_image' : 'summary'}">`,
    html`<meta name="twitter:title" content="${title}">`,
    description ? html`<meta name="twitter:description" content="${description}">` : '',
    og ? html`<meta name="twitter:image" content="${origin + og.path}">` : '',
  ]);
  const verification = Object.entries(ctx.globals.seoDefaults?.verification ?? {})
    .filter(([name, value]) => (VERIFICATION_META_NAMES as readonly string[]).includes(name) && VERIFICATION_VALUE_RE.test(value))
    .map(([name, value]) => html`<meta${attrs({ name, content: value })}>`);
  const robots = s.noindex || ctx.preview ? html`<meta name="robots" content="noindex">` : '';
  return html`<title>${title}</title>${description ? html`<meta name="description" content="${description}">` : ''}${robots}<link rel="canonical" href="${canonical}">${alt}${ogTags}${verification}`;
}
