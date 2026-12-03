// Copied from ECMS Pro packages/shared/src/i18n.ts (commit 22554e87), unchanged.
/** Bilingual label. Arabic (ar-EG) is the primary language, English secondary. */
export type L = { ar: string; en: string };
export type Lang = 'ar' | 'en';
export const LANGS: readonly Lang[] = ['ar', 'en'] as const;
export const DEFAULT_LANG: Lang = 'ar';
export const TIMEZONE = 'Africa/Cairo';
export const CURRENCY = 'EGP';

export function tr(l: L | undefined | null, lang: Lang): string {
  if (!l) return '';
  return l[lang] || l.ar || l.en;
}

/**
 * The Arabic counted-noun form of n (docs/ARABIC-STYLE.md rule 10, when a sentence has to count): 1 «يوم واحد»,
 * 2 «يومان / يومين», 3–10 «أيام», 11–99 «يومًا», 100+ by its last two digits (100–102 «يوم»). The texts hold each
 * wording per form (`<base>.<form>`); English uses `one` / `other` only. Shared by the SPA (signup, «اشتراك المركز»)
 * and site-kit; site.js (a plain script) keeps a copy.
 */
export type CountForm = 'one' | 'two' | 'few' | 'many' | 'other';
export function arCountForm(n: number): CountForm {
  const k = Math.abs(Math.trunc(n));
  if (k === 1) return 'one';
  if (k === 2) return 'two';
  const r = k % 100;
  if (k >= 100) return r >= 3 && r <= 10 ? 'few' : r >= 11 ? 'many' : 'other';
  if (k >= 3 && k <= 10) return 'few';
  if (k >= 11) return 'many';
  return 'other';
}
export const countForm = (n: number, lang: Lang): CountForm => (lang === 'ar' ? arCountForm(n) : Math.abs(n) === 1 ? 'one' : 'other');
