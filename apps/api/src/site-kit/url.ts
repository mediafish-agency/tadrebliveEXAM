// Copied from ECMS Pro apps/api/src/site-kit/url.ts (commit 22554e87), unchanged.
/**
 * Link targets on the public sites (docs/SAAS-DESIGN.md §5.3 "Security"): every href that reaches a page passes
 * `safeHref()` (the shared allowlist isSafeHref: same-site path, #anchor, https, mailto, tel, wa.me), and same-site paths
 * are localized for the English site (`/pricing` → `/en/pricing`) by `localizeHref()`. Pure functions, unit-tested.
 */
import { SPA_ROOT_PATHS, isSafeHref, isWhatsAppHref, matchesAnyPath, type Lang } from '@exam/shared';

/** The href if the allowlist accepts it, else null (the caller then renders no link). */
export const safeHref = (href: string | null | undefined): string | null => (typeof href === 'string' && isSafeHref(href) ? href : null);

/** Same-site paths that are not pages of the public site (the SPA, the API, files): never given an `/en` prefix. */
const NOT_SITE_PAGES = [...SPA_ROOT_PATHS, '/api', '/api/*', '/files/*', '/media/*', '/brand/*', '/downloads/*', '/__preview/*', '/en', '/en/*'];

/** true for a same-site path that the site renders in both languages ('/', '/pricing', '/blog/x'). */
export function isSitePagePath(path: string): boolean {
  if (!path.startsWith('/') || path.startsWith('//')) return false;
  const p = path.split(/[?#]/)[0] || '/';
  return !matchesAnyPath(NOT_SITE_PAGES, p);
}

/** The public path of a site path in `lang`: '/pricing' → '/en/pricing', '/' → '/en' (Arabic paths are unprefixed). */
export function langPath(path: string, lang: Lang): string {
  if (lang === 'ar') return path;
  const [p = '/', rest = ''] = splitSuffix(path);
  return (p === '/' ? '/en' : `/en${p}`) + rest;
}

/** An allowlisted href with same-site page paths localized; null when the href is not allowed. */
export function localizeHref(href: string | null | undefined, lang: Lang): string | null {
  const safe = safeHref(href);
  if (!safe) return null;
  return isSitePagePath(safe) ? langPath(safe, lang) : safe;
}

/** `rel` for a link: external targets never get the opener (and WhatsApp opens in a new tab). */
export function linkRel(href: string): { rel: string | null; target: string | null } {
  if (href.startsWith('https://')) return { rel: 'noopener', target: isWhatsAppHref(href) ? '_blank' : null };
  return { rel: null, target: null };
}

/** Split '/a/b?x=1#y' into ['/a/b', '?x=1#y']. */
function splitSuffix(path: string): [string, string] {
  const i = path.search(/[?#]/);
  return i < 0 ? [path, ''] : [path.slice(0, i), path.slice(i)];
}

/** Strip an `/en` prefix: '/en/pricing' → { lang: 'en', path: '/pricing' }; '/pricing' → Arabic. */
export function splitLang(path: string): { lang: Lang; path: string } {
  if (path === '/en') return { lang: 'en', path: '/' };
  if (path.startsWith('/en/')) return { lang: 'en', path: path.slice(3) };
  return { lang: 'ar', path };
}

/** `https://wa.me/<digits>?text=…` for the sales WhatsApp (brand.salesWhatsApp: digits only). */
export function whatsAppUrl(digits: string | null | undefined, text?: string): string | null {
  if (!digits || !/^\d{10,15}$/.test(digits)) return null;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}
