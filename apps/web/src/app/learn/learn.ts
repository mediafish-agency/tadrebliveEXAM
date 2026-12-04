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

/** The app's tile and cover colours, by id % 10 (APP theme/globals.custom.scss $core-course-image-background) */
const COLORS = ['#AF1D1D', '#1565C0', '#2E7D32', '#7B1FA2', '#00838F', '#E65100', '#4527A0', '#AD1457', '#00695C', '#F57F17'];
export const colorOf = (id: number): string => COLORS[id % COLORS.length]!;

const locale = (lang: Lang) => (lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB');

/** APP course-list-item: `total_amount | number:'1.2-2'` */
export const money = (amount: number, lang: Lang): string =>
  new Intl.NumberFormat(locale(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);

/**
 * APP coreFormatDate's default, core.strftimedaydatetime: "%A, %d %B %Y, %I:%M %p" (ar: "%A، %d %B %Y، %I:%M %p"),
 * in the browser's time zone as the app uses the device's. Latin digits in Arabic too (core/i18n.ts).
 */
export function dayDateTime(seconds: number, lang: Lang): string {
  const f = new Intl.DateTimeFormat(locale(lang), { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
  const p = Object.fromEntries(f.formatToParts(new Date(seconds * 1000)).map((x) => [x.type, x.value]));
  const sep = lang === 'ar' ? '، ' : ', ';
  const period = lang === 'ar' ? p['dayPeriod'] : p['dayPeriod']?.toUpperCase();
  return `${p['weekday']}${sep}${p['day']} ${p['month']} ${p['year']}${sep}${p['hour']}:${p['minute']} ${period}`;
}
