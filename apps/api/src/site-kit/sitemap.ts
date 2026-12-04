// Copied from ECMS Pro apps/api/src/site-kit/sitemap.ts (commit 22554e87), changed: pages only (no posts), exam's robots and security.txt, the course and category pages from the catalog.
/**
 * `sitemap.xml`, `robots.txt` and `/.well-known/security.txt` of the public host:
 *  - sitemap: every indexable page, per language, with `lastmod` and `xhtml:link` alternates when both languages are
 *    offered and complete (the same rule as the page's hreflang);
 *  - robots: the `Disallow` list (ROBOTS_DISALLOW) + the sitemap;
 *  - security.txt (RFC 9116): the security contact, `Expires` always ≤ 1 year ahead (computed, so it never goes stale).
 */
import { HREFLANG, ROBOTS_DISALLOW, type Lang } from '@exam/shared';
import { esc } from './html.js';
import { langPath } from './url.js';
import { sitePagePath } from './paths.js';
import { pageComplete } from './seo.js';
import type { SitePageView } from './types.js';

export interface SitemapEntry {
  /** public path per language that is offered and complete */
  paths: Partial<Record<Lang, string>>;
  lastmod: string | null;
}

/**
 * The sitemap entries of the published content. A course page is listed once per course of the catalog (both
 * languages); a CMS page of kind `course` only adds to it (its noindex hides the course page). The category pages
 * (S6): /categories and each category of the tree, both languages, none while the tree is empty.
 */
export function sitemapEntries(input: { pages: readonly SitePageView[]; courses?: readonly { slug: string }[]; categories?: readonly { id: number }[] }): SitemapEntry[] {
  const out: SitemapEntry[] = [];
  const hidden = new Set(input.pages.filter((p) => p.kind === 'course' && p.doc.seo.noindex).map((p) => p.slug));
  for (const c of input.courses ?? []) {
    const path = `/courses/${c.slug}`;
    if (!hidden.has(path.slice(1))) out.push({ paths: { ar: path, en: langPath(path, 'en') }, lastmod: null });
  }
  const cats = input.categories ?? [];
  for (const path of cats.length ? ['/categories', ...cats.map((c) => `/categories/${c.id}`)] : []) {
    out.push({ paths: { ar: path, en: langPath(path, 'en') }, lastmod: null });
  }
  for (const p of input.pages) {
    if (p.doc.seo.noindex || p.kind === 'course') continue;
    const paths: Partial<Record<Lang, string>> = {};
    for (const lang of ['ar', 'en'] as const) {
      const path = sitePagePath(p, lang);
      if (path && p.langs.includes(lang) && pageComplete(p.doc, p.title, lang)) paths[lang] = path;
    }
    if (paths.ar || paths.en) out.push({ paths, lastmod: p.publishedAt });
  }
  return out;
}

/** The sitemap XML (urlset with xhtml alternates). */
export function sitemapXml(origin: string, entries: readonly SitemapEntry[]): string {
  const urls: string[] = [];
  for (const e of entries) {
    const both = e.paths.ar && e.paths.en;
    const alternates = both
      ? `<xhtml:link rel="alternate" hreflang="${HREFLANG.ar}" href="${esc(origin + e.paths.ar)}"/><xhtml:link rel="alternate" hreflang="${HREFLANG.en}" href="${esc(origin + e.paths.en)}"/><xhtml:link rel="alternate" hreflang="${HREFLANG.default}" href="${esc(origin + e.paths.ar)}"/>`
      : '';
    const lastmod = e.lastmod && !Number.isNaN(Date.parse(e.lastmod)) ? `<lastmod>${new Date(e.lastmod).toISOString()}</lastmod>` : '';
    for (const lang of ['ar', 'en'] as const) {
      const path = e.paths[lang];
      if (path) urls.push(`<url><loc>${esc(origin + path)}</loc>${lastmod}${alternates}</url>`);
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>\n`;
}

/** robots.txt of the public host. */
export function robotsTxt(origin: string): string {
  return `User-agent: *\n${ROBOTS_DISALLOW.map((p) => `Disallow: ${p}`).join('\n')}\n\nSitemap: ${origin}/sitemap.xml\n`;
}

/** /.well-known/security.txt (RFC 9116): `Expires` is the first day of the month eleven months ahead. */
export function securityTxt(origin: string, contact: { email: string | null }, now: Date = new Date()): string {
  const expires = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 11, 1));
  const email = contact.email && /^[^@\s]+@[^@\s]+$/.test(contact.email) ? `mailto:${contact.email}` : `${origin}/contact`;
  return [
    `# ${origin.replace(/^https?:\/\//, '')}: reporting a security issue`,
    '# Please report vulnerabilities privately to the contact below, with the steps to reproduce.',
    '# Do not access, change or delete data that is not yours.',
    '# التبليغ عن ثغرة أمنية: راسلنا على العنوان أدناه بالعربية أو الإنجليزية، مع خطوات إعادة المشكلة.',
    `Contact: ${email}`,
    `Expires: ${expires.toISOString()}`,
    'Preferred-Languages: ar, en',
    `Canonical: ${origin}/.well-known/security.txt`,
    '',
  ].join('\n');
}
