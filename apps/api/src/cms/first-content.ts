/**
 * The site's first content (06-delivery-plan.md M3 step 5): the home, about, contact, FAQ, 404 and 500 pages and the
 * header, footer and SEO defaults, in Arabic and English. `npm run content -- seed` (cli/content.ts) adds what is
 * missing as DRAFTS; the owner reviews them in the admin site's preview, edits and publishes them: the pages in the
 * order below, then the header, footer and SEO defaults (publish refuses a link to a page that is not live).
 *
 * Only what the code shows is said: one account on the site and the app (identity/, the app's login), prices on the
 * course pages, activation codes, the app's store ids and privacy policy (the app's moodle.config.json). No phone,
 * WhatsApp or email (the owner adds them in «القوائم والتذييل»), no history, numbers or testimonials.
 */
import { and, eq, ne, or, sql } from 'drizzle-orm';
import { emptyPageDoc, type CmsGlobalKey, type CmsPageKind, type L, type SitePageDoc } from '@exam/shared';
import type { Db } from '../db/db.js';
import { cmsGlobals, cmsPages } from '../db/schema.js';
import { CMS_GLOBAL_SCHEMAS } from './globals-schema.js';
import { validatePageDoc } from './schemas.js';

const l = (ar: string, en: string): L => ({ ar, en });
const link = (ar: string, en: string, href: string) => ({ label: l(ar, en), href });
const same = (s: string): L => l(s, s);

/** The app's stores (moodle.config.json `appstores`: android, ios, windows). */
const PLAY = 'https://play.google.com/store/apps/details?id=live.tadreb.www';
const APP_STORE = 'https://apps.apple.com/app/id1642338652';
const MS_STORE = 'https://apps.microsoft.com/detail/9NC3BTHTZ7PX';
/** The app's privacy policy (moodle.config.json `privacypolicy`). */
const PRIVACY = 'https://api.tadreb.live/privacy-policy';

type Section = SitePageDoc['sections'][number];
const section = (id: string, type: Section['type'], variant: string, data: object, anchor: string | null = null): Section =>
  ({ id, type, variant, anchor, data }) as Section;
const doc = (title: L, description: L, sections: Section[]): SitePageDoc =>
  ({ ...emptyPageDoc(), sections, seo: { ...emptyPageDoc().seo, title, description } });

const appBand = (id: string) => section(id, 'cta-band', 'brand', {
  title: l('حمّل تطبيق تدريب لايف', 'Get the tadreb.live app'),
  text: l('حسابك وكورساتك على موبايلك.', 'Your account and courses on your phone.'),
  primary: { label: same('Google Play'), href: PLAY },
  secondary: { label: same('App Store'), href: APP_STORE },
  whatsapp: null,
}, 'app');

const prose = (id: string, ar: string, en: string) => section(id, 'rich-text', 'narrow', { body: l(ar, en) });

export interface FirstPage {
  slug: string;
  kind: CmsPageKind;
  title: L;
  doc: SitePageDoc;
}

