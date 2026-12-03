// Copied from ECMS Pro apps/api/src/site-kit/jsonld.ts (commit 22554e87), changed: exam: Organization, WebSite and FAQPage only.
/**
 * Structured data of the public site: Organization and WebSite (home), FAQPage (the faq block). Emitted as JSON data blocks
 * (`<script type="application/ld+json">`, not executed: CSP-clean) with `<`, `>`, `&` and the line separators escaped,
 * so no text can close the element.
 */
import { isSafeHref, type SocialGlobal } from '@exam/shared';
import { trusted, type SafeHtml } from './html.js';
import type { RenderCtx } from './context.js';

type Json = Record<string, unknown>;

/** JSON safe inside a `<script>` element. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/** One `application/ld+json` block holding every object of the page (a `@graph`). */
export function jsonLdScript(objects: readonly Json[]): SafeHtml {
  if (!objects.length) return trusted('');
  return trusted(`<script type="application/ld+json">${scriptJson({ '@context': 'https://schema.org', '@graph': objects })}</script>`);
}

/**
 * Markdown → plain text for an answer or a description (no markup in JSON-LD). `max` bounds the input read (a
 * description needs its first 200 characters, not a 100 000-character body) and the quantifiers are bounded, so no
 * input makes it quadratic.
 */
export function plainText(md: string, max = 4000): string {
  return md.slice(0, max)
    .replace(/```[\s\S]*?```/g, ' ').replace(/!\[([^\]\n]{0,500})\]\([^)\n]{0,2000}\)/g, '$1').replace(/\[([^\]\n]{0,500})\]\([^)\n]{0,2000}\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s*/gm, '').replace(/[*_`|]+/g, '').replace(/\[!(info|tip|warning)\]/g, '')
    .replace(/\s+/g, ' ').trim();
}

const socialUrls = (social: SocialGlobal | null): string[] =>
  social ? Object.values(social).filter((u): u is string => typeof u === 'string' && u.startsWith('https://') && isSafeHref(u)) : [];

export function organization(ctx: RenderCtx): Json {
  const c = ctx.globals.contact;
  const sameAs = socialUrls(ctx.globals.social);
  const email = c?.email ?? null;
  const phone = c?.phones?.[0] ?? null;
  return {
    '@type': 'Organization', '@id': `${ctx.origin}/#org`, name: ctx.product, url: `${ctx.origin}/`,
    ...(sameAs.length ? { sameAs } : {}),
    ...(email || phone ? { contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', areaServed: 'EG', availableLanguage: ['ar', 'en'], ...(email ? { email } : {}), ...(phone ? { telephone: phone } : {}) } } : {}),
  };
}

export function website(ctx: RenderCtx): Json {
  return { '@type': 'WebSite', '@id': `${ctx.origin}/#website`, name: ctx.product, url: `${ctx.origin}/`, inLanguage: ctx.lang === 'ar' ? 'ar-EG' : 'en', publisher: { '@id': `${ctx.origin}/#org` } };
}

export function faqJsonLd(items: readonly { q: string; a: string }[]): Json {
  return {
    '@type': 'FAQPage',
    mainEntity: items.map((it) => ({ '@type': 'Question', name: it.q, acceptedAnswer: { '@type': 'Answer', text: plainText(it.a) } })),
  };
}
