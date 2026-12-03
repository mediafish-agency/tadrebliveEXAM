// Copied from ECMS Pro apps/api/src/site/store.ts (commit 22554e87), changed: exam's snapshot (pages, globals, media; no posts, categories, redirects, plans or settings).
/**
 * What the site server knows (03 D10): on an epoch change it loads ALL published content — pages with their published
 * versions, the published globals and the media — into one immutable snapshot, then answers every request from
 * memory. The epoch is polled every 15 s; a purge from the BFF re-reads until `epoch >= sent`.
 *
 * Data access sits behind `SiteSource` (db.ts: SQL over the read-only pool; tests: an in-memory source). Rows are
 * re-validated here with the shared parsers: a bad row can never break a page (it is dropped or defaulted).
 */
import { CMS_PAGE_KINDS, SITE_DOC_LIMITS, emptySeo, parsePageDoc, siteSeoSchema, type CmsNavLink, type CmsPageKind, type L, type Lang } from '@exam/shared';
import type { SiteGlobalsView, SiteMediaView, SitePageView } from '../site-kit/api.js';
import { sitePagePath } from '../site-kit/api.js';

/* ------------------------------------------------------------------ raw rows (as the source returns them) */

export interface RawPage { id: number; slug: string; kind: string; title: unknown; langs: unknown; legalVersion: string | null; doc: unknown; publishedAt: Date | string | null }
export interface RawMedia { id: number; mime: string; width: number; height: number; variants: unknown; ogVariant: unknown; alt: unknown; focal: unknown }

export interface SiteData {
  epoch: number;
  pages: RawPage[];
  globals: { key: string; published: unknown }[];
  media: RawMedia[];
}

/** Where the data comes from: the database (db.ts) or a test double. */
export interface SiteSource {
  /** `site_state.epoch` of the platform scope (0 when the row is missing) */
  epoch(): Promise<number>;
  /** everything published, read in one consistent (repeatable-read) snapshot */
  load(): Promise<SiteData>;
}

/* ------------------------------------------------------------------ the snapshot */

export interface Snapshot {
  epoch: number;
  loadedAt: number;
  /** published pages by their Arabic public path ('/', '/about') */
  pagesByPath: ReadonlyMap<string, SitePageView>;
  pages: readonly SitePageView[];
  system404: SitePageView | null;
  system500: SitePageView | null;
  globals: SiteGlobalsView;
  media: ReadonlyMap<number, SiteMediaView>;
  /** approximate UTF-8 size of what was loaded (health) */
  bytes: number;
}

const isL = (v: unknown): v is L => !!v && typeof v === 'object' && typeof (v as L).ar === 'string' && typeof (v as L).en === 'string';
const asL = (v: unknown): L => (isL(v) ? { ar: v.ar, en: v.en } : { ar: '', en: '' });
const asLangs = (v: unknown): Lang[] => {
  const arr = Array.isArray(v) ? v.filter((x): x is Lang => x === 'ar' || x === 'en') : [];
  return arr.includes('ar') ? arr : ['ar', ...arr];
};
const iso = (v: Date | string | null): string | null => (v === null ? null : v instanceof Date ? v.toISOString() : Number.isNaN(Date.parse(v)) ? null : new Date(v).toISOString());
const KINDS: ReadonlySet<string> = new Set(CMS_PAGE_KINDS);

function pageView(r: RawPage): SitePageView | null {
  if (!KINDS.has(r.kind)) return null;
  const parsed = parsePageDoc(r.doc);
  let doc: SitePageView['doc'];
  if (parsed.success) doc = parsed.data;
  else {
    // keep what can be shown: every section is re-checked by the renderer, the SEO falls back to empty
    const raw = (r.doc ?? {}) as { sections?: unknown; seo?: unknown };
    const seo = siteSeoSchema.safeParse(raw.seo);
    doc = { sections: Array.isArray(raw.sections) ? (raw.sections.slice(0, SITE_DOC_LIMITS.maxSections) as SitePageView['doc']['sections']) : [], seo: seo.success ? seo.data : emptySeo() };
  }
  // the published version carries the title it was published with (cms_page_versions.doc.title)
  const versionTitle = (r.doc as { title?: unknown } | null)?.title;
  return {
    id: r.id, slug: r.slug, kind: r.kind as CmsPageKind, title: isL(versionTitle) ? asL(versionTitle) : asL(r.title), langs: asLangs(r.langs), doc,
    legalVersion: r.legalVersion, publishedAt: iso(r.publishedAt),
  };
}

