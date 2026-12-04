/**
 * The website's course offer (03 D4): the courses chosen at admin.exam.tadreb.live (`web_course`) joined with Odoo's
 * public catalog (`get_web_catalog`, mf_lms_exam_web): names, categories and every online-subscription price line.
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
});
export type OdooCourse = z.infer<typeof OdooCourse>;

export interface OdooCatalog {
  courses: OdooCourse[];
  truncated: boolean;
  /** served from an older answer because Odoo failed just now */
  stale: boolean;
}

/** The lowest total of a course's lines: what a visitor sees as "from" (03 D4). */
export function fromPrice(c: OdooCourse): { amount: number; currency_symbol: string; currency_code: string } | null {
  const lowest = [...c.prices].sort((a, b) => a.total_amount - b.total_amount)[0];
  return lowest ? { amount: lowest.total_amount, currency_symbol: lowest.currency_symbol, currency_code: lowest.currency_code } : null;
}

@Injectable()
export class CatalogService {
  private readonly cache = new Map<Lang, { at: number; courses: OdooCourse[]; truncated: boolean }>();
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
    if (hit && this.now() - hit.at < maxAgeMs) return Promise.resolve({ courses: hit.courses, truncated: hit.truncated, stale: false });
    let p = this.inflight.get(lang);
    if (!p) {
      p = this.fetch(lang).finally(() => this.inflight.delete(lang));
      this.inflight.set(lang, p);
    }
    return p;
  }

  private async fetch(lang: Lang): Promise<OdooCatalog> {
    try {
      const r = await this.odoo.call<{ courses?: unknown; truncated?: unknown }>('get_web_catalog', {}, { lang });
      if (!r.ok) throw new Error(`get_web_catalog: ${r.code ?? ''} ${r.errorKey ?? ''}`);
      const list = Array.isArray(r.data?.courses) ? r.data.courses : [];
      // one malformed entry never hides the others
      const courses = list.flatMap((c) => {
        const parsed = OdooCourse.safeParse(c);
        return parsed.success ? [parsed.data] : [];
      });
      const entry = { at: this.now(), courses, truncated: r.data?.truncated === true };
      this.cache.set(lang, entry);
      return { courses, truncated: entry.truncated, stale: false };
    } catch (e) {
      const old = this.cache.get(lang);
      if (old && this.now() - old.at < STALE_MS) return { courses: old.courses, truncated: old.truncated, stale: true };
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
   * the admin's texts (an empty one falls back to Odoo's name) and the "from" price.
   */
  async publicCourses(lang: Lang) {
    const [rows, odoo] = await Promise.all([this.choices(), this.odooCatalog(lang)]);
    const byId = new Map(odoo.courses.map((c) => [c.moodle_id, c]));
    return rows.flatMap((row) => {
      const c = byId.get(row.moodleCourseId);
      if (!row.published || !c?.visible) return [];
      return [{
        moodle_id: c.moodle_id,
        slug: row.slug,
        title: row.title[lang] || c.name,
        summary: row.summary[lang] || '',
        category: c.category,
        from: fromPrice(c),
      }];
    });
  }
}

/** The Postgres error code behind a Drizzle error (it wraps the driver's in `cause`). */
const pgCode = (e: unknown): string | undefined =>
  (e as { cause?: { code?: string } })?.cause?.code ?? (e as { code?: string })?.code;
