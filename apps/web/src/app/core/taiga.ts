import { type EnvironmentProviders, type Provider, computed, inject, signal } from '@angular/core';
import { TUI_DARK_MODE, provideTaiga, tuiTextfieldOptionsProvider } from '@taiga-ui/core';
import { TUI_LANGUAGE, type TuiLanguage } from '@taiga-ui/i18n';
import { TUI_ARABIC_LANGUAGE } from '@taiga-ui/i18n/languages/arabic';
import { TUI_ENGLISH_LANGUAGE } from '@taiga-ui/i18n/languages/english';
import { tuiInputPhoneInternationalOptionsProvider } from '@taiga-ui/kit';
import { defer } from 'rxjs';
import { I18nService } from './i18n';

/**
 * Taiga UI for the app: language follows I18nService; phone rules = libphonenumber-js `min`, as the app (APP
 * credentials.ts). Light theme only (Taiga would follow the system's dark mode; the brand colours are set for light).
 */
export function provideExamTaiga(): Array<Provider | EnvironmentProviders> {
  return [
    ...provideTaiga({ scrollbars: 'native', fontScaling: false }),
    {
      provide: TUI_LANGUAGE,
      useFactory: () => {
        const i18n = inject(I18nService);
        return computed<TuiLanguage>(() => (i18n.lang() === 'ar' ? TUI_ARABIC_LANGUAGE : TUI_ENGLISH_LANGUAGE));
      },
    },
    // no clear (×) button: the inputs here are short, and a password field never wants one (ECMS Pro taiga.providers.ts)
    tuiTextfieldOptionsProvider({ cleaner: signal(false) }),
    { provide: TUI_DARK_MODE, useValue: Object.assign(signal(false), { reset: () => undefined }) },
    tuiInputPhoneInternationalOptionsProvider({ metadata: defer(async () => (await import('libphonenumber-js/min/metadata')).default) }),
  ];
}
