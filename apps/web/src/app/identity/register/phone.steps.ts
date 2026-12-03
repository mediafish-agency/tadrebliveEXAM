import { ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton } from '@taiga-ui/core';
import type { TuiCountryIsoCode } from '@taiga-ui/i18n';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { apiError } from '../../core/api';
import { OtpInput } from '../../core/otp-input';
import { Turnstile } from '../../core/turnstile';
import { PhoneField } from './fields';
import { type OtpSent, RESEND_WAIT, RegisterFlow, asStep, countdown } from './flow';
import { maskPhone, toPhone } from './rules';

/** «إنشاء اشتراك جديد»: the phone (APP account-signup); the BFF saves it and sends the first code. */
@Component({
  selector: 'exam-reg-signup',
  imports: [FormsModule, PhoneField, TranslocoPipe, Turnstile, TuiButton, TuiButtonLoading],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="exam-form" (ngSubmit)="submit()">
      <h1>{{ 'register.signup_title' | transloco }}</h1>
      <exam-phone [label]="'register.phone' | transloco" [(phone)]="phone" [(country)]="country" [disabled]="flow.busy()" />
      @if (tried() && !value()) { <p class="exam-error" role="alert">{{ (phone() ? 'register.phone_invalid' : 'register.phone_required') | transloco }}</p> }
      <exam-turnstile (token)="captcha.set($event)" />
      <button tuiButton type="submit" appearance="accent" [loading]="flow.busy()" [disabled]="!captcha()">{{ 'register.continue' | transloco }}</button>
    </form>
  `,
})
export class SignupStep {
  protected readonly flow = inject(RegisterFlow);
  private widget = viewChild.required(Turnstile);
  protected readonly phone = signal(this.flow.phone);
  protected readonly country = signal(this.flow.phoneCountry as TuiCountryIsoCode);
  protected readonly value = computed(() => toPhone(this.phone(), this.country()));
  protected readonly captcha = signal<string | null>(null);
  protected readonly tried = signal(false);

  protected submit(): Promise<boolean> | void {
    this.tried.set(true);
    const p = this.value();
    if (!p || !this.captcha()) return;
    return this.flow.run(async () => {
      try {
        const r = await this.flow.post<OtpSent>('signup', { ...p, turnstile: this.captcha() });
        this.flow.phone = p.phone_e164;
        this.flow.phoneCountry = p.phone_country_code;
        this.flow.channel.set(r.channel ?? 'sms');
        this.flow.resendWait = RESEND_WAIT;
        this.flow.go('otp_verify');
      } finally {
        this.widget().reset();
      }
    }, { conflict: 'register.phone_taken' });
  }
}

/** «تحقق من رقم هاتفك»: the 6-digit code (APP account-otp-verify), then registration_resume for the saved answers. */
@Component({
  selector: 'exam-reg-otp',
  imports: [OtpInput, TranslocoPipe, Turnstile, TuiButton, TuiButtonLoading],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="exam-form" (submit)="$event.preventDefault(); verify()">
      <h1>{{ 'register.otp_title' | transloco }}</h1>
      <p class="exam-muted">{{ (whatsapp() ? 'register.sent_whatsapp' : 'register.sent_sms') | transloco }} <strong dir="ltr" class="exam-ltr">{{ masked }}</strong></p>
      <exam-otp-input [label]="'register.otp_code' | transloco" [(value)]="code" [disabled]="flow.busy()" (completed)="verify()" />
      <button tuiButton type="submit" appearance="accent" [loading]="flow.busy()" [disabled]="code().length !== 6">{{ 'register.verify' | transloco }}</button>
      <p class="exam-muted">{{ 'register.no_code' | transloco }}
        @if (wait() > 0) { {{ 'register.resend_in' | transloco: { seconds: wait() } }} }
      </p>
      @if (wait() === 0) {
        <exam-turnstile (token)="captcha.set($event)" />
        <button tuiButton type="button" appearance="secondary" size="s" [disabled]="!captcha() || flow.busy()" (click)="resend()">{{ 'register.resend' | transloco }}</button>
      }
      <ul class="exam-muted tips">
        <li>{{ 'register.tip_operator' | transloco }}</li>
        <li>{{ 'register.tip_signal' | transloco }}</li>
        <li>{{ 'register.tip_coverage' | transloco }}</li>
        <li>{{ 'register.tip_whatsapp' | transloco }}</li>
        <li>{{ 'register.tip_both' | transloco }}</li>
      </ul>
    </form>
  `,
  styles: `.tips { margin: 0; padding-inline-start: 1.25rem; display: grid; gap: .25rem; }`,
})
export class OtpStep {
  protected readonly flow = inject(RegisterFlow);
  private widget = viewChild(Turnstile);
  protected readonly code = signal('');
  protected readonly captcha = signal<string | null>(null);
  protected readonly wait = countdown(this.flow.resendWait);
  protected readonly masked = maskPhone(this.flow.phone);
  /** APP account-otp-verify.ts: Odoo moves +20 numbers to WhatsApp when the SMS fails */
  protected readonly whatsapp = computed(() => ['whatsapp', 'sms_whatsapp'].includes(this.flow.channel()));

  protected verify(): Promise<boolean> | void {
    if (this.code().length !== 6) return;
    return this.flow.run(async () => {
      let r: { current_step?: string };
      try {
        r = await this.flow.post('otp/verify', { code: this.code() });
      } catch (e) {
        this.code.set(''); // a wrong code: type it again
        throw e;
      }
      this.flow.resendWait = 0;
      await this.flow.resume();
      this.flow.go(asStep(r.current_step) ?? 'password_setup', true);
    }, { rejected: 'register.wrong_code' });
  }

  protected resend(): Promise<boolean> {
    return this.flow.run(async () => {
      try {
        const r = await this.flow.post<OtpSent>('otp/resend', { turnstile: this.captcha() });
        this.flow.channel.set(r.channel ?? 'sms');
        this.code.set('');
        this.wait.set(RESEND_WAIT);
      } catch (e) {
        // Odoo's "a code was just sent, wait N seconds" (APP: the countdown follows retry_after, 60 at most)
        const s = Number(apiError(e).details['retry_after']);
        if (s > 0) this.wait.set(Math.min(Math.ceil(s), RESEND_WAIT));
        throw e;
      } finally {
        this.widget()?.reset();
      }
    });
  }
}
