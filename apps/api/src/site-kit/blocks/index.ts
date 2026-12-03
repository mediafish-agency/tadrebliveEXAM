// Copied from ECMS Pro apps/api/src/site-kit/blocks/index.ts (commit 22554e87), changed: exam's blocks (no lead-form, pricing, blog-latest, help-search or mock-screen; a courses block).
/**
 * One renderer per PLATFORM block of the catalog (@ecms/shared site/blocks.ts), and the page composer: it re-validates
 * each section (parseSection), assigns the bands (§9.3: the hero on paper, the trust bar closing it on
 * the same paper, white and paper alternating, ink for the tour and the CTA band), makes sure the page has exactly one
 * h1, and isolates failures — live, a section that fails validation, is hidden in the language or throws is left out;
 * in the preview it is shown flagged, so the editor can still select it.
 */
import { SITE_BLOCKS, parseSection, type BlockDef, type SiteBlockType, type SiteSection } from '@exam/shared';
import { html, type HtmlValue, type SafeHtml } from '../html.js';
import { tl } from '../i18n.js';
import { numText } from '../num.js';
import type { Band, RenderCtx } from '../context.js';
import { renderCtaBand } from './conversion.js';
import { renderCourses, renderFaq } from './data.js';
import { renderFeatureBento, renderFeatureGrid, renderFeatureRows } from './features.js';
import { renderHero } from './hero.js';
import { renderComparison, renderImage, renderLogoStrip, renderRichText, renderVideo } from './media.js';
import { renderStats, renderTestimonials } from './social.js';
import { renderProductTour, renderSteps } from './tour.js';
import type { BlockArgs, BlockRenderer } from './types.js';

type PageBlockType = Exclude<SiteBlockType, 'announcement'>;

export const BLOCK_RENDERERS: { [K in PageBlockType]: BlockRenderer<K> } = {
  hero: renderHero,
  'feature-grid': renderFeatureGrid,
  'feature-bento': renderFeatureBento,
  'feature-rows': renderFeatureRows,
  'product-tour': renderProductTour,
  steps: renderSteps,
  'rich-text': renderRichText,
  image: renderImage,
  video: renderVideo,
  comparison: renderComparison,
  'logo-strip': renderLogoStrip,
  stats: renderStats,
  testimonials: renderTestimonials,
  'cta-band': renderCtaBand,
  faq: renderFaq,
  courses: renderCourses,
};

/** Every page block has a renderer (the tests check it against PAGE_BLOCK_TYPES). */
export const RENDERED_BLOCK_TYPES = Object.keys(BLOCK_RENDERERS) as PageBlockType[];

const variantOf = (s: Pick<SiteSection, 'type' | 'variant'>): string => s.variant ?? (SITE_BLOCKS[s.type] as BlockDef).variants[0]?.value ?? 'default';

/** A section that opens the page (it takes the h1 and sits on paper). */
const isHeroLike = (s: SiteSection): boolean => s.type === 'hero';

/** The band a block asks for: 'auto' alternates white / paper. */
function naturalBand(s: SiteSection, variant: string): Band | 'auto' {
  const bg = s.design?.background;
  if (bg === 'contrast' || bg === 'brand') return 'ink'; // red is never a background (§9.4): «brand» is the ink band too
  if (bg === 'muted') return 'paper';
  if (s.type === 'product-tour') return bg === 'default' ? 'auto' : 'ink';
  if (s.type === 'cta-band') return variant === 'light' ? 'auto' : 'ink';
  if ((s.type === 'stats' || s.type === 'feature-bento') && variant === 'contrast') return 'ink';
  return 'auto';
}

/** A section that closes the hero on its paper (the trust bar). */
const joinsHero = (s: SiteSection, variant: string): boolean => s.type === 'stats' && variant === 'facts';

export interface ComposeResult {
  html: SafeHtml;
  /** ids of sections left out (invalid, hidden or failed) — the caller may log them */
  skipped: { id: string; reason: 'invalid' | 'hidden' | 'error'; error?: unknown }[];
}

/** A flagged placeholder of the preview (invalid / hidden / failed section), still selectable. */
function flagged(id: string, label: string, note: string): SafeHtml {
  return html`<section class="band band-white section-flag" data-section-id="${id}"><div class="wrap"><p class="flag-note"><b>${label}</b> · ${note}</p></div></section>`;
}

