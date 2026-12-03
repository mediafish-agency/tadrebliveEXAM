// Copied from ECMS Pro apps/api/test/site/fixtures.ts (commit 22554e87), changed: exam's blocks and texts (no plans, settings, posts, mocks or visuals); the catalog of the courses block.
/**
 * Test data of the site specs: the render inputs (globals, media) and a «showcase» page holding EVERY page block in
 * EVERY layout. Built through the shared schema (parsePageDoc), exactly as the CMS stores a page.
 */
import { PAGE_BLOCK_TYPES, SITE_BLOCKS, emptyPageDoc, newSection, parsePageDoc, type BlockDef, type L, type SitePageDoc, type SiteSection } from '@exam/shared';
import type { PlatformRenderInput, PreviewRenderInput, SiteCourseView, SiteGlobalsView, SiteMediaView, SitePageView } from '../../src/site-kit/api.js';

export const l = (ar: string, en: string): L => ({ ar, en });
const link = (ar: string, en: string, href: string) => ({ label: l(ar, en), href });

export const ORIGIN = 'https://exam.tadreb.live';

export const NO_GLOBALS: SiteGlobalsView = { nav: null, footer: null, seoDefaults: null, announcement: null, consentTexts: null, contact: null, social: null };

export const GLOBALS: SiteGlobalsView = {
  nav: {
    items: [{ label: l('الكورسات', 'Courses'), href: '/#courses' }, { label: l('من نحن', 'About us'), href: '/about' }, { label: l('الأسئلة الشائعة', 'FAQ'), href: '/#faq' }],
    cta: link('ابدأ الآن', 'Get started', '/learn/login'),
  } as SiteGlobalsView['nav'],
  footer: null,
  seoDefaults: { titleTemplate: l('', ''), description: l('كورسات وامتحانات أونلاين.', 'Online courses and exams.'), ogImageMediaId: 1, verification: { 'google-site-verification': 'abc-123_XYZ', 'evil"><script>': 'x' } } as unknown as SiteGlobalsView['seoDefaults'],
  announcement: { enabled: true, text: l('امتحانات الشهر متاحة الآن.', 'This month’s exams are open.'), link: link('ادخل الامتحان', 'Take the exam', '/learn/login'), startsAt: null, endsAt: null } as unknown as SiteGlobalsView['announcement'],
  consentTexts: null,
  contact: { email: 'support@tadreb.live', phones: ['+201000000000'] } as unknown as SiteGlobalsView['contact'],
  social: { facebook: 'https://facebook.com/tadreb.live', x: 'javascript:alert(1)' } as unknown as SiteGlobalsView['social'],
};

/** One uploaded image (id 1) with its variants and the 1200×630 OG JPEG. */
export const MEDIA: ReadonlyMap<number, SiteMediaView> = new Map([[1, {
  id: 1, mime: 'image/webp', width: 1600, height: 900,
  variants: [{ w: 640, path: '/files/ab/abc-640.webp', sha256: 'a', bytes: 1 }, { w: 1280, path: '/files/ab/abc-1280.webp', sha256: 'b', bytes: 1 }, { w: 400, path: 'https://evil.example/x.webp', sha256: 'c', bytes: 1 }],
  ogVariant: { w: 1200, h: 630, path: '/files/ab/abc-og.jpg', sha256: 'd', bytes: 1 }, alt: l('طالب يحل امتحانًا', 'A student taking an exam'), focal: null,
} as unknown as SiteMediaView]]);

/* ------------------------------------------------------------------ the showcase page */

