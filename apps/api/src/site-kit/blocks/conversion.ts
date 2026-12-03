// Copied from ECMS Pro apps/api/src/site-kit/blocks/conversion.ts (commit 22554e87), changed: the cta-band only (no lead form).
/**
 * `cta-band` (docs/DESIGN.md §9.5): the ink band with the page-size headline, the red CTA + an outline secondary, an
 * optional WhatsApp line and the giant tone-on-tone chevron (`light` = the same on paper).
 */
import { attrs, html, type SafeHtml } from '../html.js';
import { tl } from '../i18n.js';
import { numText } from '../num.js';
import { linkRel } from '../url.js';
import { buttonPair, hrefOf, sectionOpen, titleId, type RenderCtx } from '../context.js';
import type { BlockRenderer } from './types.js';

/** The WhatsApp line under the CTA buttons: only the word «واتساب» / “WhatsApp” is the link when the label ends with it. */
function waLine(ctx: RenderCtx, link: { label: { ar: string; en: string }; href: string } | null): SafeHtml {
  if (!link) return html``;
  const label = tl(link.label, ctx.lang);
  const href = hrefOf(ctx, link.href);
  if (!label || !href) return html``;
  const { rel, target } = linkRel(href);
  const m = /^(.*?)(واتساب|WhatsApp)([.!]?)$/u.exec(label);
  const a = (text: string) => html`<a${attrs({ class: 'link', href, rel, target })}>${text}</a>`;
  return html`<p class="wa-line">${m && m[1] ? html`${numText(m[1])}${a(m[2]!)}${m[3]}` : a(label)}</p>`;
}

export const renderCtaBand: BlockRenderer<'cta-band'> = ({ s, ctx, band }) => {
  const d = s.data;
  const title = tl(d.title, ctx.lang);
  const text = tl(d.text, ctx.lang);
  const id = titleId(s.id);
  const [primary, secondary] = buttonPair(ctx, d.primary, d.secondary);
  const light = band !== 'ink';
  const open = sectionOpen(s.id, s.anchor, { cls: light ? 'cta-band cta-light' : 'cta-band', labelledBy: title ? id : null, label: title ? null : ctx.product });
  return html`${open}<span class="giant" aria-hidden="true"></span><div class="wrap">${title ? html`<h2 id="${id}">${numText(title)}</h2>` : ''}${text ? html`<p>${numText(text)}</p>` : ''}<div class="actions">${primary}${secondary}</div>${waLine(ctx, d.whatsapp)}</div></section>`;
};