/** In the order they can be published: a page links only to pages above it (the FAQ before the contact page). */
export const FIRST_PAGES: readonly FirstPage[] = [
  {
    slug: 'home', kind: 'home', title: l('الرئيسية', 'Home'),
    doc: doc(l('كورسات وامتحانات أونلاين', 'Online courses and exams'), l(
      'اختر كورسك من تدريب لايف واشترك فيه، وادخل بنفس حسابك على الموقع والتطبيق.',
      'Choose your course on tadreb.live, subscribe, and use the same account on the site and the app.',
    ), [
      section('homehero1', 'hero', 'centered', {
        eyebrow: l('كورسات وامتحانات أونلاين', 'Online courses and exams'),
        title: l('كورساتك وامتحاناتك في مكان واحد', 'Your courses and exams in one place'),
        subtitle: l(
          'اختر الكورس واشترك فيه، وادخل بنفس حسابك على الموقع وعلى تطبيق تدريب لايف.',
          'Choose a course, subscribe, and sign in with the same account on the site and in the tadreb.live app.',
        ),
        primary: link('تصفّح الكورسات', 'Browse courses', '#courses'),
        secondary: link('حمّل التطبيق', 'Get the app', '#app'),
        media: null,
        badges: [{ icon: 'smartphone', text: l('حساب واحد للموقع والتطبيق', 'One account for the site and the app') }],
        flow: [],
      }),
      section('homecourses1', 'courses', 'cards', {
        title: l('اختر الكورس المناسب لك', 'Choose your course'),
        subtitle: l('افتح أي كورس لتعرف تفاصيله وأسعاره.', 'Open a course to see its details and prices.'),
      }, 'courses'),
      section('homesteps1', 'steps', 'row', {
        title: l('كيف تبدأ', 'How to start'), subtitle: l('', ''),
        items: [
          { icon: 'user-plus', when: l('', ''), title: l('أنشئ حسابك', 'Create your account'),
            text: l('سجّل برقم موبايلك، ونفس الحساب يعمل على الموقع والتطبيق.', 'Sign up with your mobile number. The same account works on the site and the app.') },
          { icon: 'book-open', when: l('', ''), title: l('اختر الكورس', 'Choose a course'),
            text: l('تصفّح الكورسات وقارن تفاصيلها وأسعارها.', 'Browse the courses and compare their details and prices.') },
          { icon: 'credit-card', when: l('', ''), title: l('اشترك', 'Subscribe'),
            text: l('ادفع بإحدى طرق الدفع المتاحة، أو فعّل اشتراكك بكود تفعيل.', 'Pay with one of the available methods, or activate with an activation code.') },
          { icon: 'file-check', when: l('', ''), title: l('ادخل الامتحانات', 'Take the exams'),
            text: l('ادخل امتحانات كورسك من حسابك.', "Take your course's exams from your account.") },
        ],
      }),
      appBand('homeapp1'),
    ]),
  },
  {
    slug: 'about', kind: 'about', title: l('من نحن', 'About us'),
    doc: doc(l('', ''), l(
      'تعرّف على تدريب لايف: كورسات وامتحانات أونلاين بحساب واحد على الموقع والتطبيق.',
      'About tadreb.live: online courses and exams with one account on the site and the app.',
    ), [
      prose('aboutbody1', [
        'تدريب لايف منصة للكورسات والامتحانات الأونلاين. تختار الكورس وتشترك فيه، ثم تذاكر وتمتحن من حسابك على التطبيق أو على الموقع.',
        '## ما تجده عندنا',
        '- كورسات تعرض تفاصيلها قبل أن تشترك.\n- امتحانات أونلاين داخل الكورسات.\n- حساب واحد برقم موبايلك، يعمل على الموقع والتطبيق.\n- اشتراك بطرق الدفع المتاحة أو بكود تفعيل.',
        '## حمّل التطبيق',
        `تطبيق تدريب لايف متاح على [Google Play](${PLAY}) و [App Store](${APP_STORE}) و [Microsoft Store](${MS_STORE}).`,
      ].join('\n\n'), [
        'tadreb.live is a platform for online courses and exams. You choose a course and subscribe, then study and take exams from your account in the app or on the site.',
        '## What you get',
        '- Courses that show their details before you subscribe.\n- Online exams inside the courses.\n- One account with your mobile number, on the site and the app.\n- Subscriptions with the available payment methods or an activation code.',
        '## Get the app',
        `The tadreb.live app is on [Google Play](${PLAY}), the [App Store](${APP_STORE}) and the [Microsoft Store](${MS_STORE}).`,
      ].join('\n\n')),
      section('aboutcta1', 'cta-band', 'light', {
        title: l('اختر الكورس المناسب لك', 'Find your course'), text: l('', ''),
        primary: link('تصفّح الكورسات', 'Browse courses', '/#courses'), secondary: null, whatsapp: null,
      }),
    ]),
  },
  {
    slug: 'faq', kind: 'standard', title: l('الأسئلة الشائعة', 'FAQ'),
    doc: doc(l('', ''), l(
      'إجابات عن الحساب وكلمة المرور والأسعار والاشتراك وتطبيق تدريب لايف.',
      'Answers about your account, password, prices, subscriptions and the tadreb.live app.',
    ), [
      section('faqlist1', 'faq', 'accordion', {
        // no «تواصل معنا» link yet: the contact page has no phone or email and points back here
        title: l('', ''), jsonLd: true, more: null,
        items: [
          { q: l('هل أحتاج حسابًا جديدًا للموقع؟', 'Do I need a new account for the site?'),
            a: l('لا. [سجّل الدخول](/learn/login) برقم موبايلك وكلمة المرور التي تستخدمها في تطبيق تدريب لايف، وستجد حسابك نفسه.',
              'No. [Sign in](/learn/login) with the mobile number and password you use in the tadreb.live app, and you will find the same account.') },
          { q: l('نسيت كلمة المرور، ماذا أفعل؟', 'I forgot my password. What do I do?'),
            a: l('افتح [استعادة كلمة المرور](/learn/forgot) وأدخل رقم موبايلك، وسيصلك كود تحقق لتختار كلمة مرور جديدة.',
              'Open [Reset your password](/learn/forgot) and enter your mobile number. You will get a verification code to choose a new password.') },
          { q: l('كيف أعرف سعر الكورس؟', "How do I see a course's price?"),
            a: l('افتح صفحة الكورس من [الكورسات](/#courses) لترى سعره. بعض الأسعار تظهر بعد تسجيل الدخول.',
              "Open the course's page from [Courses](/#courses) to see its price. Some prices show after you sign in.") },
          { q: l('كيف أشترك في كورس؟', 'How do I subscribe to a course?'),
            a: l('اختر الكورس، ثم ادفع بإحدى طرق الدفع المتاحة عند الاشتراك، أو فعّل اشتراكك بكود تفعيل.',
              'Choose the course, then pay with one of the methods offered when you subscribe, or activate it with an activation code.') },
          { q: l('أين أجد تطبيق تدريب لايف؟', 'Where can I get the tadreb.live app?'),
            a: l(`على [Google Play](${PLAY}) لأجهزة Android، و [App Store](${APP_STORE}) لأجهزة iPhone، و [Microsoft Store](${MS_STORE}) لأجهزة Windows.`,
              `On [Google Play](${PLAY}) for Android, the [App Store](${APP_STORE}) for iPhone, and the [Microsoft Store](${MS_STORE}) for Windows.`) },
        ],
      }),
    ]),
  },
  {
    slug: 'contact', kind: 'contact', title: l('تواصل معنا', 'Contact us'),
    doc: doc(l('', ''), l(
      'تحتاج مساعدة؟ اقرأ الأسئلة الشائعة، أو استعد كلمة المرور، أو حمّل تطبيق تدريب لايف.',
      'Need help? Read the FAQ, reset your password, or get the tadreb.live app.',
    ), [
      section('contacthelp1', 'feature-grid', 'cards', {
        title: l('', ''), subtitle: l('', ''), columns: 3,
        items: [
          { icon: 'circle-help', title: l('الأسئلة الشائعة', 'Common questions'),
            text: l('إجابات عن الحساب والاشتراك والتطبيق.', 'Answers about your account, subscriptions and the app.'),
            link: link('اقرأ الإجابات', 'Read the answers', '/faq'), bullets: [] },
          { icon: 'key-round', title: l('مشكلة في الدخول؟', "Can't sign in?"),
            text: l('نسيت كلمة المرور؟ غيّرها بكود يصل إلى رقم موبايلك.', 'Forgot your password? Change it with a code sent to your mobile number.'),
            link: link('استعادة كلمة المرور', 'Reset your password', '/learn/forgot'), bullets: [] },
          { icon: 'smartphone', title: l('تطبيق تدريب لايف', 'The tadreb.live app'),
            text: l('تابع كورساتك من موبايلك بنفس حسابك.', 'Follow your courses on your phone with the same account.'),
            link: link('حمّل التطبيق', 'Get the app', '#app'), bullets: [] },
        ],
      }),
      appBand('contactapp1'),
    ]),
  },
  {
    // slugs and titles as the admin's system pages screen creates them (system-pages.page.ts)
    slug: '404', kind: 'system_404', title: l('الصفحة غير موجودة', 'Page not found'),
    doc: doc(l('', ''), l('', ''), [prose('notfound1',
      'ربما تغيّر رابط الصفحة أو حُذفت. ارجع إلى [الصفحة الرئيسية](/) أو [تصفّح الكورسات](/#courses).',
      'The page may have moved or been removed. Go back to the [home page](/) or [browse the courses](/#courses).')]),
  },
  {
    slug: '500', kind: 'system_500', title: l('حدث خطأ في الموقع', 'Something went wrong'),
    doc: doc(l('', ''), l('', ''), [prose('servererr1',
      'حدث خطأ مؤقت عندنا. حاول مرة أخرى بعد قليل، أو ارجع إلى [الصفحة الرئيسية](/).',
      'Something went wrong on our side. Try again in a moment, or go back to the [home page](/).')]),
  },
];

