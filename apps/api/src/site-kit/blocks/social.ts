// Copied from ECMS Pro apps/api/src/site-kit/blocks/social.ts (commit 22554e87), unchanged.
/**
 * Social proof: `stats` (`facts` = the trust bar under the hero: facts about the product in hairline cells, never invented
 * customer counts; `default` / `contrast` = numbers through num()), `testimonials` (cards, or a scroll-snapping row in
 * `carousel`; initials when there is no photo) and `logo-strip` (media.ts).
 */
import { html } from '../html.js';
import { tl } from '../i18n.js';
import { num, numText } from '../num.js';
import { image, sectionHead, sectionOpen, titleId } from '../context.js';
import type { BlockRenderer } from './types.js';

export const renderStats: BlockRenderer<'stats'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const { lang } = ctx;
  const title = tl(d.title, lang);
  if (variant === 'facts') {
    const facts = d.facts.filter((f) => tl(f.title, lang)).map((f) => html`<div><dt>${numText(tl(f.title, lang))}</dt><dd>${numText(tl(f.text, lang))}</dd></div>`);
    // the trust bar is labelled by a hidden heading (the mock's aria-label), so the outline stays complete
    const head = title ? html`<h2 id="${titleId(s.id)}" class="sr-only">${title}</h2>` : '';
    return html`${sectionOpen(s.id, s.anchor, { cls: 'trust', labelledBy: title ? titleId(s.id) : null, label: title ? null : ctx.product })}<div class="wrap">${head}<dl>${facts}</dl></div></section>`;
  }
  const items = d.items.filter((it) => tl(it.label, lang)).map((it) => {
    const value = Number(it.value.replace(',', '.'));
    const prefix = tl(it.prefix, lang);
    const suffix = tl(it.suffix, lang);
    return html`<li class="stat"><span class="stat-value">${prefix ? html`<small>${prefix}</small>` : ''}${num(Number.isFinite(value) ? value : it.value)}${suffix ? html`<small>${numText(suffix)}</small>` : ''}</span><span class="stat-label">${numText(tl(it.label, lang))}</span></li>`;
  });
  return html`${sectionOpen(s.id, s.anchor, { band, labelledBy: title ? titleId(s.id) : null, label: title ? null : ctx.product, spacing: s.design?.spacing })}<div class="wrap">${sectionHead(s.id, title, '', { center: true })}<ul class="stats" role="list">${items}</ul></div></section>`;
};

/** The initials avatar of a name: the first letters of its first two words («يوسف أحمد» → «يأ»). */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((w) => Array.from(w)[0] ?? '').join('').toUpperCase();
}

export const renderTestimonials: BlockRenderer<'testimonials'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const { lang } = ctx;
  const title = tl(d.title, lang);
  const quotes = d.items.filter((q) => tl(q.quote, lang) && tl(q.name, lang)).map((q) => {
    const name = tl(q.name, lang);
    const who = [tl(q.role, lang), tl(q.center, lang)].filter(Boolean).join(lang === 'ar' ? '، ' : ', ');
    const photo = image(ctx, q.photo, { sizes: '44px', cls: 'av-img' });
    const avatar = photo.html ? photo : html`<span class="av" aria-hidden="true">${initials(name)}</span>`;
    return html`<figure class="quote reveal"><blockquote>${numText(tl(q.quote, lang))}</blockquote><figcaption>${avatar}<span><b>${name}</b>${numText(who)}</span></figcaption></figure>`;
  });
  const list = variant === 'carousel'
    ? html`<div class="quotes quotes-scroll" tabindex="0" role="region" aria-label="${title || ctx.product}">${quotes}</div>`
    : html`<div class="quotes">${quotes}</div>`;
  return html`${sectionOpen(s.id, s.anchor, { band, labelledBy: title ? titleId(s.id) : null, label: title ? null : ctx.product, spacing: s.design?.spacing })}<div class="wrap">${sectionHead(s.id, title, '')}${list}</div></section>`;
};
