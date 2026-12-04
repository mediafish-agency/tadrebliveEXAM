import { HttpClient } from '@angular/common/http';
import { DOCUMENT, Injectable, computed, effect, inject, signal } from '@angular/core';
import { type Direction, Directionality } from '@angular/cdk/bidi';
import { type Translation, type TranslocoLoader, TranslocoService } from '@jsverse/transloco';
import type { L } from '@exam/shared';

export type Lang = 'ar' | 'en';
const KEY = 'exam.lang';

/**
 * Arabic (ar-EG, RTL) by default, English on request; the choice is kept in localStorage. Switching is live: <html
 * lang dir> (Taiga reads RTL from it), CDK Directionality and Transloco. From ECMS Pro core/i18n/i18n.service.ts
 * (22554e87), without its numerals (always Latin digits); `l()` / `t()` are what the site editor (admin) uses.
 */
@Injectable({ providedIn: 'root' })
export class I18nService {
  private doc = inject(DOCUMENT);
  private transloco = inject(TranslocoService);
  private bidi = inject(Directionality);

  /** the student's choice, kept in localStorage */
  readonly chosen = signal<Lang>(stored() === 'en' ? 'en' : 'ar');
  /** a course's forced language while its page is open (APP course-language-helper): shown, never kept */
  private readonly forced = signal<Lang | null>(null);
  /** the language shown */
  readonly lang = computed<Lang>(() => this.forced() ?? this.chosen());
  readonly dir = computed<Direction>(() => (this.lang() === 'ar' ? 'rtl' : 'ltr'));
  readonly isRtl = computed(() => this.dir() === 'rtl');
  /** Intl locale of every formatter (Latin digits in Arabic too) */
  readonly locale = computed(() => (this.lang() === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB'));
  /** bumped whenever a translation file (core or scope) arrives, so `t()` inside computed/effects re-evaluates */
  private readonly loaded = signal(0);

  constructor() {
    this.transloco.events$.subscribe((e) => {
      if (e.type === 'translationLoadSuccess') this.loaded.update((n) => n + 1);
    });
    effect(() => {
      const lang = this.lang();
      const dir: Direction = lang === 'ar' ? 'rtl' : 'ltr';
      this.doc.documentElement.lang = lang === 'ar' ? 'ar-EG' : 'en';
      this.doc.documentElement.dir = dir;
      const b = this.bidi as unknown as { valueSignal?: { set(v: Direction): void }; change: { emit(v: Direction): void }; value: Direction };
      if (b.value !== dir) {
        b.valueSignal?.set(dir);
        b.change.emit(dir);
      }
      this.transloco.setActiveLang(lang);
      try {
        localStorage.setItem(KEY, this.chosen());
      } catch {
        // private mode: the choice lasts this visit
      }
    });
  }

  /** The other language, as the student's choice: it also ends a course's forced language on its page. */
  toggle(): void {
    const next = this.lang() === 'ar' ? 'en' : 'ar';
    this.forced.set(null);
    this.chosen.set(next);
  }

  /** A course page shows its forced language (null: the student's again), without changing the choice. */
  force(lang: Lang | null): void {
    this.forced.set(lang);
  }

  /** The current-language string of a bilingual label. */
  l(label: L | null | undefined): string {
    if (!label) return '';
    return label[this.lang()] || label.ar || label.en;
  }

  /** Translate a key; reactive (signals) to the language and to translation files loading. */
  t(key: string, params?: Record<string, unknown>): string {
    this.lang();
    this.loaded();
    // until the language file arrives every key is "missing": render nothing (`loaded` re-runs callers) instead of the raw key
    if (Object.keys(this.transloco.getTranslation(this.transloco.getActiveLang())).length === 0) return '';
    return this.transloco.translate(key, params);
  }
}

function stored(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** public/i18n/<lang>.json, relative to <base href> (/learn/). */
@Injectable({ providedIn: 'root' })
export class TranslocoHttpLoader implements TranslocoLoader {
  private http = inject(HttpClient);
  getTranslation(lang: string) {
    return this.http.get<Translation>(`i18n/${lang}.json`);
  }
}
