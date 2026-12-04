import type { Lang } from '../core/i18n';

/** GET /api/learn/categories[/:id] (apps/api/src/learn/learn.controller.ts) */
export interface LearnPrice {
  group_id: number | false;
  group_name: string;
  total_amount: number;
  currency_symbol: string;
}

export interface LearnCourse {
  id: number;
  /** Moodle's formatted strings: HTML entities and spans (shown with [innerHTML], as the app's core-format-text) */
  fullname: string;
  displayname: string;
  shortname: string;
  category_name: string;
  image: string | null;
  teachers: string[];
  startdate: number | null;
  enrolled: boolean;
  progress: number | null;
  hidden: boolean;
  /** the student starred it (APP course-list-item.html:24) */
  favourite: boolean;
  /** not enrolled: the app's enrolment icons after the name (APP enrol-helper getEnrolmentIcons) */
  enrol_icons: ('self' | 'self_key' | 'guest' | 'guest_key' | 'browser' | 'locked')[];
  prices: LearnPrice[];
}

export interface LearnTile {
  id: number;
  name: string;
  image: string | null;
  course_count: number;
}

export interface LearnPage {
  category: { id: number; name: string; description: string; parent: number } | null;
  categories: LearnTile[];
  courses: LearnCourse[];
}

/** GET /api/learn/courses: My courses (S5), the myoverview block's cards, with what its filters and sort read */
export interface LearnMyCourse extends LearnCourse {
  enddate: number | null;
  completed: boolean;
  lastaccess: number | null;
}

/** APP myoverview filters, in its order: the six Moodle's block settings show by default (MDL blocks/myoverview/settings.php) */
export const MY_FILTERS = {
  all: 'learn.filter_all',
  inprogress: 'learn.filter_inprogress',
  future: 'learn.filter_future',
  past: 'learn.filter_past',
  favourite: 'learn.filter_favourites',
  hidden: 'learn.filter_hidden',
} as const;
export type MyFilter = keyof typeof MY_FILTERS;

/** APP myoverview sort options (addon-block-myoverview.html:96-113); short name only when Moodle shows short names */
export const MY_SORTS = { fullname: 'learn.course_name', shortname: 'learn.sort_shortname', lastaccess: 'learn.sort_lastaccess' } as const;
export type MySort = keyof typeof MY_SORTS;

/** GET /api/learn/courses/:id: the app's course summary (APP course/pages/course-summary) */
export interface LearnCourseInfo {
  id: number;
  fullname: string;
  displayname: string;
  shortname: string;
  category_id: number;
  category_name: string;
  image: string | null;
  summary: string;
  startdate: number | null;
  enddate: number | null;
  enrolled: boolean;
  progress: number | null;
  teachers: { id: number; fullname: string; picture: string | null }[];
  customfields: { shortname: string; type: string; name: string; value: string }[];
  /** "Enrol me in this course" rather than "You cannot enrol yourself in this course." */
  can_enrol: boolean;
  /** Odoo get_course_subscription_info; null when Odoo failed: no pricing card */
  subscription: {
    show_price: boolean;
    price: { total_amount: number; currency_symbol: string } | null;
    available_prices: LearnPrice[];
    show_fees_collection: boolean;
    fees_collection_prices: LearnPrice[];
    show_course_bundles: boolean;
    course_bundles: { id: number; name: string; total_courses: number; course_names: string[]; discount_price_in_vat_amount: number; discount_amount: number; currency_symbol: string }[];
    message_key: string;
    message: string;
  } | null;
}

/** The app's tile and cover colours, by id % 10 (APP theme/globals.custom.scss $core-course-image-background) */
const COLORS = ['#AF1D1D', '#1565C0', '#2E7D32', '#7B1FA2', '#00838F', '#E65100', '#4527A0', '#AD1457', '#00695C', '#F57F17'];
export const colorOf = (id: number): string => COLORS[id % COLORS.length]!;

const locale = (lang: Lang) => (lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB');

/**
 * APP `| number:'1.2-2'` (course-list-item, purchase-options): Angular's DecimalPipe with the default LOCALE_ID, which
 * the app never sets, so en-US in Arabic too: Latin digits, "," thousands, "." decimals.
 */
export const money = (amount: number): string => new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);

/**
 * APP CoreTime.userDate, which drops the leading zero of the day and the hour (fixDay, fixHour): the card's start date is
 * core.strftimedaydatetime "%A, %d %B %Y, %I:%M %p" (ar "%A، %d %B %Y، %I:%M %p"), the course page's dates
 * core.strftimedatetime, the same without the weekday (APP reminders/components/date). In the browser's time zone, as
 * the app uses the device's; Latin digits in Arabic too (core/i18n.ts).
 */
