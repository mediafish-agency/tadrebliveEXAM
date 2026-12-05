/**
 * The student area's course catalog by Moodle category (S1, steer of 2026-12-04), with the app's calls and the
 * student's own token (APP core/features/courses/pages/categories/categories.ts fetchCategories, 141-188):
 *   core_course_get_categories {criteria:[{key:'parent',value:0}] | [{key:'id',value:X}], addsubcategories:true}
 *     the whole subtree the student may see; tiles are the direct children, in Moodle's sortorder;
 *   core_course_get_courses_by_field {field:'ids'} for the chosen courses: Moodle leaves out the ones the student may
 *     not see (hidden), so they are never shown (D12). A category page lists the ones directly in it (the root, none);
 *   core_enrol_get_users_courses (APP components/course-list-item cardwithenrol: enrolled, progress, hidden, starred),
 *     the enrolment icons of a course the student is not enrolled in (self and guest ask Moodle), and Odoo
 *     get_courses_subscription_info for the price rows of courses the student is not enrolled in (APP
 *     courses/services/course-prices.ts).
 * Only courses chosen and published at the admin site count, and only the branches that hold one are shown (D1): any
 * other category is 404. moodle_user_id is the session's, never the browser's. `?lang=` is the language the page is
 * shown in (the app sends its current one on every call); the session's when absent.
 *
 * GET /api/learn/courses/:id is the course page of S3, the app's course summary (APP course/pages/course-summary
 * getCourseData, 330-371): core_enrol_get_users_courses (enrolled? progress, dates), core_course_get_courses_by_field
 * {field:'id'} (names, summary, teachers, custom fields, enrolment methods; a student not enrolled gets Moodle's public
 * information only, without dates), core_user_get_users_by_field for the teachers' pictures, core_enrol_get_course_
 * enrolment_methods ("Enrol me" or "You cannot enrol yourself"), and Odoo get_course_subscription_info for the pricing
 * cards (none when Odoo fails, as in the app). The app's core_course_get_courses is left out: it refuses a student,
 * and its answer only lets a manager into the course.
 *
 * GET /api/learn/courses is My courses (S5), the app's myoverview block on its My courses tab (APP addons/block/
 * myoverview, courses-helper getUserCoursesWithOptionsObservable): core_enrol_get_users_courses (only active enrolments
 * in courses the student may see: MDL lib/enrollib.php:955-968, 1113-1116), kept to the chosen courses, then
 * core_course_get_courses_by_field {field:'ids'} for their category chip and display name (the block's default
 * displaycategories). Never cached here, so a course bought a moment ago is listed as soon as Moodle has its enrolment.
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
import { filesHtml, filesPath, MoodleClient, MoodleError, MoodleTransportError } from '../moodle/moodle-client.js';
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
  enrollmentmethods?: string[];
}

/** core_enrol_get_users_courses, what the card adds for an enrolled course (APP course-list-item.html:2, 98) and the course index uses (APP course/pages/index) */
interface MoodleEnrolment {
  id: number;
  fullname?: string;
  shortname?: string;
  displayname?: string;
  category?: number;
  format?: string;
  courseimage?: string;
  overviewfiles?: { fileurl?: string }[];
  progress?: number | null;
  completionusertracked?: boolean;
  hidden?: boolean;
  isfavourite?: boolean;
  startdate?: number;
  enddate?: number;
  /** null when completion is off (MDL enrol/externallib.php:488-501) */
  completed?: boolean | null;
  /** null when never opened */
  lastaccess?: number | null;
  lang?: string;
  marker?: number;
  showactivitydates?: boolean;
  showcompletionconditions?: boolean | null;
}

/** core_course_get_contents, a module: what the quiz card uses (MDL course/externallib.php:276-335) */
interface MoodleModule {
  id: number;
  name: string;
  modname: string;
  visible?: number;
  uservisible?: boolean;
  visibleoncoursepage?: number;
  description?: string;
  availabilityinfo?: string;
  completion?: number;
  completiondata?: {
    state: number;
    isoverallcomplete?: boolean;
    istrackeduser?: boolean;
    isautomatic?: boolean;
    overrideby?: number | null;
    details?: { rulename: string; rulevalue: { status: number; description: string } }[];
  };
  dates?: { label: string; timestamp: number; dataid?: string }[];
  customdata?: string;
}

