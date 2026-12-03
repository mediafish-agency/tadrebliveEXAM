import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiRoot } from '@taiga-ui/core';
import { firstValueFrom } from 'rxjs';
import { I18nService } from '../../../../src/app/core/i18n';
import { AdminSession } from './admin';

@Component({
  selector: 'exam-admin',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, TranslocoPipe, TuiButton, TuiRoot],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <tui-root>
      <header class="top">
        <strong>{{ 'app.name' | transloco }}</strong>
        @if (session.email()) {
          <nav>
            <a routerLink="/courses" routerLinkActive="active">{{ 'app.courses' | transloco }}</a>
            <a routerLink="/content" routerLinkActive="active">{{ 'app.content' | transloco }}</a>
          </nav>
        }
        <span class="end">
          @if (session.email(); as email) {
            <span class="who exam-ltr">{{ email }}</span>
            <button tuiButton type="button" appearance="flat" size="s" (click)="logout()">{{ 'app.logout' | transloco }}</button>
          }
          <button tuiButton type="button" appearance="flat" size="s" [attr.lang]="i18n.lang() === 'ar' ? 'en' : 'ar'" (click)="i18n.toggle()">
            {{ i18n.lang() === 'ar' ? 'English' : 'العربية' }}
          </button>
        </span>
      </header>
      <router-outlet />
    </tui-root>
  `,
  styles: `
    .top { display: flex; gap: 1.5rem; align-items: center; block-size: var(--ecms-topbar-h); padding: 0 1.25rem; background: var(--tui-background-base); border-block-end: 1px solid var(--tui-border-normal); }
    nav { display: flex; gap: 1rem; }
    nav a { color: var(--tui-text-secondary); text-decoration: none; font-weight: 500; }
    nav a.active { color: var(--tui-text-primary); }
    .end { margin-inline-start: auto; display: flex; gap: .5rem; align-items: center; }
    .who { color: var(--tui-text-secondary); font-size: .875rem; }
  `,
})
export class Admin {
  protected readonly i18n = inject(I18nService);
  protected readonly session = inject(AdminSession);
  private http = inject(HttpClient);
  private router = inject(Router);

  protected async logout(): Promise<void> {
    await firstValueFrom(this.http.post('/api/admin/auth/logout', {})).catch(() => undefined);
    this.session.email.set(null);
    await this.router.navigateByUrl('/login');
  }
}