function mediaView(r: RawMedia): SiteMediaView | null {
  if (r.mime !== 'image/png' && r.mime !== 'image/jpeg' && r.mime !== 'image/webp') return null;
  const variants = Array.isArray(r.variants) ? (r.variants as SiteMediaView['variants']).filter((v) => v && typeof v.path === 'string' && Number.isFinite(v.w)) : [];
  const og = r.ogVariant && typeof (r.ogVariant as { path?: unknown }).path === 'string' ? (r.ogVariant as SiteMediaView['ogVariant']) : null;
  const focal = r.focal && typeof (r.focal as { x?: unknown }).x === 'number' ? (r.focal as SiteMediaView['focal']) : null;
  return { id: r.id, mime: r.mime, width: r.width, height: r.height, variants, ogVariant: og, alt: asL(r.alt), focal };
}

const GLOBAL_KEYS = { nav: 'nav', footer: 'footer', seo_defaults: 'seoDefaults', announcement: 'announcement', consent_texts: 'consentTexts', contact: 'contact', social: 'social' } as const;

/* ------------------------------------------------------------------ globals, reshaped */

// The globals are on every page (header, footer): a published row of the wrong shape (an `items` that is not a list …)
// would fail EVERY page, the 500 page included. The BFF validates them on save; here they are rebuilt field by field
// from what is well-formed, so a bad value is dropped or defaulted instead (@exam/shared cms.ts types).
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const arr = (v: unknown, max = 50): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);

function navLinks(v: unknown, depth = 0): CmsNavLink[] {
  return arr(v).flatMap((x): CmsNavLink[] => {
    const o = obj(x);
    const href = str(o?.['href']);
    if (!o || href === null || !isL(o['label'])) return [];
    return [{ label: asL(o['label']), href, ...(depth === 0 && Array.isArray(o['children']) ? { children: navLinks(o['children'], 1) } : {}) }];
  });
}

function link(v: unknown): { label: L; href: string } | null {
  const o = obj(v);
  const href = str(o?.['href']);
  return o && href !== null && isL(o['label']) ? { label: asL(o['label']), href } : null;
}

const GLOBAL_SHAPES: { [K in keyof SiteGlobalsView]: (o: Obj) => NonNullable<SiteGlobalsView[K]> } = {
  nav: (o) => ({ items: navLinks(o['items']), cta: link(o['cta']) }),
  footer: (o) => ({
    columns: arr(o['columns'], 8).flatMap((c) => (obj(c) ? [{ title: asL(obj(c)!['title']), links: navLinks(obj(c)!['links']) }] : [])),
    legalLine: asL(o['legalLine']), poweredBy: o['poweredBy'] !== false,
  }),
  seoDefaults: (o) => ({
    titleTemplate: asL(o['titleTemplate']), description: asL(o['description']),
    ogImageMediaId: Number.isSafeInteger(o['ogImageMediaId']) ? (o['ogImageMediaId'] as number) : null,
    verification: Object.fromEntries(Object.entries(obj(o['verification']) ?? {}).filter((e): e is [string, string] => typeof e[1] === 'string')),
  }),
  announcement: (o) => ({ enabled: o['enabled'] === true, text: asL(o['text']), link: link(o['link']), startsAt: str(o['startsAt']), endsAt: str(o['endsAt']) }),
  consentTexts: (o) => ({
    version: Number.isSafeInteger(o['version']) && (o['version'] as number) > 0 ? (o['version'] as number) : 1,
    title: asL(o['title']), body: asL(o['body']), acceptAll: asL(o['acceptAll']), rejectAll: asL(o['rejectAll']), customize: asL(o['customize']),
    save: asL(o['save']), necessary: asL(o['necessary']), analytics: asL(o['analytics']), marketing: asL(o['marketing']), settingsLink: asL(o['settingsLink']),
  }),
  contact: (o) => ({
    phones: arr(o['phones'], 10).filter((x): x is string => typeof x === 'string'), whatsapp: str(o['whatsapp']), email: str(o['email']),
    address: asL(o['address']), hours: asL(o['hours']),
  }),
  social: (o) => ({
    facebook: str(o['facebook']), instagram: str(o['instagram']), youtube: str(o['youtube']), linkedin: str(o['linkedin']), tiktok: str(o['tiktok']), x: str(o['x']),
  }),
};