/** core_course_get_contents, a section (MDL course/externallib.php:206-226); `component` marks a subsection */
interface MoodleSection {
  id: number;
  name: string;
  section: number;
  summary?: string;
  component?: string | null;
  modules?: MoodleModule[];
}

/** core_course_get_courses_by_field {field:'id'}, what the course page adds (MDL course/externallib.php get_course_public_information) */
interface MoodleCourseInfo extends MoodleCourse {
  summary?: string;
  enddate?: number;
  contacts?: { id: number; fullname?: string }[];
  customfields?: { type: string; value?: string | null; name: string; shortname: string }[];
}

/** not strict: any other key (moodle_user_id…) is ignored, never used */
export const LearnQuery = z.object({ lang: z.enum(['ar', 'en']).optional() });
export const CategoryId = z.coerce.number().int().positive().max(2 ** 31 - 1);
/** how long a page waits for an Odoo card (OdooClient's own limit is 15 s) before it shows without it */
const ODOO_CARD_MS = 4_000;

/** how long a chosen id that Moodle fails on (a deleted course) is left out before it is tried again */
const DEAD_MS = 10 * 60_000;
/** the app keeps Moodle's enrolment answers 12 h per user (CoreCacheUpdateFrequency.RARELY, authenticated-site.ts:87-91) */
const ICONS_MS = 12 * 3600_000;
/** at most this many courses ask Moodle for their enrolment icons at once */
const ICON_LOOKUPS = 4;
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

/** get_course_subscription_info (mf_course_subscription_call_handler.py _cs_build_response), what the pricing cards show (APP course-summary.html:148-298) */
const Amount = z.object({ total_amount: z.number(), currency_symbol: z.string() });
const GroupAmount = Amount.extend({ group_id: z.union([z.number(), z.literal(false)]), group_name: z.string() });
export const Subscription = z.object({
  show_price: z.boolean(),
  price: Amount.nullable().catch(null),
  available_prices: z.array(GroupAmount),
  show_fees_collection: z.boolean(),
  fees_collection_prices: z.array(GroupAmount),
  show_course_bundles: z.boolean(),
  course_bundles: z.array(z.object({
    id: z.number(),
    name: z.string(),
    total_courses: z.number(),
    course_names: z.array(z.string()),
    // the bundle's published price before VAT; the purchase card drops a bundle without one (APP course-subscription.ts:194-196)
    discount_amount_total: z.number().catch(0),
    discount_price_in_vat_amount: z.number(),
    discount_amount: z.number(),
    currency_symbol: z.string(),
  })),
  // an Odoo older than message_key, or a message that is False: the app shows nothing
  message_key: z.string().catch(''),
  message: z.string().catch(''),
  // older servers: unpaid (APP coursePurchaseOptions reads it as falsy)
  fees_collection_paid: z.boolean().catch(false),
});
type Subscription = z.infer<typeof Subscription>;

/** get_course_subscription_status data (mf_course_subscription_status_call_handler.py:281-311), what the card reads (APP subscription-status.ts) */
const StatusData = z.object({
  subscription: z.object({
    start_date: z.string().catch(''),
    end_date: z.string().catch(''),
    start_timestamp: z.number().catch(0),
    end_timestamp: z.number().catch(0),
    renewed_until: z.string().catch(''),
    course_id: z.number().optional().catch(undefined),
    renewal: z.object({ can_renew: z.boolean() }).nullish().catch(null),
  }).nullable(),
});

