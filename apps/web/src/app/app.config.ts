import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { type ApplicationConfig, inject, isDevMode, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideTransloco } from '@jsverse/transloco';
import { routes } from './app.routes';
import { apiInterceptor } from './core/api';
import { I18nService, TranslocoHttpLoader } from './core/i18n';
import { provideExamTaiga } from './core/taiga';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    ...provideExamTaiga(),
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(withFetch(), withInterceptors([apiInterceptor])),
    provideTransloco({
      config: { availableLangs: ['ar', 'en'], defaultLang: 'ar', fallbackLang: 'ar', reRenderOnLangChange: true, prodMode: !isDevMode() },
      loader: TranslocoHttpLoader,
    }),
    // first read of the language: sets <html lang dir> and Transloco's language before the first screen renders
    provideAppInitializer(() => void inject(I18nService)),
  ],
};
