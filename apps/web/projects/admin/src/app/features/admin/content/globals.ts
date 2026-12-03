// Copied from ECMS Pro apps/web/src/app/features/admin/content/globals.ts (commit 22554e87), changed: no signup_texts (exam has no such global).
/**
 * The site-wide content `cms_globals` (@exam/shared cms.ts CMS_GLOBAL_KEYS): the empty shape of each key, the merge of
 * a stored draft onto it (a key never saved, or saved by an older version, still opens with every field), and the
 * browser-side checks run before a draft is saved (the API re-checks everything). Pure; globals.spec.ts.
 */
import {
  VERIFICATION_META_NAMES, VERIFICATION_VALUE_RE, isSafeHref,
  type AnnouncementGlobal, type CmsGlobalKey, type CmsNavLink, type ConsentTextsGlobal, type ContactGlobal, type FooterGlobal, type L, type NavGlobal,
  type SeoDefaultsGlobal, type SocialGlobal,
} from '@exam/shared';

export interface GlobalShapes {
  nav: NavGlobal;
  footer: FooterGlobal;
  seo_defaults: SeoDefaultsGlobal;
  announcement: AnnouncementGlobal;
  consent_texts: ConsentTextsGlobal;
  contact: ContactGlobal;
  social: SocialGlobal;
}

const e = (): L => ({ ar: '', en: '' });

/** A new, empty value of each global. */
export const EMPTY_GLOBALS: { [K in CmsGlobalKey]: () => GlobalShapes[K] } = {
  nav: () => ({ items: [], cta: null }),
  footer: () => ({ columns: [], legalLine: e(), poweredBy: true }),
  seo_defaults: () => ({ titleTemplate: e(), description: e(), ogImageMediaId: null, verification: {} }),
  announcement: () => ({ enabled: false, text: e(), link: null, startsAt: null, endsAt: null }),
  consent_texts: () => ({
    version: 1, title: e(), body: e(), acceptAll: e(), rejectAll: e(), customize: e(), save: e(), necessary: e(), analytics: e(), marketing: e(), settingsLink: e(),
  }),
  contact: () => ({ phones: [], whatsapp: null, email: null, address: e(), hours: e() }),
  social: () => ({ facebook: null, instagram: null, youtube: null, linkedin: null, tiktok: null, x: null }),
};

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isL = (v: unknown): boolean => isObj(v) && typeof v['ar'] === 'string' && typeof v['en'] === 'string' && Object.keys(v).length === 2;

/**
 * `raw` laid over `shape`: every key of the shape is present and of the shape's kind; an `L` is always `{ar, en}`;
 * arrays and nullable values come from `raw` when they have the right kind; keys the shape does not know are dropped.
 */
export function mergeShape<T>(shape: T, raw: unknown): T {
  if (isL(shape)) {
    const r = isObj(raw) ? raw : {};
    return { ar: typeof r['ar'] === 'string' ? r['ar'] : '', en: typeof r['en'] === 'string' ? r['en'] : '' } as T;
  }
  if (Array.isArray(shape)) return (Array.isArray(raw) ? raw : shape) as T;
  if (isObj(shape)) {
    const r = isObj(raw) ? raw : {};
    // an open map (verification tags): any string values
    if (!Object.keys(shape).length) return (isObj(raw) ? Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === 'string')) : {}) as T;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(shape)) out[k] = mergeShape(v, r[k]);
    return out as T;
  }
  if (shape === null) return (raw === undefined ? null : raw) as T;
  return (typeof raw === typeof shape ? raw : shape) as T;
}

export const normalizeGlobal = <K extends CmsGlobalKey>(key: K, raw: unknown): GlobalShapes[K] => mergeShape(EMPTY_GLOBALS[key](), raw);

/* ------------------------------------------------------------------ checks */

