import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiPassword } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { type ApiError, apiError, errorParams } from '../../../../src/app/core/api';
import { OTP_LENGTH, OtpInput } from '../../../../src/app/core/otp-input';
import { ADMIN_ERRORS, AdminSession } from './admin';

/** Email + password + the authenticator app's 6-digit code, in one request (03 D6, apps/api admin-auth.controller.ts). */
@Component({
  selector: 'exam-admin-login',
  imports: [FormsModule, OtpInput, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, TuiPassword, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="exam-page">
      <form class="exam-card" (ngSubmit)="submit()">
        <h1>{{ 'login.title' | transloco }}</h1>
        <tui-textfield>
          <label tuiLabel for="a-email">{{ 'login.email' | transloco }}</label>
          <input tuiInput id="a-email" type="email" name="email" dir="ltr" autocomplete="username" [(ngModel)]="email" [disabled]="busy()" />
        </tui-textfield>
        <tui-textfield>
          <label tuiLabel for="a-password">{{ 'login.password' | transloco }}</label>
          <input tuiInput id="a-password" type="password" name="password" autocomplete="current-password" [(ngModel)]="password" [disabled]="busy()" />
          <tui-icon tuiPassword />
        </tui-textfield>
        <p class="exam-muted">{{ 'login.code_hint' | transloco }}</p>
        <exam-otp-input [(value)]="code" [label]="'login.code' | transloco" [disabled]="busy()" (completed)="submit()" />
        @if (error(); as e) { <p class="exam-error" role="alert">{{ e.key | transloco: params() }}</p> }
        <button tuiButton type="submit" appearance="accent" [loading]="busy()" [disabled]="!ready()">{{ 'login.submit' | transloco }}</button>
      </form>
    </main>
  `,
})
export class LoginPage {
  private http = inject(HttpClient);
  private router = inject(Router);
  private session = inject(AdminSession);

  protected readonly email = signal('');
  protected readonly password = signal('');
  protected readonly code = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<ApiError | null>(null);
  protected readonly params = computed(() => { const e = this.error(); return e ? errorParams(e) : {}; });
  protected readonly ready = computed(() => this.email().trim() !== '' && this.password() !== '' && this.code().length === OTP_LENGTH);

  protected async submit(): Promise<void> {
    if (!this.ready() || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const r = await firstValueFrom(this.http.post<{ email: string }>('/api/admin/auth/login', { email: this.email(), password: this.password(), code: this.code() }));
      this.session.email.set(r.email);
      await this.router.navigateByUrl('/courses');
    } catch (e) {
      this.error.set(apiError(e, ADMIN_ERRORS));
      this.code.set(''); // a code is good once: the next try needs the next one
    } finally {
      this.busy.set(false);
    }
  }
}