/** D5: quiz modules only; mod_bubblesheetquiz is a paper exam, out of scope */
const QUIZ = 'quiz';
/** APP course.ts treatAvailablityInfo: the "show more" item of Moodle's restriction list goes */
const SHOW_MORE = /<li[^>]*data-action=["']showmore["'][^>]*>[\s\S]*?<\/li>/gi;
const sectionIdOf = (m: MoodleModule): number => {
  try {
    return Number((JSON.parse(m.customdata ?? '{}') as { sectionid?: unknown }).sectionid) || 0;
  } catch {
    return 0;
  }
};

/** a quiz as the card draws it (APP components/module); Moodle's HTML on the files proxy */
const quizOf = (m: MoodleModule) => ({
  id: m.id,
  name: m.name,
  visible: m.visible !== 0,
  uservisible: m.uservisible !== false,
  // stealth: counted on the section card, never drawn (APP all-sections.ts:118, course-section.html:85)
  oncoursepage: m.visibleoncoursepage !== 0,
  completion: m.completion ?? 0,
  // APP course.ts:618-625: kept only for a tracked activity
  completiondata: m.completion && m.completiondata
    ? {
        state: m.completiondata.state,
        isoverallcomplete: m.completiondata.isoverallcomplete === true,
        istrackeduser: m.completiondata.istrackeduser !== false,
        isautomatic: m.completiondata.isautomatic === true,
        details: (m.completiondata.details ?? []).map((d) => ({ rulename: d.rulename, status: d.rulevalue.status, description: d.rulevalue.description })),
      }
    : null,
  dates: (m.dates ?? []).map((d) => ({ label: d.label, timestamp: d.timestamp })),
  description: filesHtml(m.description ?? ''),
  // Moodle links each activity it names (MDL availability/info.php format_info); the app opens those inside, the web
  // has no page for them yet (X1), so the name stays as text
  availability: filesHtml((m.availabilityinfo ?? '').replace(SHOW_MORE, '').replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, '$1')),
});

type Quiz = ReturnType<typeof quizOf>;

/**
 * core_course_get_contents as the app folds it (APP course.ts:939-958: a subsection takes its module's place), then D5:
 * quizzes only, and a section without one is left out. A section the student may not enter comes with no modules
 * (MDL course/externallib.php:416-417), so it is left out too; the fake stealth section (-1) the app never shows.
 */
export function quizSections(all: MoodleSection[]) {
  const subs = new Map(all.filter((x) => x.component).map((x) => [x.id, x]));
  const quizzes = (ms: MoodleModule[] = []) => ms.filter((m) => m.modname === QUIZ).map(quizOf);
  return all
    .filter((x) => !x.component && x.id !== -1)
    .map((x) => ({
      id: x.id,
      section: x.section,
      name: x.name,
      summary: filesHtml(x.summary ?? ''),
      // APP all-sections.ts getSectionImage: the summary's first image
      image: firstImage(x.summary),
      items: (x.modules ?? []).flatMap((m): (Quiz | { sub: { id: number; name: string; quizzes: Quiz[] } })[] => {
        if (m.modname === QUIZ) return [quizOf(m)];
        const sub = subs.get(sectionIdOf(m));
        if (!sub || sub.component !== `mod_${m.modname}`) return [];
        const q = quizzes(sub.modules);
        return q.length ? [{ sub: { id: sub.id, name: sub.name, quizzes: q } }] : [];
      }),
    }))
    .filter((x) => x.items.length);
}

/**
 * APP course-subscription.ts coursePurchaseOptions: the fees rows and the bundles with a published price, the
 * cheapest first one of them (no currency check, as the app); null once the fees are paid or with nothing to buy.
 */
