// Copied from ECMS Pro apps/api/src/site-kit/num.ts (commit 22554e87), unchanged.
/**
 * Numbers read left to right in both languages (docs/DESIGN.md §9.10, owner's rule; docs/SAAS-DESIGN.md §1.5): every
 * number is one `<bdi dir="ltr">` isolate, money is ONE isolate with its currency («350 ج.م», EN «EGP 350»), `%` and
 * signs stay inside the number. Western digits everywhere (the app's rule). Never make the isolate a flex item: callers
 * keep it inside one inline run (a `<span>` in a `.btn` or `.tag`).
 */
import type { Lang } from '@exam/shared';
import { html, join, type SafeHtml } from './html.js';

/** `1140` → '1,140'; `950.5` → '950.50'; at most `decimals` places, none for whole numbers. */
export function formatNumber(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return '';
  const whole = Math.abs(value - Math.round(value)) < 1e-9;
  const fixed = Math.abs(value).toFixed(whole ? 0 : decimals);
  const [int, frac] = fixed.split('.');
  const grouped = (int ?? '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (value < 0 ? '-' : '') + grouped + (frac ? `.${frac}` : '');
}

/** One number (or a number written as text, e.g. '14%', '4:00') as a left-to-right isolate. */
export function num(value: number | string, decimals = 2): SafeHtml {
  const text = typeof value === 'number' ? formatNumber(value, decimals) : value;
  return html`<bdi dir="ltr">${text}</bdi>`;
}

/** The currency label: «ج.م» in Arabic, «EGP» in English. */
export const currencyLabel = (lang: Lang): string => (lang === 'ar' ? 'ج.م' : 'EGP');

/**
 * Money as one isolate. `small` puts the currency in a `<small>` (the plan card's big price): AR «1,140<small>ج.م</small>»
 * (the mock), EN «<small>EGP</small> 1,140».
 */
export function money(amount: number, lang: Lang, opts: { small?: boolean } = {}): SafeHtml {
  const n = formatNumber(amount);
  const cur = currencyLabel(lang);
  if (opts.small) return lang === 'ar' ? html`<bdi dir="ltr">${n}<small>${cur}</small></bdi>` : html`<bdi dir="ltr"><small>${cur}</small> ${n}</bdi>`;
  return html`<bdi dir="ltr">${lang === 'ar' ? `${n} ${cur}` : `${cur} ${n}`}</bdi>`;
}

/**
 * A number inside running text: a run of digits with its separators, an optional leading sign and a trailing `%`
 * («14»، «80»، «4:00»، «10/10/2026»، «14%»، «1,140»). Digits glued to Latin letters («A4», «ST00142») are left alone.
 */
const NUMBER_IN_TEXT = /(?<![A-Za-z0-9])[+−-]?\d+(?:[.,:/]\d+)*%?(?![A-Za-z])/g;

/** Escape `text` and wrap every number in it in a left-to-right isolate (CMS texts on the public sites). */
export function numText(text: string): SafeHtml {
  const parts: (string | SafeHtml)[] = [];
  let last = 0;
  for (const m of text.matchAll(NUMBER_IN_TEXT)) {
    const at = m.index ?? 0;
    if (at > last) parts.push(text.slice(last, at));
    parts.push(num(m[0]));
    last = at + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return join(parts);
}
