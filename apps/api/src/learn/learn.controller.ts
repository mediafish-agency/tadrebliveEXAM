/**
 * The student area's course catalog by Moodle category (S1, steer of 2026-12-04), with the app's calls and the
 * student's own token (APP core/features/courses/pages/categories/categories.ts fetchCategories, 141-188):
 *   core_course_get_categories {criteria:[{key:'parent',value:0}] | [{key:'id',value:X}], addsubcategories:true}
 *     the whole subtree the student may see; tiles are the direct children, in Moodle's sortorder;
 *   core_course_get_courses_by_field {field:'ids'} for the chosen courses: Moodle leaves out the ones the student may
 *     not see (hidden), so they are never shown (D12). A category page lists the ones directly in it (the root, none);
 *   core_enrol_get_users_courses (APP components/course-list-item cardwithenrol: enrolled, progress, hidden) and Odoo
 *     get_courses_subscription_info for the price rows of courses the student is not enrolled in (APP
 *     courses/services/course-prices.ts).
 * Only courses chosen and published at the admin site count, and only the branches that hold one are shown (D1): any
 * other category is 404. moodle_user_id is the session's, never the browser's. `?lang=` is the language the page is
 * shown in (the app sends its current one on every call); the session's when absent.
 */
import { Controller, Get, Logger, Module, Param, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { apiError } from '../core/http/errors.js';
import { ZodPipe } from '../core/http/zod.pipe.js';
import { asStudent } from '../moodle/as-student.js';
import type { Lang } from '../identity/identity.service.js';
import { filesHtml, filesPath, MoodleClient, MoodleError } from '../moodle/moodle-client.js';
import { OdooClient, OdooTransportError } from '../odoo/odoo-client.js';
import { CurrentSession, LoggedInGuard } from '../session/session.guard.js';
import { type ExamSession, SessionService } from '../session/session.service.js';

/** core_course_get_categories, the fields the app uses (APP courses.ts CoreCategoryData) */
interface MoodleCategory {
  id: number;
  name: string;
  description?: string;
  parent: number;
  sortorder: number;
  path: string;
}

/** core_course_get_courses_by_field, the fields the course card uses (APP course-list-item) */
interface MoodleCourse {
  id: number;
  fullname: string;
  displayname?: string;
  shortname: string;
  categoryid: number;
  categoryname?: string;
  sortorder?: number;
  startdate?: number;
  courseimage?: string;
  overviewfiles?: { fileurl?: string }[];
  contacts?: { fullname?: string }[];
}

/** core_enrol_get_users_courses, what the card adds for an enrolled course (APP course-list-item.html:2, 98) */
interface MoodleEnrolment {
  id: number;
  progress?: number | null;
  completionusertracked?: boolean;
  hidden?: boolean;
}

/** not strict: any other key (moodle_user_id…) is ignored, never used */
const LearnQuery = z.object({ lang: z.enum(['ar', 'en']).optional() });
const CategoryId = z.coerce.number().int().positive().max(2 ** 31 - 1);
/** how long a chosen id that Moodle fails on (a deleted course) is left out before it is tried again */
const DEAD_MS = 10 * 60_000;
/** Odoo refuses more than 200 ids in one call (_CS_MAX_BULK_COURSES, mf_course_subscription_call_handler.py:43) */
const PRICE_BATCH = 200;
/** one course of get_courses_subscription_info; a price row keeps what the card shows */
const CoursePrices = z.object({
  enable_online_subscriptions: z.boolean(),
  available_prices: z.array(z.object({
    group_id: z.union([z.number(), z.literal(false)]),
    group_name: z.string(),
    total_amount: z.number(),
    currency_symbol: z.string(),
  })),
});
type Price = z.infer<typeof CoursePrices>['available_prices'][number];

/** APP categories.ts extractImageUrl: the first <img> of the description (a category has no image field) */
const firstImage = (html = ''): string | null => filesPath(/<img[^>]+src=["']([^"']+)["']/i.exec(html)?.[1]?.replace(/&amp;/g, '&'));

/** APP components/course-image setCourseColor: Moodle's course image (its generated pattern included), else the first overview file */
const courseImage = (c: MoodleCourse): string | null =>
  filesPath(c.courseimage && !c.courseimage.startsWith('data') ? c.courseimage : c.overviewfiles?.[0]?.fileurl);

/** APP courses.ts getCoursesByField: by sortorder; courses without one go last, the newest id first */
const bySortorder = (a: MoodleCourse, b: MoodleCourse): number =>
  a.sortorder === undefined ? (b.sortorder === undefined ? b.id - a.id : 1) : b.sortorder === undefined ? -1 : a.sortorder - b.sortorder;

@Controller('api/learn')
@UseGuards(LoggedInGuard)
export class LearnController {
  private readonly log = new Logger('learn');
  /** shortcut: kept per process (one BFF process, 03 D9); a shared store if the BFF ever runs as several */
  private readonly dead = new Map<number, number>();

  constructor(
    private readonly catalog: CatalogService,
    private readonly moodle: MoodleClient,
    private readonly odoo: OdooClient,
    private readonly sessions: SessionService,
  ) {}

  @Get('categories')
  root(@Req() req: Request, @Res({ passthrough: true }) res: Response, @CurrentSession() s: ExamSession, @Query(new ZodPipe(LearnQuery)) q: z.infer<typeof LearnQuery>) {
    return this.page(req, res, s, null, q.lang ?? s.lang);
  }

  @Get('categories/:id')
  category(
    @Req() req: Request, @Res({ passthrough: true }) res: Response, @CurrentSession() s: ExamSession,
    @Param('id', new ZodPipe(CategoryId)) id: number, @Query(new ZodPipe(LearnQuery)) q: z.infer<typeof LearnQuery>,
  ) {
    return this.page(req, res, s, id, q.lang ?? s.lang);
  }

  private async page(req: Request, res: Response, s: ExamSession, id: number | null, lang: Lang) {
    const now = Date.now();
    const offered = (await this.catalog.offeredIds()).filter((c) => (this.dead.get(c) ?? 0) < now);
    if (!offered.length) {
      if (id) throw apiError(404, 'not_found');
      return { category: null, categories: [], courses: [] };
    }
    const [cats, courses, mine] = await asStudent(this.sessions, req, res, s, (t) => Promise.all([
      this.moodle.call<MoodleCategory[]>(t, 'core_course_get_categories', { criteria: [{ key: id ? 'id' : 'parent', value: id ?? 0 }], addsubcategories: true }, lang),
      this.coursesByIds(t, offered, lang),
      id ? this.moodle.call<MoodleEnrolment[]>(t, 'core_enrol_get_users_courses', { userid: s.moodleUserId!, returnusercount: false }, lang) : [],
    ]));
    const byId = new Map(cats.map((c) => [c.id, c]));
    // every category on the way down to a course the student may see (D1)
    const live = new Set(courses.flatMap((c) => (byId.get(c.categoryid)?.path ?? '').split('/').filter(Boolean).map(Number)));
    const current = id ? byId.get(id) : undefined;
    if (id && (!current || !live.has(id))) throw apiError(404, 'not_found');

    const here = id ? courses.filter((c) => c.categoryid === id).sort(bySortorder) : [];
    const enrolled = new Map(mine.map((e) => [e.id, e]));
    const prices = await this.prices(s, here.filter((c) => !enrolled.has(c.id)).map((c) => c.id), lang);
    return {
      category: current ? { id: current.id, name: current.name, description: filesHtml(current.description ?? ''), parent: current.parent } : null,
      categories: cats
        .filter((c) => c.parent === (id ?? 0) && live.has(c.id))
        .sort((a, b) => a.sortorder - b.sortorder)
        // the courses the student finds directly inside (the app counts Moodle's coursecount, hidden and unchosen included)
        .map((c) => ({ id: c.id, name: c.name, image: firstImage(c.description), course_count: courses.filter((x) => x.categoryid === c.id).length })),
      courses: here.map((c) => {
        const e = enrolled.get(c.id);
        return {
          id: c.id,
          fullname: c.fullname,
          displayname: c.displayname ?? c.fullname,
          shortname: c.shortname,
          category_name: c.categoryname ?? '',
          image: courseImage(c),
          teachers: (c.contacts ?? []).flatMap((t) => (t.fullname ? [t.fullname] : [])),
          startdate: c.startdate ?? null,
          enrolled: !!e,
          // the card's progress bar and dimming (APP course-list-item.html:98, 2)
          progress: e && typeof e.progress === 'number' && e.progress >= 0 && e.completionusertracked !== false ? e.progress : null,
          hidden: e?.hidden === true,
          prices: prices.get(c.id) ?? [],
        };
      }),
    };
  }

  /**
   * The chosen courses the student may see: one 'ids' call. Moodle fails that call whole when one id is no longer a
   * course (MDL lib/external/classes/util.php validate_courses with keepfails: a PHP Error, so no errorcode), so a
   * failed call is halved until each dead id is alone; it is dropped, logged for the admin to remove, and left out of
   * the next calls for DEAD_MS, so many deleted courses cost their 2n-1 calls once, not on every page view.
   */
  private async coursesByIds(t: string, ids: number[], lang: Lang): Promise<MoodleCourse[]> {
    try {
      return (await this.moodle.call<{ courses?: MoodleCourse[] }>(t, 'core_course_get_courses_by_field', { field: 'ids', value: ids.join(',') }, lang)).courses ?? [];
    } catch (e) {
      // a Moodle exception (invalidtoken, a bad parameter…) has an errorcode and fails the page as any other call
      if (!(e instanceof MoodleError) || e.errorcode !== 'Error') throw e;
      if (ids.length === 1) {
        this.log.warn({ msg: 'chosen course failed in Moodle (deleted?)', moodle_id: ids[0] });
        this.dead.set(ids[0]!, Date.now() + DEAD_MS);
        return [];
      }
      const half = Math.ceil(ids.length / 2);
      return (await Promise.all([this.coursesByIds(t, ids.slice(0, half), lang), this.coursesByIds(t, ids.slice(half), lang)])).flat();
    }
  }

  /** The price rows per course, as the app's card shows them: none at all when Odoo fails (APP course-prices.ts). */
  private async prices(s: ExamSession, ids: number[], lang: Lang): Promise<Map<number, Price[]>> {
    const out = new Map<number, Price[]>();
    for (let i = 0; i < ids.length; i += PRICE_BATCH) {
      try {
        const r = await this.odoo.call<{ courses?: Record<string, unknown> }>(
          'get_courses_subscription_info',
          { moodle_user_id: s.moodleUserId, moodle_course_ids: ids.slice(i, i + PRICE_BATCH) },
          { lang, deviceToken: s.deviceToken() },
        );
        if (!r.ok) {
          this.log.warn({ msg: 'get_courses_subscription_info refused', code: r.code, reason: r.errorKey });
          continue;
        }
        for (const [k, v] of Object.entries(r.data?.courses ?? {})) {
          const p = CoursePrices.safeParse(v);
          if (p.success && p.data.enable_online_subscriptions) out.set(Number(k), p.data.available_prices);
        }
      } catch (e) {
        if (!(e instanceof OdooTransportError)) throw e;
        this.log.warn({ msg: 'get_courses_subscription_info unreachable', kind: e.kind });
      }
    }
    return out;
  }
}

@Module({ imports: [CatalogModule], controllers: [LearnController] })
export class LearnModule {}