export function userDate(seconds: number, lang: Lang, weekday = true): string {
  const f = new Intl.DateTimeFormat(locale(lang), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
  const p = Object.fromEntries(f.formatToParts(new Date(seconds * 1000)).map((x) => [x.type, x.value]));
  const sep = lang === 'ar' ? '، ' : ', ';
  const period = lang === 'ar' ? p['dayPeriod'] : p['dayPeriod']?.toUpperCase();
  const date = `${p['day']} ${p['month']} ${p['year']}${sep}${p['hour']}:${p['minute']} ${period}`;
  // the app's dayjs spells Monday الإثنين, Intl الاثنين
  const day = p['weekday'] === 'الاثنين' ? 'الإثنين' : p['weekday'];
  return weekday ? `${day}${sep}${date}` : date;
}

/** GET /api/learn/courses/:id/contents: the app's course index (APP course/pages/index), quizzes only (D5) */
export interface LearnQuiz {
  id: number;
  /** Moodle's formatted string */
  name: string;
  visible: boolean;
  /** false: restricted, shown dimmed with its availability */
  uservisible: boolean;
  /** false: stealth, counted on the section card but not drawn */
  oncoursepage: boolean;
  /** 0 none, 1 manual, 2 automatic */
  completion: number;
  completiondata: {
    /** 0 incomplete, 1 complete, 2 complete-pass, 3 complete-fail */
    state: number;
    isoverallcomplete: boolean;
    istrackeduser: boolean;
    isautomatic: boolean;
    details: { rulename: string; status: number; description: string }[];
  } | null;
  /** Moodle's labels ("Opens:"…) in the course language */
  dates: { label: string; timestamp: number }[];
  description: string;
  availability: string;
}

export type LearnItem = LearnQuiz | { sub: { id: number; name: string; quizzes: LearnQuiz[] } };

export interface LearnSection {
  id: number;
  /** Moodle's section number */
  section: number;
  name: string;
  summary: string;
  image: string | null;
  items: LearnItem[];
}

export interface LearnContents {
  id: number;
  fullname: string;
  category_id: number | null;
  format: string;
  image: string | null;
  progress: number | null;
  /** Moodle's "Force language" when it is ar or en */
  lang: Lang | null;
  marker: number;
  showactivitydates: boolean;
  showcompletionconditions: boolean;
  sections: LearnSection[];
  /** Odoo's active subscription line (APP subscription-status) */
  status: { start_date: string; end_date: string; start_timestamp: number; end_timestamp: number; renewed_until: string; can_renew: boolean } | null;
  /** APP purchase-options: fees and bundles still to buy */
  purchase: {
    message_key: string;
    fees: LearnPrice[];
    bundles: { id: number; name: string; total_courses: number; course_names: string[]; discount_price_in_vat_amount: number; discount_amount: number; currency_symbol: string }[];
    cheapest: { amount: number; currency: string } | null;
  } | null;
}

export const quizzesOf = (s: LearnSection): LearnQuiz[] => s.items.flatMap((i) => ('sub' in i ? i.sub.quizzes : [i]));

/**
 * APP format/cardsections all-sections.ts buildCard over the section's quizzes: the visible ones are the activities
 * (stealth included), the tracked ones those with completion, done any state but incomplete (a failed quiz counts).
 */
export function sectionCard(s: LearnSection): { activities: number; tracked: number; done: number; percent: number } {
  const visible = quizzesOf(s).filter((q) => q.uservisible && q.visible);
  const tracked = visible.filter((q) => q.completion !== 0);
  const done = tracked.filter((q) => [1, 2, 3].includes(q.completiondata?.state ?? 0)).length;
  return { activities: visible.length, tracked: tracked.length, done, percent: tracked.length ? Math.floor((done / tracked.length) * 100) : 0 };
}

/** APP module-completion.ts:144-152: done unless incomplete or failed; a rule-met override counts */
export const quizDone = (c: LearnQuiz['completiondata']): boolean => !!c && ![0, 3].includes(c.isoverallcomplete ? 1 : c.state);

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…' };
const decode = (s: string): string =>
  s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });

/**
 * APP all-sections.ts:124-125, the card's excerpt: the summary's text on one line (CoreText.cleanTags singleLine),
 * cut at 140 back to a space. The app appends the text "&hellip;" and shows it literally; the web shows "…".
 */