const about = link('من نحن', 'About us', '/about');
const faq = link('الأسئلة الشائعة', 'FAQ', '/faq');
const contact = link('تواصل معنا', 'Contact us', '/contact');

export const FIRST_GLOBALS: { readonly [K in 'nav' | 'footer' | 'seo_defaults']: unknown } = {
  nav: { items: [link('الكورسات', 'Courses', '/#courses'), faq, about, contact], cta: null },
  footer: {
    columns: [
      { title: l('تدريب لايف', 'tadreb.live'), links: [about, faq, contact, link('سياسة الخصوصية', 'Privacy policy', PRIVACY)] },
      { title: l('حسابك', 'Your account'), links: [link('دخول', 'Sign in', '/learn/login'), link('نسيت كلمة المرور؟', 'Forgot your password?', '/learn/forgot')] },
      { title: l('حمّل التطبيق', 'Get the app'), links: [
        { label: same('Google Play'), href: PLAY }, { label: same('App Store'), href: APP_STORE }, { label: same('Microsoft Store'), href: MS_STORE },
      ] },
    ],
    legalLine: l('', ''),
    poweredBy: true,
  },
  seo_defaults: {
    // empty: the shared rule «{page} | تدريب لايف» (site-kit seo.ts documentTitle)
    titleTemplate: l('', ''),
    description: l(
      'كورسات وامتحانات أونلاين من تدريب لايف، بحساب واحد على الموقع والتطبيق.',
      'Online courses and exams from tadreb.live, with one account on the site and the app.',
    ),
    ogImageMediaId: null,
    verification: {},
  },
};

