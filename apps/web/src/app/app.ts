import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiRoot } from '@taiga-ui/core';
import { CartBadge } from './cart/cart-badge';
import { CartStore } from './cart/cart.store';
import { I18nService } from './core/i18n';
import { Session } from './core/session';

@Component({
  selector: 'exam-root',
  imports: [CartBadge, RouterLink, RouterLinkActive, RouterOutlet, TranslocoPipe, TuiButton, TuiRoot],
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
          <exam-cart-badge />
        }
        <button tuiButton type="button" appearance="flat" size="s" [attr.lang]="i18n.lang() === 'ar' ? 'en' : 'ar'" (click)="i18n.toggle()">
          {{ i18n.lang() === 'ar' ? 'English' : 'العربية' }}
        </button>
      </header>
      <!-- the cart's toasts while the drawer is closed (it has its own region): Taiga's toast arrives with its text already
           in it, which some screen readers skip. Before the outlet, so focusPageHeading's router-outlet + * h1 holds -->
      @if (!cart.open()) {
        <p class="exam-sr-only" role="status">{{ cart.said() }}</p>
      }
      <router-outlet />
    </tui-root>
  `,
  styles: `
    .top { position: absolute; inset-inline: 0; inset-block-start: 0; display: flex; gap: 1rem; justify-content: space-between; align-items: center; padding: .75rem 1rem; }
    nav { display: flex; gap: 1rem; margin-inline-end: auto; }
    nav a { color: var(--tui-text-secondary); text-decoration: none; font-weight: 500; font-size: .875rem; }
    nav a.active { color: var(--tui-text-primary); text-decoration: underline 2px var(--exam-red); text-underline-offset: .375rem; }
    /* the three links, the cart and the language button fill a small phone: the brand gives way (English needs 430px with it) */
    @media (max-width: 439.98px) {
      .top:has(nav) > strong { display: none; }
    }
    /* and the gaps narrow, to fit 320px (English needs 307px) */
    @media (max-width: 399.98px) {
      .top, nav { gap: .5rem; }
    }
  `,
})
export class App {
  protected readonly i18n = inject(I18nService);
  protected readonly session = inject(Session);
  protected readonly cart = inject(CartStore);
}