export function purchaseOf(s: Subscription | null) {
  if (!s || s.fees_collection_paid) return null;
  const fees = s.show_fees_collection ? s.fees_collection_prices : [];
  const bundles = s.show_course_bundles ? s.course_bundles.filter((b) => b.discount_amount_total > 0) : [];
  if (!fees.length && !bundles.length) return null;
  const cheapest = [
    ...fees.map((f) => ({ amount: f.total_amount, currency: f.currency_symbol })),
    ...bundles.map((b) => ({ amount: b.discount_price_in_vat_amount, currency: b.currency_symbol })),
  ].filter((c) => Number.isFinite(c.amount)).reduce<{ amount: number; currency: string } | null>((m, c) => (!m || c.amount < m.amount ? c : m), null);
  return {
    message_key: s.message_key,
    fees: fees.map((f) => ({ group_id: f.group_id, group_name: f.group_name, total_amount: f.total_amount, currency_symbol: f.currency_symbol })),
    bundles: bundles.map((b) => ({ id: b.id, name: b.name, total_courses: b.total_courses, course_names: b.course_names, discount_price_in_vat_amount: b.discount_price_in_vat_amount, discount_amount: b.discount_amount, currency_symbol: b.currency_symbol })),
    cheapest,
  };
}

/** APP course-language-helper extractLang: Moodle's "Force language" when it is one of the app's languages */
const forcedLang = (lang = ''): Lang | null => {
  const l = lang.replace('_', '-');
  return l === 'ar' || l === 'en' ? l : null;
};

/** APP enrol-helper getEnrolmentsByType with the app's enrol handlers: self is "Enrol me", fee and paypal enrol in the browser */
const BROWSER_ENROL = new Set(['fee', 'paypal']);
/** the card's enrolment icons (APP CoreEnrolInfoIcon): self open or with a key, guest open or with a password, other enrolments, the lock */
type EnrolIcon = 'self' | 'self_key' | 'guest' | 'guest_key' | 'browser' | 'locked';
/** APP CoreUtils.isTrueOrOne */
const isOn = (v: unknown): boolean => v === true || v === 'true' || v === 1 || v === '1';

/** fn over items, at most `limit` at a time; the results in the items' order */
async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** APP categories.ts extractImageUrl: the first <img> of the description (a category has no image field) */
const firstImage = (html = ''): string | null => filesPath(/<img[^>]+src=["']([^"']+)["']/i.exec(html)?.[1]?.replace(/&amp;/g, '&'));

/** APP components/course-image setCourseColor: Moodle's course image (its generated pattern included), else the first overview file */
const courseImage = (c: Pick<MoodleCourse, 'courseimage' | 'overviewfiles'>): string | null =>
  filesPath(c.courseimage && !c.courseimage.startsWith('data') ? c.courseimage : c.overviewfiles?.[0]?.fileurl);

/** APP course-list-item, course-summary: the progress bar only for a tracked, non-negative progress */
const progressOf = (e: MoodleEnrolment | undefined): number | null =>
  e && typeof e.progress === 'number' && e.progress >= 0 && e.completionusertracked !== false ? e.progress : null;

/** APP courses.ts getCoursesByField: by sortorder; courses without one go last, the newest id first */
const bySortorder = (a: MoodleCourse, b: MoodleCourse): number =>
  a.sortorder === undefined ? (b.sortorder === undefined ? b.id - a.id : 1) : b.sortorder === undefined ? -1 : a.sortorder - b.sortorder;

@Controller('api/learn')
@UseGuards(LoggedInGuard)
export class LearnController {
  private readonly log = new Logger('learn');
  /** shortcut: kept per process (one BFF process, 03 D9); a shared store if the BFF ever runs as several */
  private readonly dead = new Map<number, number>();
  /**
   * The card's enrolment icons per student and course (self enrolment depends on the student: MDL enrol/self/lib.php
   * get_enrol_info can_self_enrol). The promise is kept, so views at the same moment share one set of calls.
   * shortcut: per process and pruned only of expired entries when large; a shared store if the BFF runs as several.
   */
  private readonly icons = new Map<string, { until: number; icons: Promise<EnrolIcon[]> }>();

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

