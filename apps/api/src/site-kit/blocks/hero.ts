// Copied from ECMS Pro apps/api/src/site-kit/blocks/hero.ts (commit 22554e87), changed: no product drawings (the picture is the uploaded image).
/**
 * `hero` (docs/DESIGN.md §9.5): the page's h1.
 *  - `split`: copy on the start side (5.2/12), the uploaded image on the end side; the reassurance points and the flow
 *    line under it;
 *  - `centered`: the page hero of inner pages (/about …): headline and lead centred, optional buttons.
 * Always on paper; the trust bar that follows closes it on the same paper.
 */
import { html } from '../html.js';
import { t, tl } from '../i18n.js';
import { numText } from '../num.js';
import { buttonPair, image, sectionOpen, titleId } from '../context.js';
import type { BlockRenderer } from './types.js';

export const renderHero: BlockRenderer<'hero'> = ({ s, ctx, variant }) => {
  const d = s.data;
  const { lang } = ctx;
  const title = tl(d.title, lang);
  const lead = tl(d.subtitle, lang);
  const eyebrow = tl(d.eyebrow, lang);
  const isH1 = !ctx.h1;
  ctx.h1 = true;
  const id = titleId(s.id);
  const h = title ? (isH1 ? html`<h1 id="${id}">${numText(title)}</h1>` : html`<h2 id="${id}" class="hero-h">${numText(title)}</h2>`) : '';
  const [primary, secondary] = buttonPair(ctx, d.primary, d.secondary);
  const cta = primary.html || secondary!.html ? html`<div class="hero-cta">${primary}${secondary}</div>` : '';
  const badges = d.badges.map((b) => tl(b.text, lang)).filter(Boolean);
  const assure = badges.length ? html`<ul class="hero-assure" role="list">${badges.map((b) => html`<li><span>${numText(b)}</span></li>`)}</ul>` : '';
  const open = sectionOpen(s.id, s.anchor, { cls: variant === 'centered' ? 'page-hero' : 'hero', labelledBy: title ? id : null, label: title ? null : ctx.product });

  if (variant === 'centered') {
    const media = image(ctx, d.media, { priority: true, sizes: '(max-width: 1200px) 100vw, 1200px', cls: 'page-hero-img' });
    return html`${open}<div class="wrap">${eyebrow ? html`<p class="hero-eyebrow">${numText(eyebrow)}</p>` : ''}${h}${lead ? html`<p>${numText(lead)}</p>` : ''}${cta}${assure}${media}</div></section>`;
  }

  const picture = image(ctx, d.media, { priority: true, sizes: '(max-width: 1100px) 100vw, 680px', cls: 'hero-img' });
  const flow = variant === 'split' ? d.flow.map((f) => tl(f, lang)).filter(Boolean) : [];
  const flowList = flow.length
    ? html`<ol class="flow" role="list" aria-label="${t('flow', lang)}">${flow.map((f, i) => (i === 0 ? html`<li><b>${numText(f)}</b></li>` : html`<li>${numText(f)}</li>`))}</ol>`
    : '';
  const single = picture.html ? '' : ' hero-solo';
  const copy = html`<div class="hero-copy">${eyebrow ? html`<p class="hero-eyebrow">${numText(eyebrow)}</p>` : ''}${h}${lead ? html`<p class="hero-lead">${numText(lead)}</p>` : ''}${cta}${assure}</div>`;
  return html`${open}<div class="wrap hero-grid${single}">${copy}${picture}${flowList}</div></section>`;
};
