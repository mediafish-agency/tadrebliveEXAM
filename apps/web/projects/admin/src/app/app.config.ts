import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { type ApplicationConfig, inject, isDevMode, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideTransloco } from '@jsverse/transloco';
import { apiInterceptor } from '../../../../src/app/core/api';
import { I18nService, TranslocoHttpLoader } from '../../../../src/app/core/i18n';
import { provideExamTaiga } from '../../../../src/app/core/taiga';
import { sessionEndedInterceptor } from './admin';
import { routes } from './app.routes';

/** admin.exam.tadreb.live: the web app's core (CSRF header, ar/en, Taiga) with its own words and screens. */
export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    ...provideExamTaiga(),
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(withFetch(), withInterceptors([apiInterceptor, sessionEndedInterceptor])),
    provideTransloco({
      config: { availableLangs: ['ar', 'en'], defaultLang: 'ar', fallbackLang: 'ar', reRenderOnLangChange: true, prodMode: !isDevMode() },
      loader: TranslocoHttpLoader,
    }),
    provideAppInitializer(() => void inject(I18nService)),
  ],
};
