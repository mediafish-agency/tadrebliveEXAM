/**
 * The course page's own parts (03 D10, the owner's choice of 2026-12-03): every chosen, published course has a page at
 * /courses/<slug> — this header (category, linked to its category page (S6), title, summary, the "from" price, sign in
 * to subscribe) and its JSON-LD Course + Offer. A CMS page of kind `course` at the same address adds its sections under
 * the header (api.ts). The courses block lists them as cards (courseCard).
 */
import { html, type SafeHtml } from './html.js';
import { CHROME, t, tHtml } from './i18n.js';
import { plainText } from './jsonld.js';
import { SIGN_IN } from './layout.js';
import { formatNumber, money, numText } from './num.js';
import { button, hrefOf, itemHeading, type RenderCtx } from './context.js';
import type { SiteCourseView } from './types.js';
import type { Lang } from '@exam/shared';

/** «يبدأ من 250 ج.م», or «تظهر الأسعار بعد تسجيل الدخول» while the course has no price line. */
function coursePrice(lang: Lang, c: SiteCourseView): SafeHtml | string {
  return c.from
    ? tHtml('priceFrom', lang, { price: c.from.currency_code === 'EGP' ? money(c.from.amount, lang) : html`<bdi dir="ltr">${formatNumber(c.from.amount)} ${c.from.currency_code}</bdi>` })
    : t('pricesAfterLogin', lang);
}

/** The page's h1 section; on the page hero's paper like an inner page. */
export function courseHeader(ctx: RenderCtx, c: SiteCourseView): SafeHtml {
  const { lang } = ctx;
  ctx.h1 = true;
  const price = coursePrice(lang, c);
  return html`<section class="page-hero course-hero" aria-labelledby="page-title"><div class="wrap">${
    c.category ? html`<p class="hero-eyebrow">${
      c.category_id ? html`<a href="${hrefOf(ctx, `/categories/${c.category_id}`)}">${numText(c.category)}</a>` : numText(c.category)}</p>` : ''}<h1 id="page-title">${numText(c.title)}</h1>${
    c.summary ? html`<p>${numText(c.summary)}</p>` : ''}<p class="course-price">${price}</p><div class="hero-cta">${
    button(ctx, { label: CHROME.courseCta, href: SIGN_IN }, 'primary')}</div></div></section>`;
}

/** One card of the courses block: the title links to the course page, and the whole card is its click target (CSS). */
export function courseCard(ctx: RenderCtx, c: SiteCourseView, sectionTitled: boolean): SafeHtml {
  const href = hrefOf(ctx, `/courses/${c.slug}`);
  return html`<article class="group card course-card">${c.category ? html`<p class="course-cat">${numText(c.category)}</p>` : ''}${
    itemHeading(sectionTitled, html`<a href="${href}">${numText(c.title)}</a>`)}${c.summary ? html`<p class="course-summary">${numText(c.summary)}</p>` : ''}<p class="course-price">${
    coursePrice(ctx.lang, c)}</p></article>`;
}

/** schema.org Course with its "from" Offer (none while the price is unknown). */
export function courseJsonLd(ctx: RenderCtx, c: SiteCourseView, description: string): Record<string, unknown> {
  const url = ctx.origin + ctx.path;
  return {
    '@type': 'Course', '@id': `${url}#course`, name: c.title, description: plainText(description || c.title, 600), url,
    inLanguage: ctx.lang === 'ar' ? 'ar-EG' : 'en',
    provider: { '@type': 'Organization', name: ctx.product, url: `${ctx.origin}/` },
    ...(c.from ? {
      offers: { '@type': 'Offer', category: 'Subscription', price: c.from.amount.toFixed(2), priceCurrency: c.from.currency_code, availability: 'https://schema.org/InStock', url },
    } : {}),
  };
}