/** The data of one block in one layout (every list filled, every picture used). */
function dataOf(type: string, variant: string): Record<string, unknown> {
  const H = l;
  switch (type) {
    case 'hero': return {
      eyebrow: variant === 'centered' ? H('الكورسات', 'Courses') : H('', ''), title: H('ذاكر وامتحن أونلاين', 'Study and take exams online'),
      subtitle: H('امتحانات بتوقيت حقيقي ونتيجة فورية، على الموقع والتطبيق بنفس الحساب.', 'Timed exams with instant results, on the site and the app with one account.'),
      primary: link('ابدأ الآن', 'Get started', '/learn/login'), secondary: link('من نحن', 'About us', '/about'), media: { mediaId: 1 },
      badges: [{ icon: 'check', text: H('نفس حساب التطبيق', 'Your app account') }, { icon: 'check', text: H('نتيجة فورية', 'Instant results') }],
      flow: [H('اختر الكورس', 'Choose a course'), H('اشترك', 'Subscribe'), H('ادخل الامتحان', 'Take the exam')],
    };
    case 'feature-grid': return {
      title: H('كل شيء في مكان واحد', 'Everything in one place'), subtitle: H('', ''), columns: 3,
      items: ['الامتحانات', 'النتائج', 'الاشتراكات'].map((t, i) => ({ icon: ['clipboard-check', 'chart-column', 'wallet'][i], title: H(t, `Item ${i + 1}`), text: H('', ''), link: i === 0 ? link('تفاصيل', 'Details', '/about') : null, bullets: [H('بتوقيت حقيقي', 'Timed'), H('100% أونلاين', '100% online')] })),
    };
    case 'feature-bento': return {
      title: H('ما تحتاجه للمذاكرة', 'What you need to study'), subtitle: H('', ''),
      items: [0, 1, 2, 3, 4].map((i) => ({ icon: 'check', title: H(`ميزة ${i + 1}`, `Feature ${i + 1}`), text: H('نص قصير للميزة.', 'A short feature text.'), media: i === 4 ? { mediaId: 1 } : null, size: i < 2 ? 'l' : 's', link: i === 0 ? { label: H('', ''), href: '/about' } : null, soon: i === 3 })),
    };
    case 'feature-rows': return {
      title: H('بدل الورق', 'Instead of paper'), subtitle: H('', ''),
      items: [
        { title: H('امتحان بتوقيت', 'A timed exam'), text: H('العداد يبدأ من الخادم.', 'The timer starts on the server.'), before: H('امتحان ورقي.', 'A paper exam.'), bullets: [H('يُحفظ تلقائيًا', 'Saved automatically')], media: variant === 'pairs' ? null : { mediaId: 1 }, link: link('تفاصيل', 'Details', '/about') },
        { title: H('نتيجة فورية', 'Instant results'), text: H('تعرف درجتك بعد التسليم.', 'See your grade after you submit.'), before: H('انتظار التصحيح.', 'Waiting for marking.'), bullets: [], media: null, link: null },
      ],
    };
    case 'product-tour': return {
      title: H('جولة', 'Tour'), subtitle: H('', ''),
      tabs: [0, 1].map((i) => ({ label: H(`تبويب ${i + 1}`, `Tab ${i + 1}`), icon: 'clipboard-check', title: H('الامتحان', 'The exam'), text: H('ابدأ الامتحان.', 'Start the exam.'), bullets: [H('سؤال في كل صفحة', 'One question a page')], link: link('تفاصيل', 'Details', '/about'), media: { mediaId: 1 } })),
    };
    case 'steps': return {
      title: H('ابدأ في ثلاث خطوات', 'Get started in three steps'), subtitle: H('', ''),
      items: [0, 1, 2].map((i) => ({ icon: 'check', when: H('', ''), title: H(`الخطوة رقم ${i + 1}`, `Step number ${i + 1}`), text: H('سجّل برقم المحمول.', 'Sign up with your mobile number.') })),
    };
    case 'rich-text': return { body: H('## سياسة\n\nنص مع [رابط](/about) و**تأكيد**.\n\n- بند 1\n- بند 2\n\n| أ | ب |\n|---|---|\n| 1 | 2 |', '## Policy\n\nText with [a link](/about) and **emphasis**.') };
    case 'image': return { media: { mediaId: 1, alt: H('صورة', 'A picture') }, caption: H('الامتحان', 'The exam'), width: 'wide' };
    case 'video': return { youtubeId: 'dQw4w9WgXcQ', title: H('جولة مصورة', 'A video tour'), poster: { mediaId: 1 } };
    case 'comparison': return {
      title: H('مقارنة', 'Comparison'), subtitle: H('', ''), columns: [{ label: H('أونلاين', 'Online'), highlight: true }, { label: H('الورق', 'Paper'), highlight: false }],
      rows: [{ label: H('النتيجة', 'Results'), cells: [{ kind: 'yes', text: H('', '') }, { kind: 'no', text: H('', '') }] }, { label: H('التصحيح', 'Marking'), cells: [{ kind: 'partial', text: H('جزئيًا', 'Partly') }, { kind: 'text', text: H('يدويًا 100%', '100% by hand') }] }],
    };
    case 'logo-strip': return { title: H('شركاؤنا', 'Partners'), logos: [{ media: { mediaId: 1 }, name: 'School A', href: 'https://example.com' }, { media: { mediaId: 99 }, name: 'Missing', href: null }] };
    case 'stats': return {
      title: H('بالأرقام', 'In numbers'),
      items: [{ value: '20', prefix: H('', ''), suffix: H('كورسًا', 'courses'), label: H('كورسات', 'Courses') }, { value: '98.5', prefix: H('', ''), suffix: H('%', '%'), label: H('نسبة', 'A rate') }],
      facts: [{ title: H('حساب واحد', 'One account'), text: H('على الموقع والتطبيق', 'On the site and the app') }],
    };
    case 'testimonials': return {
      title: H('ماذا يقول طلابنا', 'What our students say'),
      items: [{ quote: H('الامتحانات ساعدتني أراجع قبل الامتحان الحقيقي.', 'The exams helped me revise.'), name: H('يوسف أحمد', 'Youssef Ahmed'), role: H('طالب', 'Student'), center: H('الجيزة', 'Giza'), photo: null }, { quote: H('سهل.', 'Easy.'), name: H('سارة', 'Sara'), role: H('', ''), center: H('', ''), photo: { mediaId: 1 } }],
    };
    case 'cta-band': return {
      title: H('ابدأ المذاكرة اليوم', 'Start studying today'), text: H('سجّل برقم المحمول.', 'Sign up with your mobile number.'),
      primary: link('ابدأ الآن', 'Get started', '/learn/login'), secondary: link('من نحن', 'About us', '/about'), whatsapp: link('راسلنا عبر واتساب', 'Message us on WhatsApp', 'https://wa.me/201000000000'),
    };
    case 'faq': return {
      title: H('الأسئلة الشائعة', 'Frequently asked questions'), jsonLd: true, more: link('لم تجد إجابتك؟ تواصل معنا', 'Didn’t find your answer? Contact us', '/contact'),
      items: [{ q: H('هل أستخدم حساب التطبيق؟', 'Do I use my app account?'), a: H('نعم، **نفس الحساب**.', 'Yes, **the same account**.') }, { q: H('هل يعمل على الهاتف؟', 'Does it work on a phone?'), a: H('نعم.', 'Yes.') }],
    };
    case 'courses':
      return { title: H('اختر الكورس المناسب لك', 'Choose your course'), subtitle: H('كورسات بامتحانات بتوقيت حقيقي', 'Courses with timed exams') };
    default: throw new Error(`no showcase data for ${type}`);
  }
}

