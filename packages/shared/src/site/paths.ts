// Copied from ECMS Pro packages/shared/src/site/paths.ts (commit 22554e87), changed: exam.tadreb.live's routes (03 §3) instead of ECMS's platform and center lists.
/**
 * Which process answers a path (docs/SAAS-DESIGN.md §1.2, §8.3). Caddy (deploy/caddy/*.caddy, I1) routes with these
 * lists; contract tests keep the Caddy snippets, the SPA's top-level routes (app.routes.ts) and ecms-site in step.
 *
 * Pattern syntax (Caddy's): '/x' = exactly /x · '/x/*' = anything under /x/ · '/x*' = anything starting with /x.
 */

/** The student SPA (Caddy serves apps/web/browser there). */
export const SPA_ROOT_PATHS = ['/learn', '/learn/*'] as const;

/**
 * Paths no CMS page may take on exam.tadreb.live: other processes' (BFF, uploaded files, the web build's fonts, preview,
 * the site server's internal routes) and the site server's own (course pages, category pages, English prefix, robots,
 * sitemap). Every other path is the site server's: a page, or its 404 page.
 */
export const RESERVED_SITE_PATHS = [
  '/api', '/api/*', '/files/*', '/media/*', '/courses/*', '/categories', '/categories/*', '/en', '/en/*', '/__site/*', '/__preview/*', '/robots.txt', '/sitemap.xml',
  '/.well-known/*',
] as const;

/** Renderer-internal endpoints: Caddy answers 404 on every host; ecms-site accepts them only from loopback with the site key. */
export const SITE_INTERNAL_PREFIX = '/__site/';
export const SITE_INTERNAL_PATHS = { purge: '/__site/purge', health: '/__site/health' } as const;

/** Draft preview (API, stateless HMAC token; sandboxed, noindex). */
export const PREVIEW_PREFIX = '/__preview/';
export const previewPath = (token: string): string => `${PREVIEW_PREFIX}${encodeURIComponent(token)}`;

/** true when `path` (no query) matches the Caddy-style `pattern`. */
export function matchesPathPattern(pattern: string, path: string): boolean {
  if (pattern.endsWith('/*')) return path.startsWith(pattern.slice(0, -1));
  if (pattern.endsWith('*')) return path.startsWith(pattern.slice(0, -1));
  return path === pattern;
}

export const matchesAnyPath = (patterns: readonly string[], path: string): boolean => patterns.some((p) => matchesPathPattern(p, path));
