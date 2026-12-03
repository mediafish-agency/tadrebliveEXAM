// Copied from ECMS Pro apps/api/src/site/assets.ts (commit 22554e87), changed: no SPA-index fallback; the release layout is apps/web/browser.
/**
 * The web build the site server links:
 *  - `site.css` / `site.js` (Angular global entries of the student web build, emitted unhashed) are hashed at boot and
 *    linked as `/site.css?v=<sha8>`; Caddy serves them (immutable with `?v=`);
 *  - the Rubik woff2 subset each language's page preloads, read from site.css's `./media/…` URLs.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SiteAssetUrls } from '../site-kit/api.js';

/** The web build: WEB_DIST_DIR, else the release layout (`<release>/apps/web/browser`), else the repo's `apps/web/dist/browser`. */
export function resolveWebDist(configured: string | undefined, here = dirname(fileURLToPath(import.meta.url))): string | null {
  const candidates = configured
    ? [resolve(configured)]
    : [resolve(here, '../../../web/browser'), resolve(here, '../../../web/dist/browser')];
  return candidates.find((c) => existsSync(resolve(c, 'site.css'))) ?? null;
}

const sha8 = (buf: Buffer): string => createHash('sha256').update(buf).digest('hex').slice(0, 8);

function read(dir: string | null, file: string): Buffer | null {
  if (!dir) return null;
  try {
    return readFileSync(resolve(dir, file));
  } catch {
    return null;
  }
}

/** The font file a subset uses in site.css (`./media/rubik-arabic-wght-normal-<HASH>.woff2` → `/media/…`). */
export function fontUrl(css: string, subset: 'arabic' | 'latin'): string | null {
  const m = new RegExp(`url\\(["']?\\.?/?(media/rubik-${subset}-wght-normal(?:-[A-Za-z0-9_-]+)?\\.woff2)["']?\\)`).exec(css);
  return m ? `/${m[1]}` : null;
}

export interface WebAssets {
  urls: SiteAssetUrls;
  dir: string | null;
}

export function loadWebAssets(dir: string | null): WebAssets {
  const css = read(dir, 'site.css');
  const js = read(dir, 'site.js');
  const cssText = css?.toString('utf8') ?? '';
  const fonts: SiteAssetUrls['fonts'] = {};
  const ar = fontUrl(cssText, 'arabic');
  const en = fontUrl(cssText, 'latin');
  if (ar) fonts.ar = ar;
  if (en) fonts.en = en;
  return {
    urls: { css: css ? `/site.css?v=${sha8(css)}` : '/site.css', js: js ? `/site.js?v=${sha8(js)}` : '/site.js', fonts },
    dir,
  };
}
