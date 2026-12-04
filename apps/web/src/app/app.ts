import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiRoot } from '@taiga-ui/core';
import { I18nService } from './core/i18n';
import { Session } from './core/session';

@Component({
  selector: 'exam-root',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, TranslocoPipe, TuiButton, TuiRoot],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <tui-root>
      <header class="top">
        <strong>{{ 'app.name' | transloco }}</strong>
        @if (session.user()) {
          <nav>
            <a routerLink="/categories" routerLinkActive="active" ariaCurrentWhenActive="page">{{ 'learn.categories' | transloco }}</a>
            <!-- exact: a course's pages sit under /courses too -->
            <a routerLink="/courses" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" ariaCurrentWhenActive="page">{{ 'learn.my_courses' | transloco }}</a>
            <a routerLink="/account" routerLinkActive="active" ariaCurrentWhenActive="page">{{ 'account.profile' | transloco }}</a>
          </nav>
        }
        <button tuiButton type="button" appearance="flat" size="s" [attr.lang]="i18n.lang() === 'ar' ? 'en' : 'ar'" (click)="i18n.toggle()">
          {{ i18n.lang() === 'ar' ? 'English' : 'العربية' }}
        </button>
      </header>
      <router-outlet />
    </tui-root>
  `,
  styles: `
    .top { position: absolute; inset-inline: 0; inset-block-start: 0; display: flex; gap: 1rem; justify-content: space-between; align-items: center; padding: .75rem 1rem; }
    nav { display: flex; gap: 1rem; margin-inline-end: auto; }
    nav a { color: var(--tui-text-secondary); text-decoration: none; font-weight: 500; font-size: .875rem; }
    nav a.active { color: var(--tui-text-primary); text-decoration: underline 2px var(--exam-red); text-underline-offset: .375rem; }
    /* the three links and the language button fill a small phone: the brand gives way (English needs ~385px with it) */
    @media (max-width: 399.98px) { .top:has(nav) > strong { display: none; } }
  `,
})
export class App {
  protected readonly i18n = inject(I18nService);
  protected readonly session = inject(Session);
}
