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

/** APP course-list-item: `total_amount | number:'1.2-2'` */
export const money = (amount: number, lang: Lang): string =>
  new Intl.NumberFormat(locale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);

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