export function excerpt(html: string): string {
  const text = decode(html.replace(/<[^>]*>/g, '')).trim().replace(/\r\n|\r|\n/g, ' ');
  if (text.length <= 140) return text;
  const cut = text.slice(0, 140);
  const space = cut.lastIndexOf(' ');
  return `${space > 0 ? cut.slice(0, space) : cut}…`;
}

const UNITS = [[31_536_000, 'year'], [86_400, 'day'], [3_600, 'hour'], [60, 'min']] as const;

/**
 * APP CoreTime.formatTime(seconds, 2): the first two units that are not zero, largest first (no months or weeks),
 * the singular only for 1, Latin digits. `t` translates learn.year(s)/day(s)/hour(s)/min(s).
 */
export function formatTime(seconds: number, t: (key: string) => string): string {
  const parts: string[] = [];
  let rest = seconds;
  for (const [size, unit] of UNITS) {
    const n = Math.floor(rest / size);
    rest %= size;
    if (n && parts.length < 2) parts.push(`${n} ${t(`learn.${unit}${n === 1 ? '' : 's'}`)}`);
  }
  return parts.join(' ');
}

/** APP subscription-status.ts:33-36, 54-65: the card's colour, inclusive bounds */
export const statusState = (secondsLeft: number): 'ended' | 'urgent' | 'soon' | 'ok' =>
  secondsLeft <= 0 ? 'ended' : secondsLeft <= 86_400 ? 'urgent' : secondsLeft <= 604_800 ? 'soon' : 'ok';

/** APP subscription-status.ts:67-70: the elapsed share of the line, none without a start */
export function elapsed(start: number, end: number, now: number): number | null {
  if (start <= 0 || end - start <= 0) return null;
  return Math.min(100, Math.max(0, Math.round(((now - start) / (end - start)) * 100)));
}

/**
 * APP subscription-status subscriptionDateToMs + CoreTime.userDate core.strftimedate "%d %B %Y": an Odoo date at local
 * midnight (a bare date through Date.parse is UTC, the day before west of it), no leading zero; '' for anything else.
 */
export function dayDate(ymd: string, lang: Lang): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!m) return '';
  return new Intl.DateTimeFormat(locale(lang), { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

// shortcut: Moodle's default grace periods, 0 days (MDL admin/settings/appearance.php coursegraceperiodafter and
// coursegraceperiodbefore, which the app reads with tool_mobile_get_config); read them if production sets others
/** APP courses-helper isPastCourse: completed, or its end date has passed (a course without one never ends) */
export const isPastCourse = (c: Pick<LearnMyCourse, 'completed' | 'enddate'>, now: number): boolean =>
  c.completed || (!!c.enddate && c.enddate * 1000 < now);

/** APP courses-helper isFutureCourse: not past, and not started yet */
export const isFutureCourse = (c: Pick<LearnMyCourse, 'completed' | 'enddate' | 'startdate'>, now: number): boolean =>
  !!c.startdate && !isPastCourse(c, now) && c.startdate * 1000 > now;

const KEEP: Record<MyFilter, (c: LearnMyCourse, now: number) => boolean> = {
  all: (c) => !c.hidden,
  inprogress: (c, now) => !c.hidden && !isPastCourse(c, now) && !isFutureCourse(c, now),
  future: (c, now) => !c.hidden && isFutureCourse(c, now),
  past: (c, now) => !c.hidden && isPastCourse(c, now),
  favourite: (c) => !c.hidden && c.favourite,
  hidden: (c) => c.hidden,
};

/** APP myoverview filterCourses then sortCourses: the filter, the search in the display name, the sort */
export function myCourses(all: readonly LearnMyCourse[], filter: MyFilter, text: string, sort: MySort, now: number): LearnMyCourse[] {
  const q = text.trim().toLowerCase();
  const shown = all.filter((c) => KEEP[filter](c, now) && (!q || c.displayname.toLowerCase().includes(q)));
  if (sort === 'lastaccess') return shown.sort((a, b) => (b.lastaccess || 0) - (a.lastaccess || 0));
  return shown.sort((a, b) => a[sort].toLowerCase().localeCompare(b[sort].toLowerCase()));
}

/** APP myoverview loadSort: sorting by short name is offered only when Moodle shows short names (courselistshortnames) */
export const shortnameSort = (all: readonly LearnMyCourse[]): boolean => {
  const c = all[0];
  return !!c?.displayname && !!c.shortname && c.fullname !== c.displayname;
};
