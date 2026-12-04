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
import { OtpInput } from '../core/otp-input';
import { Session, type User } from '../core/session';
import { Turnstile } from '../core/turnstile';
import { type AccountCard, AccountList } from './account-list';
import { IdentifierField } from './identifier';
import { passwordProblem } from './password';

type Step = 'identify' | 'account' | 'phone' | 'code' | 'password';
interface Phone {
  ref: string;
  masked: string;
}

/**
 * APP forgot-password pages over /api/auth/forgot/*: identifier → account (when several) → phone → code → new
 * password → logged in (02 I10). Odoo's fp_token never reaches the browser.
 */
@Component({
  selector: 'exam-forgot',
  imports: [AccountList, FormsModule, IdentifierField, OtpInput, RouterLink, TranslocoPipe, Turnstile, TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, TuiPassword, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="exam-page">
      <form class="exam-card" (ngSubmit)="next()">
        <h1>{{ 'forgot.title' | transloco }}</h1>
        @switch (step()) {
          @case ('identify') {
            <p class="exam-muted">{{ 'forgot.identify_hint' | transloco }}</p>
            <exam-identifier #id [disabled]="busy()" />
          }
          @case ('account') {
            <p class="exam-muted">{{ 'forgot.account_hint' | transloco }}</p>
            <exam-accounts [accounts]="accounts()" [disabled]="busy()" (picked)="pickAccount($event)" />
          }
          @case ('phone') {
            <p class="exam-muted">{{ 'forgot.phone_hint' | transloco }}</p>
            <div role="radiogroup" class="phones">
              @for (p of phones(); track p.ref) {
                <label class="phone"><input type="radio" name="phone" [value]="p.ref" [(ngModel)]="phoneRef" [disabled]="busy()" /><span dir="ltr">{{ p.masked }}</span></label>
              }
            </div>
            <exam-turnstile (token)="captcha.set($event)" />
          }
          @case ('code') {
            <p class="exam-muted">{{ (channel() === 'whatsapp' ? 'forgot.sent_whatsapp' : 'forgot.sent_sms') | transloco: { phone: sentTo() } }}</p>
            <exam-otp-input [label]="'forgot.code' | transloco" [(value)]="code" [disabled]="busy()" (completed)="next()" />
            <button tuiButton type="button" appearance="flat" size="s" [disabled]="busy()" (click)="step.set('phone')">{{ 'forgot.resend' | transloco }}</button>
          }
          @case ('password') {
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
          }
        }
        @if (errorKey(); as k) { <p class="exam-error" role="alert">{{ k | transloco: params() }}</p> }
        @if (step() !== 'account') {
          <button tuiButton type="submit" appearance="accent" [loading]="busy()" [disabled]="!ready()">{{ 'forgot.next_' + step() | transloco }}</button>
        }
        <a routerLink="/login">{{ 'forgot.back_to_login' | transloco }}</a>
      </form>
    </main>
  `,
  styles: `
    .phones { display: grid; gap: .5rem; }
    .phone { display: flex; gap: .75rem; align-items: center; padding: .75rem; border: 1px solid var(--tui-border-normal); border-radius: var(--tui-radius-m); cursor: pointer; }
    .phone:has(input:checked) { border-color: var(--tui-border-focus); }
  `,
})
export class ForgotPage {
  private http = inject(HttpClient);
  private router = inject(Router);
  private session = inject(Session);
  private i18n = inject(I18nService);
  private id = viewChild(IdentifierField);
  private widget = viewChild(Turnstile);

  protected readonly step = signal<Step>('identify');
  protected readonly busy = signal(false);
  protected readonly error = signal<ApiError | null>(null);
  protected readonly params = computed(() => { const e = this.error(); return e ? errorParams(e) : {}; });
  protected readonly accounts = signal<AccountCard[]>([]);
  protected readonly phones = signal<Phone[]>([]);
  protected readonly phoneRef = signal<string | null>(null);
  protected readonly captcha = signal<string | null>(null);
  protected readonly channel = signal<string | null>(null);
  protected readonly sentTo = signal('');
  protected readonly code = signal('');
  protected readonly pw = signal('');
  protected readonly pw2 = signal('');
  protected readonly problem = computed(() => passwordProblem(this.pw(), this.pw2()));
  /** Odoo's 400s carry no key here: what was refused follows from the step (a code, or the new password) */
  protected readonly errorKey = computed(() => {
    const e = this.error();
    if (e?.code !== 'rejected') return e?.key ?? null;
    return this.step() === 'code' ? 'forgot.wrong_code' : this.step() === 'password' ? 'password.refused' : e.key;
  });
  protected readonly ready = computed(() => {
    switch (this.step()) {
      case 'identify': return !!this.id()?.value();
      case 'phone': return !!this.phoneRef() && !!this.captcha();
      case 'code': return this.code().length === 6;
      case 'password': return !this.problem();
      default: return false;
    }
  });

  protected next(): Promise<void> | void {
    if (!this.ready() || this.busy()) return;
    switch (this.step()) {
      case 'identify': return this.start();
      case 'phone': return this.send();
      case 'code': return this.verify();
      case 'password': return this.reset();
      default: return;
    }
  }

  private async start(): Promise<void> {
    const who = this.id()!.value()!;
    await this.run(async () => {
      const r = await this.post<{ accounts: AccountCard[]; single_account: boolean }>('start', { ...who, lang: this.i18n.lang() });
      this.accounts.set(r.accounts);
      if (r.accounts.length === 1) await this.phonesOf(r.accounts[0]!.id);
      else this.step.set('account');
    });
  }

  protected pickAccount(id: number): Promise<void> {
    return this.run(() => this.phonesOf(id));
  }

  private async phonesOf(accountId: number): Promise<void> {
    const r = await this.post<{ phones: Phone[] }>('phones', { account_id: accountId });
    this.phones.set(r.phones);
    this.phoneRef.set(r.phones.length === 1 ? r.phones[0]!.ref : null);
    this.step.set('phone');
  }

  private async send(): Promise<void> {
    await this.run(async () => {
      try {
        const r = await this.post<{ channel?: string }>('send', { phone_ref: this.phoneRef(), turnstile: this.captcha() });
        this.channel.set(r.channel ?? null);
        this.sentTo.set(this.phones().find((p) => p.ref === this.phoneRef())?.masked ?? '');
        this.code.set('');
        this.step.set('code');
      } finally {
        this.widget()?.reset();
      }
    });
  }

  private verify(): Promise<void> {
    return this.run(async () => {
      try {
        await this.post('verify', { code: this.code() });
        this.step.set('password');
      } catch (e) {
        this.code.set(''); // a wrong code: type it again
        throw e;
      }
    });
  }

  private reset(): Promise<void> {
    return this.run(async () => {
      const r = await this.post<{ user: User }>('reset', { new_password: this.pw() });
      this.session.user.set(r.user);
      await this.router.navigateByUrl('/categories');
    });
  }

  private post<T>(path: string, body: unknown): Promise<T> {
    return firstValueFrom(this.http.post<T>(`/api/auth/forgot/${path}`, body));
  }

  private async run(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await work();
    } catch (e) {
      const err = apiError(e);
      if (err.code === 'flow_expired') this.step.set('identify'); // Odoo's fp session ended: start over
      this.error.set(err);
    } finally {
      this.busy.set(false);
    }
  }
}
