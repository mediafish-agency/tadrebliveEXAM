// Copied from ECMS Pro apps/web/src/app/core/i18n/pipes.ts (commit 22554e87), changed: only the pipes the site editor uses (num, appDate, l); appDate 'date' | 'datetime' with Intl's 12-hour clock.
import { Pipe, type PipeTransform, inject } from '@angular/core';
import type { L } from '@exam/shared';
import { I18nService } from './i18n.service';
import { ltrNumber } from './ltr-number';

export { ltrNumber };

const fmtCache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>();
function nf(locale: string, opts: Intl.NumberFormatOptions): Intl.NumberFormat {
  const k = 'n' + locale + JSON.stringify(opts);
  if (!fmtCache.has(k)) fmtCache.set(k, new Intl.NumberFormat(locale, opts));
  return fmtCache.get(k) as Intl.NumberFormat;
}
function df(locale: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const k = 'd' + locale + JSON.stringify(opts);
  if (!fmtCache.has(k)) fmtCache.set(k, new Intl.DateTimeFormat(locale, { timeZone: 'Africa/Cairo', ...opts }));
  return fmtCache.get(k) as Intl.DateTimeFormat;
}

/**
 * Intl's ar-EG puts a RIGHT-TO-LEFT MARK after each «/», which turns «04/10/2026» into «2026/10/04» on screen in the
 * Arabic UI. Without the marks the digits and slashes form one number run, so every date reads «04/10/2026».
 */
const plain = (s: string): string => s.replace(/[‎‏؜]/g, '');

/** Plain number; `'percent'` appends «%», `'signed'` prefixes «+» on positives. Usage: {{ n | num }} */
@Pipe({ name: 'num', pure: false })
export class NumPipe implements PipeTransform {
  private i18n = inject(I18nService);
  transform(v: number | null | undefined, maxFrac = 2, affix?: 'percent' | 'signed'): string {
    if (v === null || v === undefined) return '';
    const n = Number(v);
    const s = (affix === 'signed' && n > 0 ? '+' : '') + nf(this.i18n.locale(), { maximumFractionDigits: maxFrac }).format(n) + (affix === 'percent' ? '%' : '');
    return this.i18n.lang() === 'ar' ? ltrNumber(s) : s;
  }
}

/** An ISO date or datetime in Africa/Cairo: {{ d | appDate }} {{ d | appDate:'datetime' }} */
@Pipe({ name: 'appDate', pure: false })
export class AppDatePipe implements PipeTransform {
  private i18n = inject(I18nService);
  transform(v: string | Date | null | undefined, mode: 'date' | 'datetime' = 'date'): string {
    if (!v) return '';
    const d = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T12:00:00Z') : new Date(v);
    if (isNaN(d.getTime())) return String(v);
    const loc = this.i18n.locale();
    let s = plain(df(loc, { day: '2-digit', month: '2-digit', year: 'numeric' }).format(d));
    if (mode === 'datetime') s += (this.i18n.lang() === 'ar' ? '، ' : ', ') + df(loc, { hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
    return this.i18n.lang() === 'ar' ? ltrNumber(s) : s;
  }
}

/** Bilingual label → current language. Usage: {{ field.label | l }} */
@Pipe({ name: 'l', pure: false })
export class LabelPipe implements PipeTransform {
  private i18n = inject(I18nService);
  transform(v: L | null | undefined): string {
    return this.i18n.l(v);
  }
}
