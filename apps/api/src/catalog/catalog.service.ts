/**
 * The website's course offer (03 D4): the courses chosen at admin.exam.tadreb.live (`web_course`) joined with Odoo's
 * public catalog (`get_web_catalog`, mf_lms_exam_web): names, categories and every online-subscription price line, and
 * (S6) the Moodle categories above those courses, for the public category pages.
 * Odoo's answer is cached 60 s per language and served stale for up to 24 h while Odoo fails (05 §7).
 */
import { Injectable } from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { apiError } from '../core/http/errors.js';
import { database } from '../db/db.js';
import { webCourse, type Bilingual, type WebCourseRow } from '../db/schema.js';
import type { Lang } from '../identity/identity.service.js';
import { OdooClient, OdooTransportError } from '../odoo/odoo-client.js';

const FRESH_MS = 60_000;
const STALE_MS = 24 * 3600_000;

/** One price line, as the app's `_cs_serialize_price(with_group=True)` shapes it. */
const Price = z.object({
  online_amount: z.number(),
  tax_amount: z.number(),
  total_amount: z.number(),
  currency_symbol: z.string(),
  currency_code: z.string(),
  group_id: z.union([z.number(), z.literal(false)]),
  group_name: z.string(),
});
const OdooCourse = z.object({
  moodle_id: z.number().int().positive(),
  name: z.string(),
  category: z.string(),
  visible: z.boolean(),
  prices: z.array(Price),
  // S6 (mf_lms_exam_web 19.0.1.1.0; absent from an older Odoo): the Moodle category id (0: none, or one Odoo no longer
  // has or that Moodle hides) and Moodle's course sortorder (0: not synced since the upgrade)
  category_id: z.number().int().nonnegative().optional(),
  sortorder: z.number().int().optional(),
});
export type OdooCourse = z.infer<typeof OdooCourse>;
/** A visible Moodle category on the way up to a course Odoo returned (S6), the instance root left out. */
const OdooCategory = z.object({
  moodle_id: z.number().int().positive(),
  parent: z.number().int().nonnegative(),
  path: z.string().regex(/^(\/[1-9]\d*)+$/),
  sortorder: z.number().int(),
  name: z.string(),
  description: z.string(),
});
export type OdooCategory = z.infer<typeof OdooCategory>;

export interface OdooCatalog {
  courses: OdooCourse[];
  categories: OdooCategory[];
  truncated: boolean;
  /** served from an older answer because Odoo failed just now */
  stale: boolean;
}

/** The lowest total of a course's lines: what a visitor sees as "from" (03 D4). */
export function fromPrice(c: OdooCourse): { amount: number; currency_symbol: string; currency_code: string } | null {
  const lowest = [...c.prices].sort((a, b) => a.total_amount - b.total_amount)[0];
  return lowest ? { amount: lowest.total_amount, currency_symbol: lowest.currency_symbol, currency_code: lowest.currency_code } : null;
}

/** A category of the public tree (S6): its direct, shown courses by slug, in Moodle's order. */
export interface PublicCategory { id: number; parent: number; name: string; description: string; courses: string[] }

/** Moodle's sortorder, 0 (not synced since the upgrade) or missing last, as the app and /learn's bySortorder do. */
const rank = (sortorder: number | undefined): number => sortorder || Number.MAX_SAFE_INTEGER;

/**
 * The public category tree, built as /learn builds it from Moodle (learn.controller.ts page()):
 * - D1: only the categories on the way down to a shown course;
 * - a course whose category, or any category above it, is not in Odoo's list (hidden in Moodle, or archived in Odoo)
 *   adds none: Moodle drops a hidden category's subtree (MDL course/externallib.php:2066-2075);
 * - D3: categories by Moodle's sortorder (one depth-first counter, so siblings come out in Moodle's order), ties by id;
 *   each category's direct courses by Moodle's course sortorder, ties in the admin's order.
 */