/** Kinds a site has one of (pages.service.ts SINGLETON_KINDS). */
const SINGLETON_KINDS: readonly CmsPageKind[] = ['home', 'system_404', 'system_500'];

/**
 * Add each first page and global that does not exist yet, as a draft (one transaction). Never touches an existing
 * one: a page with the same address (or one waiting in a draft), another page of a one-per-site kind, a global saved
 * before. Returns what it added and what it left alone.
 */
export async function seedFirstContent(db: Db): Promise<{ added: string[]; kept: string[] }> {
  const added: string[] = [];
  const kept: string[] = [];
  await db.transaction(async (tx) => {
    for (const p of FIRST_PAGES) {
      const draft = validatePageDoc(p.doc);
      const [clash] = await tx.select({ id: cmsPages.id }).from(cmsPages).where(or(
        eq(cmsPages.slug, p.slug),
        sql`${cmsPages.draft} -> '_meta' ->> 'slug' = ${p.slug}`,
        SINGLETON_KINDS.includes(p.kind) ? and(eq(cmsPages.kind, p.kind), ne(cmsPages.status, 'archived')) : undefined,
      )).limit(1);
      if (clash) kept.push(`page ${p.slug}`);
      else {
        await tx.insert(cmsPages).values({ slug: p.slug, kind: p.kind, title: p.title, draft });
        added.push(`page ${p.slug}`);
      }
    }
    for (const [key, value] of Object.entries(FIRST_GLOBALS) as [CmsGlobalKey, unknown][]) {
      const draft = CMS_GLOBAL_SCHEMAS[key].parse(value);
      const [row] = await tx.insert(cmsGlobals).values({ key, draft }).onConflictDoNothing().returning({ key: cmsGlobals.key });
      (row ? added : kept).push(`global ${key}`);
    }
  });
  return { added, kept };
}