/** Every page block × every layout (the hero split first: it takes the h1), validated like a CMS document. */
export function showcaseSections(): SiteSection[] {
  const out: SiteSection[] = [];
  const types = ['hero', ...PAGE_BLOCK_TYPES.filter((t) => t !== 'hero')];
  for (const type of types) {
    for (const v of (SITE_BLOCKS[type as keyof typeof SITE_BLOCKS] as BlockDef).variants) {
      const s = newSection(type as SiteSection['type'], `${type.replace(/-/g, '')}${v.value.replace(/-/g, '')}`.slice(0, 24));
      s.variant = v.value as SiteSection['variant'];
      s.data = dataOf(type, v.value) as SiteSection['data'];
      out.push(s);
    }
  }
  return out;
}

/** A page document from sections, validated like the CMS stores it (throws on a schema problem). */
export function docOf(sections: unknown[]): SitePageDoc {
  const r = parsePageDoc({ ...emptyPageDoc(), sections });
  if (!r.success) throw new Error(r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '));
  return r.data;
}

/** The showcase as one page (under the 40-section cap). */
export const showcaseDocs = (): SitePageDoc[] => [docOf(showcaseSections())];

export function page(doc: SitePageDoc, over: Partial<SitePageView> = {}): SitePageView {
  return { id: 1, slug: 'home', kind: 'home', title: l('الرئيسية', 'Home'), langs: ['ar', 'en'], doc, legalVersion: null, publishedAt: '2026-10-08T12:00:00.000Z', ...over };
}

/** The catalog the courses block lists (the BFF's, as site/catalog.ts keeps it): one course without a price line. */
export const COURSES: SiteCourseView[] = [
  { slug: 'physics-3', title: 'فيزياء الصف الثالث', summary: 'مراجعة شاملة', category: 'ثانوي', from: { amount: 250, currency_code: 'EGP' } },
  { slug: 'english', title: 'لغة إنجليزية', summary: '', category: '', from: null },
];

function base(p: SitePageView, lang: 'ar' | 'en' = 'ar') {
  return {
    lang, path: lang === 'ar' ? '/' : '/en', origin: ORIGIN, page: p, globals: GLOBALS, media: MEDIA, courses: COURSES,
    assets: { css: '/site.css?v=12345678', js: '/site.js?v=abcdef01', fonts: { ar: '/media/rubik-arabic-wght-normal-X.woff2' } },
  };
}
export const live = (p: SitePageView, over: Partial<PlatformRenderInput> = {}): PlatformRenderInput => ({ ...base(p, over.lang), preview: false, csp: 'site', ...over });
export const draft = (p: SitePageView, over: Partial<PreviewRenderInput> = {}): PreviewRenderInput => ({ ...base(p, over.lang), preview: true, csp: 'preview', ...over });
