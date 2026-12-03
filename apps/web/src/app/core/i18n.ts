import { HttpClient } from '@angular/common/http';
import { DOCUMENT, Injectable, effect, inject, signal } from '@angular/core';
import { type Direction, Directionality } from '@angular/cdk/bidi';
import { type Translation, type TranslocoLoader, TranslocoService } from '@jsverse/transloco';

export type Lang = 'ar' | 'en';
const KEY = 'exam.lang';

/**
 * Arabic (ar-EG, RTL) by default, English on request; the choice is kept in localStorage. Switching is live: <html
 * lang dir> (Taiga reads RTL from it), CDK Directionality and Transloco. From ECMS Pro core/i18n/i18n.service.ts
 * (22554e87), without its numerals and bilingual-label helpers.
 */
@Injectable({ providedIn: 'root' })
export class I18nService {
  private doc = inject(DOCUMENT);
  private transloco = inject(TranslocoService);
  private bidi = inject(Directionality);

  readonly lang = signal<Lang>(stored() === 'en' ? 'en' : 'ar');

  constructor() {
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
        localStorage.setItem(KEY, lang);
      } catch {
        // private mode: the choice lasts this visit
      }
    });
  }

  toggle(): void {
    this.lang.update((l) => (l === 'ar' ? 'en' : 'ar'));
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
