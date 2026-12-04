// Copied from ECMS Pro apps/api/src/site-kit/i18n.ts (commit 22554e87), changed: exam's chrome texts only (no plans, forms, consent, sign-in, blog or help); the course page's, the courses block's and the category pages'.
/**
 * The chrome texts of the public site: everything site-kit prints around the CMS content (skip link, menus, the built-in
 * 404 / 500 used until the CMS pages are published). Arabic is Egyptian Modern Standard Arabic (verbal nouns on controls,
 * imperatives in marketing CTAs and instructions). Placeholders `{{n}}` are filled by `fill()`; numbers go through num()
 * where they are rendered. The editable texts (nav, footer, announcement) come from cms_globals.
 */
import type { L, Lang } from '@exam/shared';
import { join, type HtmlValue, type SafeHtml } from './html.js';

const l = (ar: string, en: string): L => ({ ar, en });

export const CHROME = {
  skip: l('انتقل إلى المحتوى', 'Skip to content'),
  menu: l('القائمة', 'Menu'),
  mainNav: l('القائمة الرئيسية', 'Main'),
  /** the logo link's name: the visible brand text first (WCAG 2.5.3 label in name), then where it goes */
  homeLabel: l('{{product}} {{tagline}}، الصفحة الرئيسية', '{{product}} {{tagline}}, home'),
  tagline: l('الكورسات والامتحانات', 'Courses and exams'),
  langName: l('العربية', 'English'),
  signin: l('دخول', 'Sign in'),
  announcement: l('إعلان', 'Announcement'),
  announcementTag: l('جديد', 'New'),
  soon: l('قريبًا', 'Coming soon'),
  footerAbout: l(
    'اشترك في كورسات تدريب لايف وادخل امتحاناتها من الموقع أو من التطبيق، بالحساب نفسه.',
    'Subscribe to tadreb.live courses and take their exams on the website or in the app, with the same account.',
  ),
  social: l('حساباتنا', 'Follow us'),

  /* blocks */
  before: l('قبل {{product}}', 'Before {{product}}'),
  after: l('مع {{product}}', 'With {{product}}'),
  step: l('الخطوة {{n}}', 'Step {{n}}'),
  playVideo: l('تشغيل الفيديو: {{title}}', 'Play the video: {{title}}'),
  yes: l('متاح', 'Included'),
  no: l('غير متاح', 'Not included'),
  partial: l('جزئي', 'Partly'),
  /** a Markdown table's scroll frame, named by its columns */
  tableLabel: l('جدول: {{cols}}', 'Table: {{cols}}'),
  /** the flow line under the hero's picture */
  flow: l('خطوات البدء', 'How it works'),
  faq: l('الأسئلة الشائعة', 'Frequently asked questions'),

  /* system pages */
  notFoundTitle: l('الصفحة غير موجودة', 'Page not found'),
  notFoundBody: l('ربما تغيّر رابط هذه الصفحة أو حُذفت. يمكنك العودة إلى الصفحة الرئيسية.', 'This page may have moved or been removed. Go back to the home page.'),
  homePage: l('الصفحة الرئيسية', 'Home page'),
  errorTitle: l('حدث خطأ', 'Something went wrong'),
  errorBody: l('تعذّر عرض هذه الصفحة الآن. حاول مرة أخرى بعد قليل.', 'This page cannot be shown right now. Try again in a moment.'),
  retry: l('إعادة المحاولة', 'Try again'),
  /* the course page (site-kit/course.ts) */
  priceFrom: l('يبدأ من {{price}}', 'From {{price}}'),
  pricesAfterLogin: l('تظهر الأسعار بعد تسجيل الدخول', 'Prices are shown after you sign in'),
  courseCta: l('سجّل الدخول للاشتراك', 'Sign in to subscribe'),
  /* the courses block (blocks/data.ts) */
  courses: l('الكورسات', 'Courses'),
  noCourses: l('لا توجد كورسات منشورة بعد. انشرها من شاشة «الكورسات» لتظهر هنا.', 'No published courses yet. Publish them on the Courses screen to show them here.'),
  /* the category pages (site-kit/category.ts) */
  categories: l('تصنيفات الكورسات', 'Course categories'),
  breadcrumb: l('مسار التنقل', 'Breadcrumb'),
  courseCount: l('عدد الكورسات: {{n}}', 'Courses: {{n}}'),
  noCategoryCourses: l('لا توجد كورسات حاليًا.', 'No courses yet.'),
} as const satisfies Record<string, L>;

export type ChromeKey = keyof typeof CHROME;

/** The text of `key` in `lang`, with `{{name}}` placeholders filled. */
export function t(key: ChromeKey, lang: Lang, vars: Readonly<Record<string, string | number>> = {}): string {
  return fill(CHROME[key][lang], vars);
}

/** The text of `key` as HTML: its words escaped, each `{{name}}` replaced by a fragment (a num() isolate, a link …). */
export function tHtml(key: ChromeKey, lang: Lang, vars: Readonly<Record<string, HtmlValue>>): SafeHtml {
  return join(CHROME[key][lang].split(/(\{\{\w+\}\})/).map((part) => {
    const m = /^\{\{(\w+)\}\}$/.exec(part);
    return m && Object.hasOwn(vars, m[1]!) ? vars[m[1]!]! : part;
  }));
}

/** Fill `{{name}}` placeholders (unknown names stay as they are). */
export function fill(template: string, vars: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (all, k: string) => (Object.hasOwn(vars, k) ? String(vars[k]) : all));
}

/**
 * The trimmed text of an L in `lang` ('' when empty). No fallback to the other language: publish refuses an incomplete
 * language, and an Arabic text inside an English page would be mislabelled.
 */
export const tl = (v: L | null | undefined, lang: Lang): string => (v ? (v[lang] || '').trim() : '');