export function publicCategories(cats: readonly OdooCategory[], shown: readonly { slug: string; course: OdooCourse }[]): PublicCategory[] {
  const byId = new Map(cats.map((c) => [c.moodle_id, c]));
  /** a category on a shown course's chain → its parent, taken from that chain */
  const live = new Map<number, number>();
  const direct = new Map<number, { slug: string; sortorder: number | undefined }[]>();
  for (const { slug, course } of shown) {
    const leaf = byId.get(course.category_id ?? 0);
    const path = leaf?.path.split('/').filter(Boolean).map(Number) ?? [];
    // hostile Odoo: a chain counts only when each crumb is a category whose own path is exactly that prefix and the
    // last is the leaf, so it is acyclic and repeats none by construction; Odoo's `parent` is never read
    if (!leaf || path.at(-1) !== leaf.moodle_id || !path.every((id, i) => byId.get(id)?.path === `/${path.slice(0, i + 1).join('/')}`)) continue;
    path.forEach((id, i) => live.set(id, path[i - 1] ?? 0));
    direct.set(leaf.moodle_id, [...(direct.get(leaf.moodle_id) ?? []), { slug, sortorder: course.sortorder }]);
  }
  return [...byId.values()].filter((c) => live.has(c.moodle_id))
    .sort((a, b) => rank(a.sortorder) - rank(b.sortorder) || a.moodle_id - b.moodle_id)
    .map((c) => ({
      id: c.moodle_id, parent: live.get(c.moodle_id)!, name: c.name, description: c.description.slice(0, 2000),
      courses: (direct.get(c.moodle_id) ?? []).sort((a, b) => rank(a.sortorder) - rank(b.sortorder)).map((x) => x.slug),
    }));
}

@Injectable()
export class CatalogService {
  private readonly cache = new Map<Lang, { at: number; courses: OdooCourse[]; categories: OdooCategory[]; truncated: boolean }>();
  private readonly inflight = new Map<Lang, Promise<OdooCatalog>>();
  /** tests move the clock */
  now: () => number = Date.now;

  constructor(private readonly odoo: OdooClient) {}

  /**
   * Every course Odoo lets the website sell, at most `maxAgeMs` old (the admin site asks with 0: it sees Odoo now);
   * the last answer up to 24 h old when Odoo fails; else 502 (503 when the call may have reached Odoo).
   */
  odooCatalog(lang: Lang, maxAgeMs = FRESH_MS): Promise<OdooCatalog> {
    const hit = this.cache.get(lang);
    if (hit && this.now() - hit.at < maxAgeMs) return Promise.resolve({ courses: hit.courses, categories: hit.categories, truncated: hit.truncated, stale: false });
    let p = this.inflight.get(lang);
    if (!p) {
      p = this.fetch(lang).finally(() => this.inflight.delete(lang));
      this.inflight.set(lang, p);
    }
    return p;
  }

  private async fetch(lang: Lang): Promise<OdooCatalog> {
    try {
      const r = await this.odoo.call<{ courses?: unknown; categories?: unknown; truncated?: unknown }>('get_web_catalog', {}, { lang });
      if (!r.ok) throw new Error(`get_web_catalog: ${r.code ?? ''} ${r.errorKey ?? ''}`);
      const list = Array.isArray(r.data?.courses) ? r.data.courses : [];
      // one malformed entry never hides the others
      const courses = list.flatMap((c) => {
        const parsed = OdooCourse.safeParse(c);
        return parsed.success ? [parsed.data] : [];
      });
      // an Odoo without S6 sends none
      const categories = (Array.isArray(r.data?.categories) ? r.data.categories : []).flatMap((c) => {
        const parsed = OdooCategory.safeParse(c);
        return parsed.success ? [parsed.data] : [];
      });
      const entry = { at: this.now(), courses, categories, truncated: r.data?.truncated === true };
      this.cache.set(lang, entry);
      return { courses, categories, truncated: entry.truncated, stale: false };
    } catch (e) {
      const old = this.cache.get(lang);
      if (old && this.now() - old.at < STALE_MS) return { courses: old.courses, categories: old.categories, truncated: old.truncated, stale: true };
      throw apiError(e instanceof OdooTransportError && e.inDoubt ? 503 : 502, 'upstream_unavailable');
    }
  }

