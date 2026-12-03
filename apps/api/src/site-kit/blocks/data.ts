// Copied from ECMS Pro apps/api/src/site-kit/blocks/data.ts (commit 22554e87), changed: the faq block (no blog-latest, help-search), and exam's courses block.
/**
 * `faq`: `<details>` / `<summary>`, the first open, Markdown answers, FAQPage JSON-LD.
 * `courses`: the chosen courses as cards (site-kit/course.ts courseCard), from the render input's catalog.
 */
import { html } from '../html.js';
import { t, tl } from '../i18n.js';
import { numText } from '../num.js';
import { markdown } from '../richtext.js';
import { inlineLink, sectionHead, sectionOpen, titleId } from '../context.js';
import { courseCard } from '../course.js';
import { faqJsonLd } from '../jsonld.js';
import { mediaSizeOf } from './media.js';
import type { BlockRenderer } from './types.js';

export const renderFaq: BlockRenderer<'faq'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const { lang } = ctx;
  const title = tl(d.title, lang);
  const items = d.items.filter((it) => tl(it.q, lang) && tl(it.a, lang));
  const more = inlineLink(ctx, d.more);
  const head = html`<div class="section-head">${title ? html`<h2 id="${titleId(s.id)}" class="signal-title"><span class="chev" aria-hidden="true"></span>${numText(title)}</h2>` : ''}${more.html ? html`<p>${more}</p>` : ''}</div>`;
  const list = items.map((it, i) => html`<details${i === 0 ? html` open` : ''}><summary>${numText(tl(it.q, lang))}</summary><div class="faq-a">${markdown(tl(it.a, lang), lang, { imageSize: mediaSizeOf(ctx) })}</div></details>`);
  if (d.jsonLd && items.length) ctx.jsonLd.push(faqJsonLd(items.map((it) => ({ q: tl(it.q, lang), a: tl(it.a, lang) }))));
  const open = sectionOpen(s.id, s.anchor, { band, labelledBy: title ? titleId(s.id) : null, label: title ? null : t('faq', lang), spacing: s.design?.spacing });
  return html`${open}<div class="wrap${variant === 'two-columns' ? ' faq-grid' : ' faq-stack'}">${head}<div class="faq">${list}</div></div></section>`;
};

export const renderCourses: BlockRenderer<'courses'> = ({ s, ctx, band }) => {
  const d = s.data;
  const { lang, courses } = ctx;
  // live, no course to show (none published, or no catalog) leaves the section out; the preview keeps it selectable
  if (!courses.length && !ctx.preview) return html``;
  const title = tl(d.title, lang);
  const body = courses.length
    ? html`<div class="groups">${courses.map((c) => courseCard(ctx, c, !!title))}</div>`
    : html`<p class="section-empty">${t('noCourses', lang)}</p>`;
  const open = sectionOpen(s.id, s.anchor, { band, labelledBy: title ? titleId(s.id) : null, label: title ? null : t('courses', lang), spacing: s.design?.spacing });
  return html`${open}<div class="wrap">${sectionHead(s.id, title, numText(tl(d.subtitle, lang)))}${body}</div></section>`;
};
