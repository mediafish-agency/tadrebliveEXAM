/**
 * The chosen courses the site shows (the owner's choice of 2026-12-03), and their category tree (S6): exam-site never
 * talks to Odoo, and prices are never copied into the database (03 §3), so it reads the BFF's public catalog
 * (GET /api/catalog?lang=…, CatalogService.publicCatalog) on loopback. An answer is fresh for 60 s; when the BFF fails,
 * the last one serves for up to 24 h (the BFF itself serves Odoo's last answer for 24 h). One request per language at a
 * time.
 */
import { z } from 'zod';
import type { Lang } from '@exam/shared';
import type { SiteCategoryView, SiteCourseView } from '../site-kit/api.js';

const FRESH_MS = 60_000;
const STALE_MS = 24 * 3600_000;
const TIMEOUT_MS = 3000;
/** after a failure, the last answer is served without asking again for this long */
const RETRY_MS = 10_000;

const Course = z.object({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80),
  title: z.string().max(500),
  summary: z.string().max(4000),
  category: z.string().max(500),
  // absent from a BFF without S6
  category_id: z.number().int().positive().nullable().optional(),
  from: z.object({ amount: z.number().finite().nonnegative(), currency_code: z.string().regex(/^[A-Z]{3}$/) }).nullable(),
});
const Category = z.object({
  id: z.number().int().positive(),
  parent: z.number().int().nonnegative(),
  name: z.string().max(500),
  description: z.string().max(2000),
  courses: z.array(Course.shape.slug).max(1000),
});

export interface SiteCatalogAnswer {
  /** when the BFF answered (part of the HTML cache key: a new answer renders anew) */
  at: number;
  courses: SiteCourseView[];
  /** empty from a BFF (or an Odoo) without S6 */
  categories: SiteCategoryView[];
}

export class SiteCatalog {
  private readonly cache = new Map<Lang, SiteCatalogAnswer>();
  private readonly inflight = new Map<Lang, Promise<SiteCatalogAnswer | null>>();
  private readonly failedAt = new Map<Lang, number>();

  /** `apiOrigin`: the BFF on this machine (`http://127.0.0.1:<PORT>`) */
  constructor(
    private readonly apiOrigin: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
    private readonly onError: (error: string) => void = () => {},
  ) {}

  /** The courses in `lang`, at most 60 s old; the last answer (≤ 24 h) when the BFF fails; null when there is none. */
  courses(lang: Lang): Promise<SiteCatalogAnswer | null> {
    const hit = this.cache.get(lang);
    const failed = this.failedAt.get(lang);
    if (hit && this.now() - hit.at < FRESH_MS) return Promise.resolve(hit);
    if (failed !== undefined && this.now() - failed < RETRY_MS) return Promise.resolve(this.usable(hit));
    let p = this.inflight.get(lang);
    if (!p) {
      p = this.fetch(lang).finally(() => this.inflight.delete(lang));
      this.inflight.set(lang, p);
    }
    return p;
  }

  private async fetch(lang: Lang): Promise<SiteCatalogAnswer | null> {
    try {
      const res = await this.fetchImpl(`${this.apiOrigin}/api/catalog?lang=${lang}`, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: 'application/json' } });
      if (res.status !== 200) throw new Error(`catalog answered ${res.status}`);
      const body = (await res.json()) as { courses?: unknown; categories?: unknown };
      if (!Array.isArray(body?.courses)) throw new Error('catalog answer without courses');
      // one malformed entry never hides the others
      const courses = body.courses.flatMap((c) => {
        const r = Course.safeParse(c);
        return r.success ? [r.data] : [];
      });
      const categories = (Array.isArray(body.categories) ? body.categories : []).flatMap((c) => {
        const r = Category.safeParse(c);
        return r.success ? [r.data] : [];
      });
      const answer = { at: this.now(), courses, categories };
      this.cache.set(lang, answer);
      this.failedAt.delete(lang);
      return answer;
    } catch (e) {
      this.onError(String((e as Error)?.message ?? e));
      this.failedAt.set(lang, this.now());
      return this.usable(this.cache.get(lang));
    }
  }

  private usable(old: SiteCatalogAnswer | undefined): SiteCatalogAnswer | null {
    return old && this.now() - old.at < STALE_MS ? old : null;
  }
}
