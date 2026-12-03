// Copied from ECMS Pro packages/shared/src/site/richtext.ts (commit 22554e87), unchanged.
/**
 * Rich text of the public sites (docs/SAAS-DESIGN.md §5.3 "Security"): blog / help bodies, the `rich-text` block and FAQ
 * answers are Markdown rendered by markdown-it with `html: false` (no raw HTML ever reaches a page), links limited to
 * an allowlist of schemes and images to uploaded files. The same rules guard every link field of the block catalog
 * (blocks.ts) and the nav / footer globals, on save (API, zod) and when rendering (site-kit).
 */

/** markdown-it options used by the renderer and the editor's live preview (identical output). */
export const MARKDOWN_OPTIONS = { html: false, linkify: true, breaks: false, typographer: false } as const;

/** The Markdown editor's toolbar (W2), in order. A callout is a blockquote whose first line is `[!info]` / `[!tip]` / `[!warning]`. */
export const MARKDOWN_TOOLBAR = ['bold', 'h2', 'h3', 'bulletList', 'orderedList', 'quote', 'link', 'image', 'callout'] as const;
export type MarkdownToolbarAction = (typeof MARKDOWN_TOOLBAR)[number];

export const CALLOUT_KINDS = ['info', 'tip', 'warning'] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];
export const CALLOUT_RE = /^\[!(info|tip|warning)\]\s*$/;

/** Absolute URL hosts that are always fine to link to (WhatsApp click-to-chat). */
const WA_HOSTS = new Set(['wa.me', 'api.whatsapp.com']);

/** `https://` + a DNS host (optional port) + an optional path / query / fragment; no credentials, no IP literals in brackets. */
const HTTPS_URL_RE = /^https:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*)(?::\d{1,5})?(?:[/?#][^\s]*)?$/i;

/** The host of an https URL (lowercase), or null. */
function httpsHost(href: string): string | null {
  const m = HTTPS_URL_RE.exec(href);
  return m ? m[1]!.toLowerCase() : null;
}

/**
 * A link target the sites may render: a same-site path ('/pricing', not protocol-relative '//x'), an in-page anchor
 * ('#faq'), `https:` URLs (wa.me included), `mailto:` and `tel:`. Everything else (javascript:, data:, http:, vbscript:,
 * relative 'foo', control characters) is refused.
 */
export function isSafeHref(href: string | null | undefined): boolean {
  if (typeof href !== 'string') return false;
  const h = href.trim();
  if (!h || h.length > 2000 || h !== href || /[\u0000-\u001f\u007f\s\\]/.test(h)) return false;
  if (h.startsWith('#')) return /^#[A-Za-z][\w-]{0,60}$/.test(h);
  if (h.startsWith('/')) return !h.startsWith('//');
  if (/^mailto:[^@\s]+@[^@\s]+$/i.test(h)) return true;
  if (/^tel:\+?[\d-]{3,20}$/i.test(h)) return true;
  return httpsHost(h) !== null;
}

/** true for a WhatsApp click-to-chat link (rendered with rel="noopener" and the WhatsApp icon). */
export function isWhatsAppHref(href: string): boolean {
  const host = httpsHost(href);
  return host !== null && WA_HOSTS.has(host);
}

/** Images in Markdown may only be uploaded files (`/files/…`, no traversal, no query). */
export function isAllowedImageSrc(src: string | null | undefined): boolean {
  return typeof src === 'string' && /^\/files\/[A-Za-z0-9/_.-]{1,300}$/.test(src) && !src.includes('..');
}