/** Build the in-memory snapshot from the loaded rows (pure; unit-tested). */
export function buildSnapshot(d: SiteData, now = Date.now()): Snapshot {
  const pages = d.pages.map(pageView).filter((p): p is SitePageView => !!p);
  const pagesByPath = new Map<string, SitePageView>();
  for (const p of pages) {
    const path = sitePagePath(p, 'ar');
    if (path && !pagesByPath.has(path)) pagesByPath.set(path, p);
  }
  const globals: SiteGlobalsView = { nav: null, footer: null, seoDefaults: null, announcement: null, consentTexts: null, contact: null, social: null };
  for (const g of d.globals) {
    const k = GLOBAL_KEYS[g.key as keyof typeof GLOBAL_KEYS];
    const o = obj(g.published);
    if (k && o) (globals as unknown as Record<string, unknown>)[k] = GLOBAL_SHAPES[k](o);
  }
  const media = new Map(d.media.map(mediaView).filter((m): m is SiteMediaView => !!m).map((m) => [m.id, m]));
  return {
    epoch: d.epoch, loadedAt: now, pagesByPath, pages,
    system404: pages.find((p) => p.kind === 'system_404') ?? null, system500: pages.find((p) => p.kind === 'system_500') ?? null,
    globals, media, bytes: Buffer.byteLength(JSON.stringify(d)),
  };
}

/** The live snapshot, reloaded on an epoch change (poll, or a purge). */
export class SiteStore {
  private current: Snapshot | null = null;
  private loading: Promise<Snapshot> | null = null;
  lastError: string | null = null;
  reloads = 0;

  constructor(readonly source: SiteSource) {}

  get snapshot(): Snapshot | null {
    return this.current;
  }

  /** Load everything now (one load at a time; concurrent callers share it). */
  reload(): Promise<Snapshot> {
    this.loading ??= this.source.load().then((d) => {
      this.current = buildSnapshot(d);
      this.reloads++;
      this.lastError = null;
      return this.current;
    }).finally(() => { this.loading = null; });
    return this.loading;
  }

  /** The poll: reload when the epoch moved (or nothing is loaded yet); true when it reloaded. */
  async refreshIfChanged(): Promise<boolean> {
    const epoch = await this.source.epoch();
    if (this.current && this.current.epoch === epoch) return false;
    await this.reload();
    return true;
  }

  /**
   * A purge: re-read until the snapshot's epoch reaches `min`, at most `tries` reads. The BFF sends the purge after its
   * commit, so the first read normally sees the epoch; the retries stay under the BFF's 2 s purge timeout.
   */
  async ensureEpoch(min: number, tries = 5, delayMs = 200): Promise<number> {
    for (let i = 0; i < tries; i++) {
      if (this.current && this.current.epoch >= min) return this.current.epoch;
      const epoch = await this.source.epoch();
      if (epoch >= min || !this.current) await this.reload();
      if (this.current && this.current.epoch >= min) return this.current.epoch;
      await new Promise((r) => setTimeout(r, delayMs));
    }
    return this.current?.epoch ?? -1;
  }
}