const FLAG_NOTES = {
  invalid: { ar: 'بيانات غير صالحة: لن يظهر هذا القسم في الموقع', en: 'Invalid data: this section will not show on the site' },
  hidden: { ar: 'مخفي في هذه اللغة', en: 'Hidden in this language' },
  error: { ar: 'تعذّر عرض هذا القسم', en: 'This section could not be shown' },
} as const;

/**
 * Render a page's sections. `pageHero` is called first when the page does not open with a hero (the page's title then
 * becomes the h1 in a centered page hero).
 */
export function composeSections(rawSections: readonly unknown[], ctx: RenderCtx, pageHero: () => SafeHtml): ComposeResult {
  const skipped: ComposeResult['skipped'] = [];
  const { lang } = ctx;
  type Item = { kind: 'ok'; s: SiteSection } | { kind: 'invalid'; id: string; type: string } | { kind: 'hidden'; s: SiteSection };
  const items: Item[] = [];
  for (const raw of rawSections) {
    const r = parseSection(raw);
    const rec = (raw ?? {}) as { id?: unknown; type?: unknown };
    if (!r.success) {
      const id = typeof rec.id === 'string' ? rec.id : '';
      skipped.push({ id, reason: 'invalid' });
      if (ctx.preview && id) items.push({ kind: 'invalid', id, type: typeof rec.type === 'string' ? rec.type : '?' });
    } else if (r.data.hidden?.[lang]) {
      skipped.push({ id: r.data.id, reason: 'hidden' });
      if (ctx.preview) items.push({ kind: 'hidden', s: r.data });
    } else items.push({ kind: 'ok', s: r.data });
  }

  const parts: SafeHtml[] = [];
  const first = items.find((it) => it.kind === 'ok');
  const opensWithHero = first?.kind === 'ok' && isHeroLike(first.s);
  if (!opensWithHero) {
    parts.push(pageHero());
    ctx.h1 = true;
  }

  let last: 'white' | 'paper' = 'paper';
  let afterHero = true; // the page hero is paper too
  for (const it of items) {
    if (it.kind === 'invalid') { parts.push(flagged(it.id, it.type, FLAG_NOTES.invalid[lang])); continue; }
    const s = it.s;
    const def = SITE_BLOCKS[s.type] as BlockDef;
    if (it.kind === 'hidden') { parts.push(flagged(s.id, def.label[lang], FLAG_NOTES.hidden[lang])); continue; }
    const variant = variantOf(s);
    const before: 'white' | 'paper' = last;
    let band: Band;
    if (isHeroLike(s)) {
      band = last = 'paper';
      afterHero = true;
    } else if (afterHero && joinsHero(s, variant)) {
      band = last = 'paper';
      afterHero = false;
    } else {
      afterHero = false;
      const natural = naturalBand(s, variant);
      if (natural === 'ink') band = 'ink';
      else if (natural === 'paper') band = last = 'paper';
      else band = last = last === 'white' ? 'paper' : 'white';
    }
    try {
      const render = BLOCK_RENDERERS[s.type as PageBlockType] as BlockRenderer<SiteBlockType>;
      const out = render({ s, ctx, band, variant } as BlockArgs<SiteBlockType>);
      // a block left out live (no course to list) keeps the white / paper alternation of the others
      if (!out.html) last = before;
      // a block with nothing to show (an image whose media was deleted) still answers the preview's click-to-select
      parts.push(out.html || !ctx.preview ? out : flagged(s.id, def.label[lang], FLAG_NOTES.invalid[lang]));
    } catch (error) {
      skipped.push({ id: s.id, reason: 'error', error });
      if (ctx.preview) parts.push(flagged(s.id, def.label[lang], FLAG_NOTES.error[lang]));
    }
  }
  return { html: html`${parts}`, skipped };
}

/** The centered page hero of a page without its own hero: the page's title as the h1. */
export function pageHeroFor(title: string, lead: HtmlValue = ''): SafeHtml {
  return html`<section class="page-hero" aria-labelledby="page-title"><div class="wrap"><h1 id="page-title">${numText(title)}</h1>${lead ? html`<p>${lead}</p>` : ''}</div></section>`;
}

/** The title of a page in `lang` (the published title). */
export const pageTitle = (ctx: RenderCtx): string => (ctx.page ? tl(ctx.page.title, ctx.lang) : '');
