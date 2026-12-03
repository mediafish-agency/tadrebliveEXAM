// Copied from ECMS Pro apps/api/src/site-kit/context.ts (commit 22554e87), changed: no plans, settings or posts; a link is never rewritten by a signup mode; the chosen courses; an empty lead writes no <p>.
/**
 * The render context of one page, and the helpers every block shares: the band a section sits on, the section head
 * (the chevron title), buttons from CMS links (localized, allowlisted), images
 * from uploaded media (srcset / sizes / intrinsic size / lazy).
 */
import { isAllowedImageSrc, type L, type Lang, type SiteLink, type SiteMediaRef } from '@exam/shared';
import type { CspNeeds } from './csp.js';
import { attrs, html, isSafeHtml, type HtmlValue, type SafeHtml } from './html.js';
import { tl } from './i18n.js';
import { numText } from './num.js';
import type { SiteCourseView, SiteGlobalsView, SiteMediaView, SitePageView } from './types.js';
import { linkRel, localizeHref } from './url.js';

/** The bands of §9.3: white and paper alternate, at most two ink bands per page. */
export type Band = 'white' | 'paper' | 'ink';

export interface RenderCtx {
  lang: Lang;
  preview: boolean;
  origin: string;
  /** the public path rendered (no query) */
  path: string;
  query: Readonly<Record<string, string>>;
  page: SitePageView | null;
  globals: SiteGlobalsView;
  media: ReadonlyMap<number, SiteMediaView>;
  /** the chosen, published courses in this language, in the admin's order (the courses block); empty without the catalog */
  courses: readonly SiteCourseView[];
  /** the product name in this language (PRODUCT_NAME) */
  product: string;
  /** what the CSP must allow (set by the blocks while rendering) */
  needs: CspNeeds;
  /** the page's h1 is out (the first hero); later titles are h2 */
  h1: boolean;
  /** JSON-LD objects the blocks contribute (FAQPage …) */
  jsonLd: Record<string, unknown>[];
}

/** The site's name (the SPA's `app.name`, apps/web/public/i18n). */
export const PRODUCT_NAME: L = { ar: 'تدريب لايف', en: 'tadreb.live' };

export const dirOf = (lang: Lang): 'rtl' | 'ltr' => (lang === 'ar' ? 'rtl' : 'ltr');

/* ------------------------------------------------------------------ sections */

export interface SectionOpts {
  /** extra classes (the block's own: 'hero', 'trust', 'cta-band' …) */
  cls?: string | null;
  band?: Band | null;
  /** the id of the heading that labels the section; else `label` */
  labelledBy?: string | null;
  label?: string | null;
  spacing?: 's' | 'm' | 'l';
}

/** The opening `<section>` of a block: anchor id, `data-section-id` (preview click-to-select), band and label. */
export function sectionOpen(id: string, anchor: string | null | undefined, o: SectionOpts): SafeHtml {
  const classes = [o.band ? `band band-${o.band}` : null, o.cls, o.spacing === 's' ? 'band-tight' : o.spacing === 'l' ? 'band-loose' : null].filter(Boolean).join(' ');
  return html`<section${attrs({ id: anchor ?? null, class: classes || null, 'data-section-id': id, 'aria-labelledby': o.labelledBy ?? null, 'aria-label': o.labelledBy ? null : o.label || null })}>`;
}

/** The id of a section's heading. */
export const titleId = (sectionId: string): string => `t-${sectionId}`;

/** The chevron title + lead of a section (nothing when both are empty). */
export function sectionHead(sectionId: string, title: string, lead: HtmlValue, o: { center?: boolean; level?: 'h1' | 'h2' } = {}): SafeHtml {
  // numText('') is an empty SafeHtml, an object: truthy, yet nothing to show
  if (isSafeHtml(lead) && !lead.html) lead = '';
  if (!title && !lead) return html``;
  const id = titleId(sectionId);
  const h = title
    ? (o.level === 'h1'
      ? html`<h1 id="${id}" class="signal-title"><span class="chev" aria-hidden="true"></span>${numText(title)}</h1>`
      : html`<h2 id="${id}" class="signal-title"><span class="chev" aria-hidden="true"></span>${numText(title)}</h2>`)
    : '';
  return html`<div class="section-head${o.center ? ' center' : ''}">${h}${lead ? html`<p>${lead}</p>` : ''}</div>`;
}

/**
 * An item's heading (a tile, a row, a step, a tour panel): h3 under the section's h2, or h2 when the section has no
 * title, so the outline never skips a level after the page's h1.
 */
