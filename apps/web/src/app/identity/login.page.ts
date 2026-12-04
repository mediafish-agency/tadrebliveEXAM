import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiPassword } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { type ApiError, apiError, errorParams } from '../core/api';
import { I18nService } from '../core/i18n';
import { Session, type User } from '../core/session';
import { Turnstile } from '../core/turnstile';
import { type AccountCard, AccountList } from './account-list';
import { IdentifierField } from './identifier';

type LoginAnswer = { status: 'ok'; user: User } | { status: 'select_account'; accounts: AccountCard[] };

/** APP credentials + select-account pages over POST /api/auth/login and /login/select (02 I8–I9). */
@Component({
  selector: 'exam-login',
  imports: [AccountList, FormsModule, IdentifierField, RouterLink, TranslocoPipe, Turnstile, TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, TuiPassword, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="exam-page">
      @if (accounts(); as list) {
        <section class="exam-card">
          <h1>{{ 'login.pick_title' | transloco }}</h1>
          <p class="exam-muted">{{ 'login.pick_hint' | transloco }}</p>
          <exam-accounts [accounts]="list" [disabled]="busy()" (picked)="select($event)" />
          @if (error(); as e) { <p class="exam-error" role="alert">{{ e.key | transloco: params() }}</p> }
          <button tuiButton type="button" appearance="flat" (click)="accounts.set(null)">{{ 'common.back' | transloco }}</button>
        </section>
      } @else {
        <form class="exam-card" (ngSubmit)="submit()">
          <h1>{{ 'login.title' | transloco }}</h1>
          <exam-identifier #id [disabled]="busy()" />
          <tui-textfield>
            <label tuiLabel for="pw-password">{{ 'login.password' | transloco }}</label>
            <input tuiInput id="pw-password" type="password" name="password" autocomplete="current-password" [(ngModel)]="password" [disabled]="busy()" />
            <tui-icon tuiPassword />
          </tui-textfield>
          @if (needsTurnstile()) { <exam-turnstile (token)="captcha.set($event)" /> }
          @if (error(); as e) { <p class="exam-error" role="alert">{{ e.key | transloco: params() }}</p> }
          <button tuiButton type="submit" appearance="accent" [loading]="busy()" [disabled]="!ready()">{{ 'login.submit' | transloco }}</button>
          <a routerLink="/forgot">{{ 'login.forgot' | transloco }}</a>
          <a routerLink="/register">{{ 'login.register' | transloco }}</a>
        </form>
      }
    </main>
  `,
})
export class LoginPage {
  private http = inject(HttpClient);
  private router = inject(Router);
  private session = inject(Session);
  private i18n = inject(I18nService);
  private id = viewChild(IdentifierField);
  private widget = viewChild(Turnstile);

  protected readonly password = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<ApiError | null>(null);
  protected readonly params = computed(() => { const e = this.error(); return e ? errorParams(e) : {}; });
  protected readonly needsTurnstile = signal(false);
  protected readonly captcha = signal<string | null>(null);
  protected readonly accounts = signal<AccountCard[] | null>(null);
  protected readonly ready = computed(() => !!this.id()?.value() && this.password() !== '' && (!this.needsTurnstile() || !!this.captcha()));

  protected async submit(): Promise<void> {
    const who = this.id()?.value();
    if (!who || !this.ready() || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const body = { ...who, password: this.password(), lang: this.i18n.lang(), ...(this.captcha() ? { turnstile: this.captcha() } : {}) };
      const r = await firstValueFrom(this.http.post<LoginAnswer>('/api/auth/login', body));
      if (r.status === 'select_account') this.accounts.set(r.accounts);
      else await this.done(r.user);
    } catch (e) {
      const err = apiError(e);
      if (err.code === 'turnstile_required' || err.details['turnstile_required'] === true) this.needsTurnstile.set(true);
      this.error.set(err);
    } finally {
      this.busy.set(false);
      this.widget()?.reset(); // a Turnstile token is good for one call
    }
  }

  protected async select(accountId: number): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const r = await firstValueFrom(this.http.post<{ status: 'ok'; user: User }>('/api/auth/login/select', { account_id: accountId }));
      await this.done(r.user);
    } catch (e) {
      const err = apiError(e);
      if (err.code === 'flow_expired') this.accounts.set(null); // the 5-minute selection token ran out: log in again
      this.error.set(err);
    } finally {
      this.busy.set(false);
    }
  }

  private async done(user: User): Promise<void> {
    this.session.user.set(user);
    await this.router.navigateByUrl('/categories');
  }
}
