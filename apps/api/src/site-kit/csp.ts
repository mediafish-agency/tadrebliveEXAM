// Copied from ECMS Pro apps/api/src/site-kit/csp.ts (commit 22554e87), unchanged.
/**
 * Content-Security-Policy of the public sites (docs/SAAS-DESIGN.md §1.6, §1.4 item 7). Nonce-free: pages have no inline
 * script (configuration and JSON-LD are data blocks), so one rendering serves every visitor and caches.
 *  - `site`: the §1.6 policy, exactly; `frame-src` is added only on a page that holds a video or a map facade (the
 *    frame loads on click), `form-action` gains the center hosts only on `/signin` (its answer redirects there), and
 *    `img-src` stays `'self' data:` (posters and map placeholders are self-hosted);
 *  - `preview`: an opaque-origin sandbox the editor (same origin) may frame.
 */
export type SiteCspMode = 'site' | 'preview';

export interface CspNeeds {
  /** the page has a YouTube facade (youtube-nocookie.com) */
  video?: boolean;
  /** the page has a map facade (google.com/maps embed; center sites, Phase 3) */
  map?: boolean;
  /**
   * a host-source the page's form may be redirected to (`/signin`: its GET answers 302 to the center's own
   * `https://<slug>.<base>/admin/login`, and browsers enforce `form-action` on a form's redirects too)
   */
  formRedirect?: string;
}

const SITE_DIRECTIVES = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'",
  "connect-src 'self'", "form-action 'self'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'", 'upgrade-insecure-requests',
] as const;

export const PREVIEW_CSP = "sandbox allow-scripts allow-popups; frame-ancestors 'self'";

/** The frame origins a facade may open. */
export const FRAME_ORIGINS = { video: 'https://www.youtube-nocookie.com', map: 'https://www.google.com' } as const;

export function buildCsp(mode: SiteCspMode, needs: CspNeeds = {}): string {
  if (mode === 'preview') return PREVIEW_CSP;
  const frames: string[] = [];
  if (needs.video) frames.push(FRAME_ORIGINS.video);
  if (needs.map) frames.push(FRAME_ORIGINS.map);
  const directives: string[] = [...SITE_DIRECTIVES];
  if (needs.formRedirect) directives[directives.indexOf("form-action 'self'")] = `form-action 'self' ${needs.formRedirect}`;
  if (frames.length) directives.splice(directives.indexOf("frame-ancestors 'none'"), 0, `frame-src ${frames.join(' ')}`);
  return directives.join('; ');
}