  /**
   * My courses (S5): the chosen courses the student is enrolled in, as the myoverview block's `card` items (APP
   * course-list-item.html: no teachers, prices or enrolment icons for an enrolled course). Moodle's order: the page
   * filters and sorts, as the block does on the device (APP myoverview.ts filterCourses, sortCourses).
   */
  @Get('courses')
  async mine(@Req() req: Request, @Res({ passthrough: true }) res: Response, @CurrentSession() s: ExamSession, @Query(new ZodPipe(LearnQuery)) q: z.infer<typeof LearnQuery>) {
    const lang = q.lang ?? s.lang;
    const now = Date.now();
    const offered = new Set((await this.catalog.offeredIds()).filter((c) => (this.dead.get(c) ?? 0) < now));
    if (!offered.size) return { courses: [] };
    const [mine, info] = await asStudent(this.sessions, req, res, s, async (t) => {
      const mine = (await this.moodle.call<MoodleEnrolment[]>(t, 'core_enrol_get_users_courses', { userid: s.moodleUserId!, returnusercount: false }, lang))
        .filter((e) => offered.has(e.id));
      // APP courses-helper loadCoursesExtraInfo: the category name and display name of the enrolled courses only
      const info = mine.length ? await this.coursesByIds(t, mine.map((e) => e.id), lang) : [];
      return [mine, new Map(info.map((c) => [c.id, c]))] as const;
    });
    return {
      courses: mine.map((e) => {
        const c = info.get(e.id);
        return {
          id: e.id,
          fullname: e.fullname ?? '',
          displayname: c?.displayname ?? e.displayname ?? e.fullname ?? '',
          shortname: e.shortname ?? '',
          category_name: c?.categoryname ?? '',
          image: courseImage(e),
          teachers: [],
          startdate: e.startdate || null,
          enrolled: true,
          progress: progressOf(e),
          hidden: e.hidden === true,
          favourite: e.isfavourite === true,
          enrol_icons: [],
          prices: [],
          // the block's In progress, Future and Past (APP courses-helper isPastCourse, isFutureCourse) and its sort
          enddate: e.enddate || null,
          completed: e.completed === true,
          lastaccess: e.lastaccess ?? null,
        };
      }),
    };
  }

  @Get('courses/:id')
  async course(
    @Req() req: Request, @Res({ passthrough: true }) res: Response, @CurrentSession() s: ExamSession,
    @Param('id', new ZodPipe(CategoryId)) id: number, @Query(new ZodPipe(LearnQuery)) q: z.infer<typeof LearnQuery>,
  ) {
    const lang = q.lang ?? s.lang;
    if ((this.dead.get(id) ?? 0) >= Date.now() || !(await this.catalog.offeredIds()).includes(id)) throw apiError(404, 'not_found');
    const [c, mine, canEnrol, pictures] = await asStudent(this.sessions, req, res, s, async (t) => {
      const [byField, mine, methods] = await Promise.all([
        this.moodle.call<{ courses?: MoodleCourseInfo[] }>(t, 'core_course_get_courses_by_field', { field: 'id', value: id }, lang),
        this.moodle.call<MoodleEnrolment[]>(t, 'core_enrol_get_users_courses', { userid: s.moodleUserId!, returnusercount: false }, lang),
        this.bestEffort(this.moodle.call<{ type: string; status: unknown }[]>(t, 'core_enrol_get_course_enrolment_methods', { courseid: id }, lang), []),
      ]);
      // a hidden course (D12) is not in Moodle's answer
      const c = byField.courses?.find((x) => x.id === id);
      if (!c) throw apiError(404, 'not_found');
      const canEnrol = methods.some((m) => (m.type === 'self' || BROWSER_ENROL.has(m.type)) && isOn(m.status))
        || (c.enrollmentmethods ?? []).some((type) => BROWSER_ENROL.has(type) && !methods.some((m) => m.type === type));
      // APP course-summary enrichContactProfileImages: a teacher the student may not see keeps their initials
      const ids = (c.contacts ?? []).map((x) => String(x.id));
      const users = ids.length ? await this.bestEffort(this.moodle.call<{ id: number; profileimageurl?: string }[]>(t, 'core_user_get_users_by_field', { field: 'id', values: ids }, lang), []) : [];
      return [c, mine, canEnrol, new Map(users.map((u) => [u.id, filesPath(u.profileimageurl)]))] as const;
    });
    // an expired enrolment is not in core_enrol_get_users_courses (MDL enrol/externallib.php:441): the page is the summary
    const e = mine.find((x) => x.id === id);
    return {
      id: c.id,
      fullname: c.fullname,
      displayname: c.displayname ?? c.fullname,
      shortname: c.shortname,
      category_id: c.categoryid,
      category_name: c.categoryname ?? '',
      image: courseImage(c),
      summary: filesHtml(c.summary ?? ''),
      startdate: e?.startdate || c.startdate || null,
      enddate: e?.enddate || c.enddate || null,
      enrolled: !!e,
      progress: progressOf(e),
      teachers: (c.contacts ?? []).map((x) => ({ id: x.id, fullname: x.fullname ?? '', picture: pictures.get(x.id) ?? null })),
      customfields: (c.customfields ?? []).flatMap((f) => (f.value ? [{ shortname: f.shortname, type: f.type, name: f.name, value: filesHtml(f.value) }] : [])),
      can_enrol: canEnrol,
      // the app's summary waits for these cards (course-summary.ts:205-211): not bounded here
      subscription: await this.odooReadNow('get_course_subscription_info', Subscription, s, id, lang),
    };
  }

