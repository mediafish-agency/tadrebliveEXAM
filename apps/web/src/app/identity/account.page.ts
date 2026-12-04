import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiPassword } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { type ApiError, apiError, errorParams } from '../core/api';
import { Session, type User } from '../core/session';
import { passwordProblem } from './password';
import { PhonesCard } from './phones';
import { ProfileCard } from './profile';

/** The logged-in student: profile (02 I13), phones (I12), change password (I11), logout (I15: this browser only; the app stays signed in). */
@Component({
  selector: 'exam-account',
  imports: [FormsModule, PhonesCard, ProfileCard, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, TuiPassword, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="exam-page">
      <div class="exam-card">
        <h1>{{ 'account.hello' | transloco: { name: session.user()?.fullname ?? '' } }}</h1>
        <exam-profile (expired)="out()" />
        <exam-phones (expired)="out()" />
        <form class="pw" (ngSubmit)="change()">
          <h2>{{ 'account.change_password' | transloco }}</h2>
          <tui-textfield>
            <label tuiLabel for="pw-current">{{ 'password.current' | transloco }}</label>
            <input tuiInput id="pw-current" type="password" name="current" autocomplete="current-password" [(ngModel)]="current" [disabled]="busy()" />
            <tui-icon tuiPassword />
          </tui-textfield>
          <tui-textfield>
            <label tuiLabel for="pw-new">{{ 'password.new' | transloco }}</label>
            <input tuiInput id="pw-new" type="password" name="new" autocomplete="new-password" [(ngModel)]="pw" [disabled]="busy()" />
            <tui-icon tuiPassword />
          </tui-textfield>
          <tui-textfield>
            <label tuiLabel for="pw-confirm">{{ 'password.confirm' | transloco }}</label>
            <input tuiInput id="pw-confirm" type="password" name="confirm" autocomplete="new-password" [(ngModel)]="pw2" [disabled]="busy()" />
            <tui-icon tuiPassword />
          </tui-textfield>
          @if (pw() && problem(); as p) { <p class="exam-muted">{{ p | transloco }}</p> }
          @if (errorKey(); as k) { <p class="exam-error" role="alert">{{ k | transloco: params() }}</p> }
          @if (changed()) { <p class="exam-ok" role="status">{{ 'account.password_changed' | transloco }}</p> }
          <button tuiButton type="submit" appearance="accent" [loading]="busy()" [disabled]="!current() || !!problem()">{{ 'account.save_password' | transloco }}</button>
        </form>
        <button tuiButton type="button" appearance="secondary" [disabled]="busy()" (click)="logout()">{{ 'account.logout' | transloco }}</button>
        <p class="exam-muted">{{ 'account.logout_hint' | transloco }}</p>
      </div>
    </main>
  `,
  styles: `.pw { display: grid; gap: 1rem; } h2 { margin: 0; font-size: 1rem; font-weight: 600; }`,
})
export class AccountPage {
  private http = inject(HttpClient);
  private router = inject(Router);
  protected readonly session = inject(Session);

  protected readonly current = signal('');
  protected readonly pw = signal('');
  protected readonly pw2 = signal('');
  protected readonly busy = signal(false);
  protected readonly changed = signal(false);
  protected readonly error = signal<ApiError | null>(null);
  protected readonly params = computed(() => { const e = this.error(); return e ? errorParams(e) : {}; });
  protected readonly problem = computed(() => passwordProblem(this.pw(), this.pw2(), this.current()));
  /** Odoo answers a wrong current password with 401 invalid_password, which the BFF passes on as rejected + reason */
  protected readonly errorKey = computed(() => {
    const e = this.error();
    if (e?.code !== 'rejected') return e?.key ?? null;
    return e.details['reason'] === 'invalid_password' ? 'password.wrong_current' : 'password.refused';
  });

  protected async change(): Promise<void> {
    if (!this.current() || this.problem() || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    this.changed.set(false);
    try {
      const r = await firstValueFrom(this.http.post<{ ok: true; user: User | null }>('/api/auth/password', { current_password: this.current(), new_password: this.pw() }));
      if (r.user) this.session.user.set(r.user);
      this.current.set('');
      this.pw.set('');
      this.pw2.set('');
      this.changed.set(true);
    } catch (e) {
      const err = apiError(e);
      if (err.code === 'login_required') return void (await this.out());
      this.error.set(err);
    } finally {
      this.busy.set(false);
    }
  }

  protected async logout(): Promise<void> {
    this.busy.set(true);
    await firstValueFrom(this.http.post('/api/auth/logout', {})).catch(() => undefined); // the cookie may be gone already
    await this.out();
  }

  protected async out(): Promise<void> {
    this.session.user.set(null);
    await this.router.navigateByUrl('/login');
  }
}