  /** The chosen courses, in the admin's order. */
  async choices(): Promise<WebCourseRow[]> {
    return database().db.select().from(webCourse).orderBy(asc(webCourse.sequence), asc(webCourse.moodleCourseId));
  }

  /** The courses the student area may show: chosen and published (D1). The database only: an Odoo outage hides none. */
  async offeredIds(): Promise<number[]> {
    return (await database().db.select({ id: webCourse.moodleCourseId }).from(webCourse).where(eq(webCourse.published, true))).map((r) => r.id);
  }

  async choice(moodleCourseId: number): Promise<WebCourseRow | null> {
    const [row] = await database().db.select().from(webCourse).where(eq(webCourse.moodleCourseId, moodleCourseId));
    return row ?? null;
  }

  /** Add or change a choice; a new one goes last. 409 slug_taken when another course has the slug. */
  async save(moodleCourseId: number, v: { published: boolean; slug: string; title: Bilingual; summary: Bilingual }, adminId: number): Promise<WebCourseRow> {
    const set = { ...v, updatedAt: new Date(), updatedBy: adminId };
    try {
      const [row] = await database().db.insert(webCourse)
        .values({ moodleCourseId, ...set, sequence: sql`(select coalesce(max(${webCourse.sequence}), -1) + 1 from ${webCourse})` })
        .onConflictDoUpdate({ target: webCourse.moodleCourseId, set })
        .returning();
      return row!;
    } catch (e) {
      // the primary key is upserted, so the slug is the only unique constraint left to break
      if (pgCode(e) === '23505') throw apiError(409, 'slug_taken');
      throw e;
    }
  }

  async remove(moodleCourseId: number): Promise<boolean> {
    return (await database().db.delete(webCourse).where(eq(webCourse.moodleCourseId, moodleCourseId)).returning()).length > 0;
  }

  /** The new order of every chosen course; 409 order_mismatch unless `ids` is exactly the chosen set. */
  async reorder(ids: number[]): Promise<void> {
    await database().db.transaction(async (tx) => {
      const current = (await tx.select({ id: webCourse.moodleCourseId }).from(webCourse).for('update')).map((r) => r.id);
      if (ids.length !== current.length || new Set(ids).size !== ids.length || !current.every((id) => ids.includes(id))) {
        throw apiError(409, 'order_mismatch');
      }
      for (const [i, id] of ids.entries()) await tx.update(webCourse).set({ sequence: i }).where(eq(webCourse.moodleCourseId, id));
    });
  }

  /**
   * What the public site shows: published choices that Odoo still sells and Moodle does not hide (D12), in order, with
   * the admin's texts (an empty one falls back to Odoo's name) and the "from" price; and their category tree (S6).
   */
  async publicCatalog(lang: Lang) {
    const [rows, odoo] = await Promise.all([this.choices(), this.odooCatalog(lang)]);
    const byId = new Map(odoo.courses.map((c) => [c.moodle_id, c]));
    const shown = rows.flatMap((row) => {
      const course = byId.get(row.moodleCourseId);
      return row.published && course?.visible ? [{ row, slug: row.slug, course }] : [];
    });
    const categories = publicCategories(odoo.categories, shown);
    const leaf = new Map(categories.flatMap((k) => k.courses.map((slug) => [slug, k] as const)));
    return {
      courses: shown.map(({ row, course: c }) => ({
        moodle_id: c.moodle_id,
        slug: row.slug,
        title: row.title[lang] || c.name,
        summary: row.summary[lang] || '',
        // the tree's name; none outside the tree, as Moodle gives a student none for a category it hides
        // (MDL course/externallib.php:2681-2683); an Odoo without S6: its name as before
        category: leaf.get(row.slug)?.name ?? (c.category_id === undefined ? c.category : ''),
        category_id: leaf.get(row.slug)?.id ?? null,
        from: fromPrice(c),
      })),
      categories,
    };
  }
}

/** The Postgres error code behind a Drizzle error (it wraps the driver's in `cause`). */
const pgCode = (e: unknown): string | undefined =>
  (e as { cause?: { code?: string } })?.cause?.code ?? (e as { code?: string })?.code;