  /**
   * A Moodle answer the page can do without (the app ignores these errors), refused or not delivered; an expired token
   * still ends the session. `fellBack` hears of it, so a degraded answer is not cached.
   */
  private async bestEffort<T>(call: Promise<T>, fallback: T, fellBack?: () => void): Promise<T> {
    try {
      return await call;
    } catch (e) {
      if (!(e instanceof MoodleError && !e.invalidToken) && !(e instanceof MoodleTransportError)) throw e;
      fellBack?.();
      return fallback;
    }
  }

  /**
   * GET /api/learn/courses/:id/contents, the app's course index (APP course/pages/index, pages/contents) for an enrolled
   * student: core_enrol_get_users_courses (enrolled? title, format, image, progress, forced language), core_course_get_
   * contents with the app's options (contents.ts:236, course.ts:897-931) reduced to the quizzes (D5), the subscription
   * status line (Odoo get_course_subscription_status) and the purchase options (get_course_subscription_info), hidden
   * for a teacher (APP purchase-options guessIsTeacher: core_course_get_user_administration_options reports). The
   * course view is logged as the app does on opening it (course-format.ts logView). Not enrolled, or no longer: 403
   * not_enrolled, and the page shows the summary instead (the app's course list sends them there).
   */
  @Get('courses/:id/contents')
  async contents(
    @Req() req: Request, @Res({ passthrough: true }) res: Response, @CurrentSession() s: ExamSession,
    @Param('id', new ZodPipe(CategoryId)) id: number, @Query(new ZodPipe(LearnQuery)) q: z.infer<typeof LearnQuery>,
  ) {
    const lang = q.lang ?? s.lang;
    if ((this.dead.get(id) ?? 0) >= Date.now() || !(await this.catalog.offeredIds()).includes(id)) throw apiError(404, 'not_found');
    const [[e, sections, teacher], status, subscription] = await Promise.all([
      asStudent(this.sessions, req, res, s, async (t) => {
        const [mine, sections, admin] = await Promise.all([
          this.moodle.call<MoodleEnrolment[]>(t, 'core_enrol_get_users_courses', { userid: s.moodleUserId!, returnusercount: false }, lang),
          // not enrolled: Moodle refuses the course context (MDL course/externallib.php:153-161), the enrolment says why
          this.moodle.call<MoodleSection[]>(t, 'core_course_get_contents', {
            courseid: id,
            options: [{ name: 'excludemodules', value: false }, { name: 'excludecontents', value: true }, { name: 'includestealthmodules', value: true }],
          }, lang).catch((err: unknown) => err),
          this.bestEffort(this.moodle.call<{ courses?: { id: number; options?: { name: string; available: boolean }[] }[] }>(t, 'core_course_get_user_administration_options', { courseids: [id] }, lang), {}),
        ]);
        const e = mine.find((x) => x.id === id);
        if (!e) throw apiError(403, 'not_enrolled');
        if (sections instanceof Error) throw sections;
        // only once the course has loaded (APP course-format.ts logView): Moodle would log a guest's view too
        await this.bestEffort(this.moodle.call(t, 'core_course_view_course', { courseid: id }, lang), null);
        const teacher = !!admin.courses?.find((c) => c.id === id)?.options?.some((o) => o.name === 'reports' && o.available);
        return [e, sections as MoodleSection[], teacher] as const;
      }),
      this.odooRead('get_course_subscription_status', StatusData, s, id, lang),
      this.odooRead('get_course_subscription_info', Subscription, s, id, lang),
    ]);
    const line = status?.subscription;
    return {
      id,
      fullname: e.fullname ?? '',
      category_id: e.category ?? null,
      format: e.format ?? '',
      image: courseImage(e),
      // APP index.ts:328-342
      progress: progressOf(e),
      lang: forcedLang(e.lang),
      marker: e.marker ?? 0,
      showactivitydates: e.showactivitydates === true,
      showcompletionconditions: e.showcompletionconditions === true,
      sections: quizSections(sections),
      // APP subscription-status.ts:144-158: a line without its end is no card
      status: line?.end_timestamp
        ? {
            start_date: line.start_date, end_date: line.end_date, start_timestamp: line.start_timestamp, end_timestamp: line.end_timestamp,
            renewed_until: line.renewed_until, can_renew: !!line.renewal?.can_renew && !!line.course_id,
          }
        : null,
      purchase: teacher ? null : purchaseOf(subscription),
    };
  }