const HTTPS_RE = /^https:\/\/[^\s]+$/;
export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** the WhatsApp number of the contact global: international digits, e.g. 201000000000 (the API's rule) */
export const WHATSAPP_RE = /^\+?[0-9]{8,15}$/;
/** a phone as shown on the site: digits, spaces, + and - (the API's rule) */
export const PHONE_RE = /^\+?[0-9][0-9 -]{5,19}$/;

function linkProblems(links: readonly CmsNavLink[], path: string, depth = 0): string[] {
  const out: string[] = [];
  links.forEach((l, i) => {
    if (!isSafeHref(l.href)) out.push(`${path}.${i}.href`);
    if (l.children?.length) {
      if (depth > 0) out.push(`${path}.${i}.children`);
      else out.push(...linkProblems(l.children, `${path}.${i}.children`, depth + 1));
    }
  });
  return out;
}

/**
 * Paths of the values the API refuses on SAVE (an unsafe link, a bad e-mail or phone, an unknown verification tag, an
 * end before the start…): they keep the draft from being sent. Empty texts are fine in a draft: publish asks for them
 * (requiredGlobalTexts).
 */
export function globalProblems<K extends CmsGlobalKey>(key: K, value: GlobalShapes[K]): string[] {
  switch (key) {
    case 'nav': {
      const v = value as NavGlobal;
      const out = linkProblems(v.items, 'items');
      if (v.cta && !isSafeHref(v.cta.href)) out.push('cta.href');
      return out;
    }
    case 'footer':
      return (value as FooterGlobal).columns.flatMap((c, i) => linkProblems(c.links, `columns.${i}.links`, 1));
    case 'seo_defaults': {
      const v = value as SeoDefaultsGlobal;
      return Object.entries(v.verification).flatMap(([name, val]) =>
        (VERIFICATION_META_NAMES as readonly string[]).includes(name) && VERIFICATION_VALUE_RE.test(val) ? [] : [`verification.${name}`]);
    }
    case 'announcement': {
      const v = value as AnnouncementGlobal;
      const out: string[] = [];
      if (v.link && !isSafeHref(v.link.href)) out.push('link.href');
      if (v.startsAt && v.endsAt && Date.parse(v.endsAt) <= Date.parse(v.startsAt)) out.push('endsAt');
      return out;
    }
    case 'consent_texts': {
      const v = value as ConsentTextsGlobal;
      return Number.isInteger(v.version) && v.version >= 1 ? [] : ['version'];
    }
    case 'contact': {
      const v = value as ContactGlobal;
      const out = v.phones.flatMap((p, i) => (PHONE_RE.test(p) ? [] : [`phones.${i}`]));
      if (v.whatsapp && !WHATSAPP_RE.test(v.whatsapp)) out.push('whatsapp');
      if (v.email && !EMAIL_RE.test(v.email)) out.push('email');
      return out;
    }
    case 'social':
      return Object.entries(value as SocialGlobal).flatMap(([k, url]) => (url && !(HTTPS_RE.test(url) && isSafeHref(url)) ? [k] : []));
  }
  return [];
}

/* ------------------------------------------------------------------ publish */

const each = (list: unknown, prefix: string, field: string): string[] => (Array.isArray(list) ? list.map((_, i) => `${prefix}.${i}.${field}`) : []);

/**
 * The texts publish requires in BOTH languages (the marketing site is Arabic and English), as dotted paths — the
 * API's rule (cms/globals-schema.ts requiredGlobalTexts): every menu link's label, the footer columns' titles and
 * links, the announcement's text (and its link label) when it is on, every consent text. Paths not listed may stay empty.
 */
export function requiredGlobalTexts<K extends CmsGlobalKey>(key: K, value: GlobalShapes[K]): string[] {
  switch (key) {
    case 'nav': {
      const v = value as NavGlobal;
      return [...each(v.items, 'items', 'label'), ...v.items.flatMap((it, i) => each(it.children, `items.${i}.children`, 'label')), ...(v.cta ? ['cta.label'] : [])];
    }
    case 'footer': {
      const v = value as FooterGlobal;
      return [...each(v.columns, 'columns', 'title'), ...v.columns.flatMap((c, i) => each(c.links, `columns.${i}.links`, 'label'))];
    }
    case 'announcement': {
      const v = value as AnnouncementGlobal;
      return v.enabled ? ['text', ...(v.link ? ['link.label'] : [])] : [];
    }
    case 'consent_texts':
      return ['title', 'body', 'acceptAll', 'rejectAll', 'customize', 'save', 'necessary', 'analytics', 'marketing', 'settingsLink'];
    default:
      return [];
  }
}

const textAt = (root: unknown, path: string): L | null => {
  let cur: unknown = root;
  for (const step of path.split('.')) cur = cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[step] : undefined;
  return isL(cur) ? (cur as L) : null;
};

/** `<path>:<lang>` of every required text that is empty (the completeness marks and the publish check). */
export function missingGlobalTexts<K extends CmsGlobalKey>(key: K, value: GlobalShapes[K]): Set<string> {
  const out = new Set<string>();
  for (const path of requiredGlobalTexts(key, value)) {
    const t = textAt(value, path);
    for (const lang of ['ar', 'en'] as const) if (!t || !t[lang].trim()) out.add(`${path}:${lang}`);
  }
  return out;
}