export function itemHeading(sectionTitled: boolean, content: HtmlValue): SafeHtml {
  return sectionTitled ? html`<h3>${content}</h3>` : html`<h2>${content}</h2>`;
}

/* ------------------------------------------------------------------ links and buttons */

/** The href of a CMS link on this page: allowlisted, localized; null when the link must not render. */
export function hrefOf(ctx: RenderCtx, href: string | null | undefined): string | null {
  return href ? localizeHref(href, ctx.lang) : null;
}

/** A `.btn` from a CMS link (label in `ctx.lang`); nothing when the label is empty or the target is refused. */
export function button(ctx: RenderCtx, link: SiteLink | { label: L; href: string } | null | undefined, kind: 'primary' | 'secondary' | 'quiet', size: '' | 'l' | 's' = 'l'): SafeHtml {
  if (!link) return html``;
  const label = tl(link.label, ctx.lang);
  const href = hrefOf(ctx, link.href);
  if (!label || !href) return html``;
  const { rel, target } = linkRel(href);
  // the label is ONE inline run (a <bdi> must never be a flex item, §9.10)
  return html`<a${attrs({ class: `btn btn-${kind}${size ? ` btn-${size}` : ''}`, href, rel, target })}><span>${numText(label)}</span></a>`;
}

/** A primary + secondary pair; the secondary is dropped when both go to the same page. */
export function buttonPair(ctx: RenderCtx, primary: SiteLink | null | undefined, secondary: SiteLink | null | undefined, size: '' | 'l' | 's' = 'l'): SafeHtml[] {
  const p = button(ctx, primary, 'primary', size);
  const same = primary && secondary && hrefOf(ctx, primary.href) === hrefOf(ctx, secondary.href);
  return [p, same ? html`` : button(ctx, secondary, 'secondary', size)];
}

/** An inline `.link` (ink, underlined); `text` before it stays plain when the label holds a question («لم تجد إجابتك؟ تواصل معنا»). */
export function inlineLink(ctx: RenderCtx, link: SiteLink | null | undefined): SafeHtml {
  if (!link) return html``;
  const label = tl(link.label, ctx.lang);
  const href = hrefOf(ctx, link.href);
  if (!label || !href) return html``;
  const { rel, target } = linkRel(href);
  const q = /^(.*[؟?])\s+(\S.*)$/.exec(label);
  const a = (text: string) => html`<a${attrs({ class: 'link', href, rel, target })}>${numText(text)}</a>`;
  return q ? html`${numText(q[1]!)} ${a(q[2]!)}` : a(label);
}

/* ------------------------------------------------------------------ media */

export interface ImageOpts {
  /** `sizes` attribute (CSS widths the image is shown at) */
  sizes?: string;
  /** above the fold: eager + fetchpriority=high (the hero) */
  priority?: boolean;
  cls?: string;
}

/** An uploaded image (`cms_media`): srcset from its variants, intrinsic size, lazy by default; nothing when unknown. */
export function image(ctx: RenderCtx, ref: SiteMediaRef | null | undefined, o: ImageOpts = {}): SafeHtml {
  if (!ref) return html``;
  const m = ctx.media.get(ref.mediaId);
  if (!m) return html``;
  const variants = [...m.variants].filter((v) => isAllowedImageSrc(v.path)).sort((a, b) => a.w - b.w);
  if (!variants.length) return html``;
  const src = (variants.find((v) => v.w >= 1280) ?? variants[variants.length - 1]!).path;
  const srcset = variants.map((v) => `${v.path} ${v.w}w`).join(', ');
  const alt = tl(ref.alt, ctx.lang) || tl(m.alt, ctx.lang);
  return html`<img${attrs({
    class: o.cls ?? null, src, srcset, sizes: o.sizes ?? '(max-width: 1200px) 100vw, 1200px', width: m.width, height: m.height, alt,
    loading: o.priority ? null : 'lazy', fetchpriority: o.priority ? 'high' : null, decoding: 'async',
  })}>`;
}

/** The public path of the OG image (the 1200×630 JPEG variant) of a media id. */
export function ogImage(ctx: RenderCtx, mediaId: number | null | undefined): { path: string; width: number; height: number } | null {
  const m = mediaId ? ctx.media.get(mediaId) : undefined;
  const og = m?.ogVariant;
  if (!og || !isAllowedImageSrc(og.path)) return null;
  return { path: og.path, width: og.w, height: og.h ?? Math.round((og.w * 630) / 1200) };
}