  /**
   * One Odoo read of the course page: null when Odoo fails, refuses or answers in an unexpected shape, so its card does
   * not show (APP course-summary loadCourseSubscriptionInfo, course-subscription.ts getCourseSubscriptionStatus).
   */
  private async odooRead<S extends z.ZodType>(callname: 'get_course_subscription_info' | 'get_course_subscription_status', schema: S, s: ExamSession, id: number, lang: Lang): Promise<z.infer<S> | null> {
    // the course index: the app's index loads these cards on their own, beside the page; here a slow Odoo only costs
    // the card, not the page (the summary uses odooReadNow, as the app's summary waits for them)
    // (shortcut: the late answer is dropped; a separate endpoint would let the card arrive later, as in the app)
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((done) => {
      timer = setTimeout(() => {
        this.log.warn({ msg: `${callname} too slow`, after_ms: ODOO_CARD_MS });
        done(null);
      }, ODOO_CARD_MS);
    });
    return Promise.race([this.odooReadNow(callname, schema, s, id, lang), late]).finally(() => clearTimeout(timer));
  }

  private async odooReadNow<S extends z.ZodType>(callname: 'get_course_subscription_info' | 'get_course_subscription_status', schema: S, s: ExamSession, id: number, lang: Lang): Promise<z.infer<S> | null> {
    try {
      const r = await this.odoo.call(callname, { moodle_user_id: s.moodleUserId, moodle_course_id: id }, { lang, deviceToken: s.deviceToken() });
      if (!r.ok) {
        this.log.warn({ msg: `${callname} refused`, code: r.code, reason: r.errorKey });
        return null;
      }
      const p = schema.safeParse(r.data);
      if (!p.success) this.log.warn({ msg: `${callname}: unexpected answer`, issues: p.error.issues.slice(0, 3).map((i) => i.path.join('.')) });
      return p.success ? p.data : null;
    } catch (e) {
      if (!(e instanceof OdooTransportError)) throw e;
      this.log.warn({ msg: `${callname} unreachable`, kind: e.kind });
      return null;
    }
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
    const icons = await asStudent(this.sessions, req, res, s, (t) =>
      mapLimit(here, ICON_LOOKUPS, async (c) => (enrolled.has(c.id) ? [] : this.cachedIcons(s.moodleUserId!, t, c, lang))));
    return {
      category: current ? { id: current.id, name: current.name, description: filesHtml(current.description ?? ''), parent: current.parent } : null,
      categories: cats
        .filter((c) => c.parent === (id ?? 0) && live.has(c.id))
        .sort((a, b) => a.sortorder - b.sortorder)
        // the courses the student finds directly inside (the app counts Moodle's coursecount, hidden and unchosen included)
        .map((c) => ({ id: c.id, name: c.name, image: firstImage(c.description), course_count: courses.filter((x) => x.categoryid === c.id).length })),
      courses: here.map((c, i) => {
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
          progress: progressOf(e),
          hidden: e?.hidden === true,
          // APP course-list-item.html:24 the star; the icons after the name when not enrolled (:34)
          favourite: e?.isfavourite === true,
          enrol_icons: icons[i]!,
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

  /**
   * APP enrol-helper getEnrolmentIcons: each type's own icons (self: one per kind of active instance, open or with a
   * key; guest: its first active instance's), then "Other enrolments" for a fee or paypal type, else the lock. Only self
   * and guest ask Moodle, so a course without them costs no call; an answer Moodle refuses adds no icon.
   */
  private async enrolIcons(t: string, c: MoodleCourse, lang: Lang): Promise<{ icons: EnrolIcon[]; partial: boolean }> {
    const types = [...new Set(c.enrollmentmethods ?? [])];
    const icons: EnrolIcon[] = [];
    let partial = false;
    const answer = <T>(call: Promise<T>, fallback: T) => this.bestEffort(call, fallback, () => (partial = true));
    if (types.includes('self') || types.includes('guest')) {
      const methods = (await answer(this.moodle.call<{ id: number; type: string; status: unknown }[]>(t, 'core_enrol_get_course_enrolment_methods', { courseid: c.id }, lang), []))
        .filter((m) => isOn(m.status));
      const self = await Promise.all(methods.filter((m) => m.type === 'self').map((m) =>
        answer(this.moodle.call<{ enrolpassword?: string }>(t, 'enrol_self_get_instance_info', { instanceid: m.id }, lang), null)));
      if (self.some((x) => x && !x.enrolpassword)) icons.push('self');
      if (self.some((x) => x?.enrolpassword)) icons.push('self_key');
      const guest = methods.find((m) => m.type === 'guest');
      const info = guest && (await answer(this.moodle.call<{ instanceinfo?: { passwordrequired?: boolean } }>(t, 'enrol_guest_get_instance_info', { instanceid: guest.id }, lang), null));
      if (info?.instanceinfo) icons.push(info.instanceinfo.passwordrequired ? 'guest_key' : 'guest');
    }
    if (types.some((x) => BROWSER_ENROL.has(x))) icons.push('browser');
    return { icons: icons.length ? icons : ['locked'], partial };
  }

  /**
   * enrolIcons, kept ICONS_MS per student and course when it asks Moodle (self or guest); an answer built on a failed
   * call, or a failure, is not kept.
   */
  private cachedIcons(userId: number, t: string, c: MoodleCourse, lang: Lang): Promise<EnrolIcon[]> {
    const types = [...new Set(c.enrollmentmethods ?? [])].sort();
    if (!types.includes('self') && !types.includes('guest')) return this.enrolIcons(t, c, lang).then((a) => a.icons);
    const key = `${userId}:${c.id}:${types.join()}`;
    const now = Date.now();
    const hit = this.icons.get(key);
    if (hit && hit.until > now) return hit.icons;
    if (this.icons.size > 10_000) for (const [k, v] of this.icons) if (v.until <= now) this.icons.delete(k);
    const answer = this.enrolIcons(t, c, lang);
    const icons = answer.then((a) => a.icons);
    this.icons.set(key, { until: now + ICONS_MS, icons });
    answer.then((a) => a.partial && this.icons.get(key)?.icons === icons && this.icons.delete(key), () => this.icons.get(key)?.icons === icons && this.icons.delete(key));
    return icons;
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
