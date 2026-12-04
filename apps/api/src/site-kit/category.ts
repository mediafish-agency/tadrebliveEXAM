/**
 * The public category pages (S6): /categories (the top level) and /categories/<id>, built from the BFF's catalog (its
 * D1 tree, in Moodle's order, CatalogService.publicCatalog). As the app's category page (APP core/features/courses/pages/
 * categories): the title and description, the subcategories as tiles with their course count, then the category's own
 * courses as the courses block's cards. The crumbs above the title link every category up to the root.
 */
import { attrs, html, type SafeHtml } from './html.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { numText } from './num.js';
import { hrefOf, itemHeading, sectionHead, titleId, type RenderCtx } from './context.js';
import { courseCard } from './course.js';
import type { SiteCategoryView } from './types.js';

/** The category `id` and the categories above it, the top first (bounded: a malformed answer with a loop cannot hang). */
function chainOf(all: readonly SiteCategoryView[], id: number): SiteCategoryView[] {
  const byId = new Map(all.map((c) => [c.id, c]));
  const chain: SiteCategoryView[] = [];
  for (let c = byId.get(id); c && chain.length < 50; c = byId.get(c.parent)) chain.unshift(c);
  return chain;
}

/** The breadcrumb above a category's title: the root, then each category above it, every one a link. */
function crumbs(ctx: RenderCtx, chain: readonly SiteCategoryView[]): SafeHtml {
  const items = [{ name: t('categories', ctx.lang), path: '/categories' }, ...chain.map((c) => ({ name: c.name, path: `/categories/${c.id}` }))];
  return html`<nav class="crumbs" aria-label="${t('breadcrumb', ctx.lang)}"><ol>${
    items.map((it) => html`<li><a href="${hrefOf(ctx, it.path)}">${numText(it.name)}</a></li>`)}</ol></nav>`;
}

/** One subcategory tile (the courses block's card, the app's folder icon): its direct courses counted, as /learn does. */
function tile(ctx: RenderCtx, c: SiteCategoryView, sectionTitled: boolean): SafeHtml {
  const n = c.courses.length;
  return html`<article class="group card course-card">${
    itemHeading(sectionTitled, html`<span class="ico" aria-hidden="true">${icon('folder')}</span><a href="${hrefOf(ctx, `/categories/${c.id}`)}">${numText(c.name)}</a>`)}${
    n ? html`<p><span class="tag">${numText(t('courseCount', ctx.lang, { n }))}</span></p>` : ''}</article>`;
}

/** The page's `<main>`: `current` null = the root. */
export function categoryMain(ctx: RenderCtx, all: readonly SiteCategoryView[], current: SiteCategoryView | null): SafeHtml {
  const { lang } = ctx;
  ctx.h1 = true;
  const hero = html`<section class="page-hero" aria-labelledby="page-title"><div class="wrap">${current ? crumbs(ctx, chainOf(all, current.parent)) : ''}<h1 id="page-title">${
    numText(current?.name ?? t('categories', lang))}</h1>${current?.description ? html`<p>${numText(current.description)}</p>` : ''}</div></section>`;
  const children = all.filter((c) => c.parent === (current?.id ?? 0));
  const bySlug = new Map(ctx.courses.map((c) => [c.slug, c]));
  // a category's own courses without the leaf name the title already says; the root without tiles (an Odoo without S6)
  // lists every course instead
  const cards = current
    ? current.courses.flatMap((slug) => { const c = bySlug.get(slug); return c ? [{ ...c, category: '' }] : []; })
    : children.length ? [] : ctx.courses;
  // on the root the h1 already names the tiles: no section title, so they are h2
  const tiles = children.length
    ? html`<section${attrs({ class: 'band band-white', 'aria-labelledby': current ? titleId('cats') : null, 'aria-label': current ? null : t('categories', lang) })}><div class="wrap">${
      current ? sectionHead('cats', t('categories', lang), '') : ''}<div class="groups">${children.map((c) => tile(ctx, c, !!current))}</div></div></section>`
    : '';
  const courses = cards.length
    ? html`<section class="band ${children.length ? 'band-paper' : 'band-white'}" aria-labelledby="${titleId('courses')}"><div class="wrap">${
      sectionHead('courses', t('courses', lang), '')}<div class="groups">${cards.map((c) => courseCard(ctx, c, true))}</div></div></section>`
    : '';
  const empty = !children.length && !cards.length
    ? html`<section class="band band-white"><div class="wrap"><p class="section-empty">${t('noCategoryCourses', lang)}</p></div></section>`
    : '';
  return html`${hero}${tiles}${courses}${empty}`;
}
