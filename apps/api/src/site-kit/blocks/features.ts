// Copied from ECMS Pro apps/api/src/site-kit/blocks/features.ts (commit 22554e87), changed: no product drawings (uploaded images only).
/**
 * The content blocks that present features (docs/DESIGN.md §9.5, §9.7):
 *  - `feature-grid`: icon + title + text (+ checks, + a link); plain groups or cards;
 *  - `feature-bento`: the 12-column bento of tiles (l = 7, m = 5, s = 4 columns), each tile one link, its image (or its
 *    icon) at the bottom, «قريبًا» for an unreleased feature;
 *  - `feature-rows`: `pairs` (before → with, a red chevron between), `alternate` / `stacked` rows of copy + picture.
 */
import { html, type SafeHtml } from '../html.js';
import { t, tl } from '../i18n.js';
import { icon } from '../icons.js';
import { numText } from '../num.js';
import { hrefOf, image, inlineLink, itemHeading, sectionHead, sectionOpen, titleId, type RenderCtx } from '../context.js';
import type { BlockRenderer } from './types.js';

const checks = (lines: readonly { ar: string; en: string }[], ctx: RenderCtx): SafeHtml => {
  const items = lines.map((x) => tl(x, ctx.lang)).filter(Boolean);
  return items.length ? html`<ul class="checks" role="list">${items.map((x) => html`<li>${numText(x)}</li>`)}</ul>` : html``;
};

export const renderFeatureGrid: BlockRenderer<'feature-grid'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const title = tl(d.title, ctx.lang);
  const items = d.items.filter((it) => tl(it.title, ctx.lang)).map((it) => {
    const text = tl(it.text, ctx.lang);
    const link = inlineLink(ctx, it.link);
    const cls = variant === 'cards' ? 'group card' : 'group';
    const body = html`${itemHeading(!!title, html`<span class="ico" aria-hidden="true">${icon(it.icon)}</span>${numText(tl(it.title, ctx.lang))}`)}${text ? html`<p>${numText(text)}</p>` : ''}${checks(it.bullets, ctx)}${link.html ? html`<p class="group-link">${link}</p>` : ''}`;
    return html`<div class="${cls}">${body}</div>`;
  });
  return html`${sectionOpen(s.id, s.anchor, { band, labelledBy: title ? titleId(s.id) : null, spacing: s.design?.spacing })}<div class="wrap">${sectionHead(s.id, title, numText(tl(d.subtitle, ctx.lang)))}<div class="groups cols-${d.columns}">${items}</div></div></section>`;
};

const SPAN = { l: 'span-7', m: 'span-5', s: 'span-4 small' } as const;

export const renderFeatureBento: BlockRenderer<'feature-bento'> = ({ s, ctx, band }) => {
  const d = s.data;
  const { lang } = ctx;
  const title = tl(d.title, lang);
  const tiles = d.items.filter((it) => tl(it.title, lang)).map((it) => {
    const href = hrefOf(ctx, it.link?.href);
    const soon = it.soon ? html` <span class="tag tag-soon">${t('soon', lang)}</span>` : '';
    const text = tl(it.text, lang);
    const visual = it.media
      ? html`<div class="frame">${image(ctx, it.media, { sizes: '(max-width: 860px) 100vw, 600px' })}</div>`
      : html`<span class="tile-icon">${icon(it.icon)}</span>`;
    const more = href ? html`<span class="more chev" aria-hidden="true"></span>` : '';
    const inner = html`<div class="tile-text">${itemHeading(!!title, html`${numText(tl(it.title, lang))}${soon}`)}${text ? html`<p>${numText(text)}</p>` : ''}</div>${more}<div class="tile-visual" aria-hidden="true">${visual}</div>`;
    const cls = `tile ${SPAN[it.size]} reveal`;
    return href ? html`<a class="${cls}" href="${href}">${inner}</a>` : html`<div class="${cls}">${inner}</div>`;
  });
  return html`${sectionOpen(s.id, s.anchor, { band, labelledBy: title ? titleId(s.id) : null, spacing: s.design?.spacing })}<div class="wrap">${sectionHead(s.id, title, numText(tl(d.subtitle, lang)))}<div class="bento">${tiles}</div></div></section>`;
};

export const renderFeatureRows: BlockRenderer<'feature-rows'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const { lang } = ctx;
  const title = tl(d.title, lang);
  const head = sectionHead(s.id, title, numText(tl(d.subtitle, lang)));
  const open = sectionOpen(s.id, s.anchor, { band, labelledBy: title ? titleId(s.id) : null, spacing: s.design?.spacing });
  const items = d.items.filter((it) => tl(it.title, lang));

  if (variant === 'pairs') {
    const before = t('before', lang, { product: ctx.product });
    const after = t('after', lang, { product: ctx.product });
    const rows = items.map((it) => html`<div class="pair reveal"><p class="was" data-label="${before}">${numText(tl(it.before, lang))}</p><span class="chev to" aria-hidden="true"></span><p class="now"><b>${numText(tl(it.title, lang))}</b>${numText(tl(it.text, lang))}</p></div>`);
    return html`${open}<div class="wrap">${head}<div class="pairs"><div class="pairs-head" aria-hidden="true"><span>${before}</span><span></span><span>${after}</span></div>${rows}</div></div></section>`;
  }

  const rows = items.map((it) => {
    const picture = it.media ? html`<figure class="row-img reveal">${image(ctx, it.media, { sizes: '(max-width: 960px) 100vw, 640px' })}</figure>` : '';
    const link = inlineLink(ctx, it.link);
    const text = tl(it.text, lang);
    return html`<div class="row${picture ? '' : ' row-solo'}"><div class="row-copy">${itemHeading(!!title, numText(tl(it.title, lang)))}${text ? html`<p>${numText(text)}</p>` : ''}${checks(it.bullets, ctx)}${link.html ? html`<p>${link}</p>` : ''}</div>${picture}</div>`;
  });
  return html`${open}<div class="wrap">${head}<div class="rows rows-${variant}">${rows}</div></div></section>`;
};
