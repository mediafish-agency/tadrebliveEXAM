/**
 * The course page's own parts (03 D10, the owner's choice of 2026-12-03): every chosen, published course has a page at
 * /courses/<slug> — this header (category, title, summary, the "from" price, sign in to subscribe) and its JSON-LD
 * Course + Offer. A CMS page of kind `course` at the same address adds its sections under the header (api.ts).
 */
import { html, type SafeHtml } from './html.js';
import { CHROME, t, tHtml } from './i18n.js';
import { plainText } from './jsonld.js';
import { SIGN_IN } from './layout.js';
import { formatNumber, money, numText } from './num.js';
import { button, type RenderCtx } from './context.js';
import type { SiteCourseView } from './types.js';

/** The page's h1 section; on the page hero's paper like an inner page. */
export function courseHeader(ctx: RenderCtx, c: SiteCourseView): SafeHtml {
  const { lang } = ctx;
  ctx.h1 = true;
  const price = c.from
    ? tHtml('priceFrom', lang, { price: c.from.currency_code === 'EGP' ? money(c.from.amount, lang) : html`<bdi dir="ltr">${formatNumber(c.from.amount)} ${c.from.currency_code}</bdi>` })
    : t('pricesAfterLogin', lang);
  return html`<section class="page-hero course-hero" aria-labelledby="page-title"><div class="wrap">${
    c.category ? html`<p class="hero-eyebrow">${numText(c.category)}</p>` : ''}<h1 id="page-title">${numText(c.title)}</h1>${
    c.summary ? html`<p>${numText(c.summary)}</p>` : ''}<p class="course-price">${price}</p><div class="hero-cta">${
    button(ctx, { label: CHROME.courseCta, href: SIGN_IN }, 'primary')}</div></div></section>`;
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
