import { ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import type { TuiCountryIsoCode } from '@taiga-ui/i18n';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { apiError } from '../../core/api';
import { OtpInput } from '../../core/otp-input';
import { Session, type User } from '../../core/session';
import { Turnstile } from '../../core/turnstile';
import { NewPassword, PhoneField } from './fields';
import { type OtpSent, RESEND_WAIT, RegisterFlow, countdown } from './flow';
import { EMAIL_RE, maskPhone, toPhone } from './rules';

type Done = { registered: true; logged_in: true; user: User } | { registered: true; logged_in: false; reason?: string };

/**
 * «معلومات تواصل إضافية» (APP account-more-contact), optional: a second email and a second mobile, which must be
 * verified by its own code; then registration_complete creates the account and the BFF logs the student in.
 */
@Component({
  selector: 'exam-reg-more',
  imports: [FormsModule, NewPassword, OtpInput, PhoneField, TranslocoPipe, Turnstile, TuiButton, TuiButtonLoading, TuiInput, TuiLabel, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="exam-form" (ngSubmit)="finish()">
      <h1>{{ 'register.more_title' | transloco }}</h1>
      <p class="exam-muted">{{ 'register.more_optional' | transloco }}</p>
      <tui-textfield>
        <label tuiLabel for="reg-email">{{ 'register.email' | transloco }}</label>
        <input tuiInput id="reg-email" type="email" autocomplete="email" dir="ltr" maxlength="254" [placeholder]="'register.email_placeholder' | transloco"
               [(ngModel)]="email" [ngModelOptions]="{ standalone: true }" [disabled]="flow.busy()" />
      </tui-textfield>
      @if (!emailOk()) { <p class="exam-error">{{ 'register.email_invalid' | transloco }}</p> }
      <exam-phone [label]="'register.extra_phone' | transloco" [(phone)]="phone" [(country)]="country" [disabled]="flow.busy()" />
      @if (phoneProblem(); as p) {
        <p class="exam-error">{{ p | transloco }}</p>
      } @else if (value()) {
        @if (otp() === 'verified') {
          <p class="exam-ok">{{ 'register.extra_verified' | transloco }}</p>
        } @else {
          @if (otp() === 'sent') {
            <p class="exam-muted">{{ (whatsapp() ? 'register.sent_whatsapp' : 'register.sent_sms') | transloco }} <strong dir="ltr" class="exam-ltr">{{ masked() }}</strong></p>
            <exam-otp-input [label]="'register.otp_code' | transloco" [(value)]="code" [disabled]="flow.busy()" (completed)="verifyCode()" />
            <button tuiButton type="button" appearance="secondary" [disabled]="code().length !== 6 || flow.busy()" (click)="verifyCode()">{{ 'register.verify' | transloco }}</button>
          }
          @if (otp() === 'sent' && wait() > 0) {
            <p class="exam-muted">{{ 'register.resend_in' | transloco: { seconds: wait() } }}</p>
          } @else {
            <exam-turnstile (token)="captcha.set($event)" />
            <button tuiButton type="button" appearance="secondary" size="s" [disabled]="!captcha() || flow.busy()" (click)="sendCode()">
              {{ (otp() === 'sent' ? 'register.resend' : 'register.send_code') | transloco }}
            </button>
          }
        }
      }
      @if (needPassword) {
        <p class="exam-muted">{{ 'register.password_again' | transloco }}</p>
        <exam-new-password [(pw)]="pw" [(pw2)]="pw2" [disabled]="flow.busy()" />
      }
      @if (tried() && problem(); as p) { <p class="exam-error" role="alert">{{ p | transloco }}</p> }
      <button tuiButton type="submit" appearance="accent" [loading]="flow.busy()">{{ 'register.finish' | transloco }}</button>
    </form>
  `,
})
export class MoreStep {
  protected readonly flow = inject(RegisterFlow);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly widget = viewChild(Turnstile);
  private readonly passwords = viewChild(NewPassword);
  private readonly saved = this.flow.saved().saved_more_contact;
  private readonly start = (this.flow.sent.more_contact ?? this.saved ?? {}) as Partial<Record<string, string>>;
  protected readonly email = signal(this.start['extra_email'] ?? '');
  protected readonly phone = signal(this.start['extra_mobile_e164'] ?? '');
  protected readonly country = signal((this.start['extra_mobile_country_code'] || 'EG') as TuiCountryIsoCode);
  /** the reload lost the password from step 3: Odoo takes it at completion, so ask for it here */
  protected readonly needPassword = !this.flow.password;
  protected readonly pw = signal('');
  protected readonly pw2 = signal('');
  protected readonly code = signal('');
  protected readonly captcha = signal<string | null>(null);
  protected readonly channel = signal('sms');
  protected readonly wait = countdown(0);
  private readonly sentTo = signal<string | null>(null);
  private readonly verifiedTo = signal<string | null>(this.flow.extraVerified || (this.saved?.extra_mobile_otp_verified ? this.saved.extra_mobile_e164 : null));
  protected readonly tried = signal(false);

  protected readonly value = computed(() => (this.phone() ? toPhone(this.phone(), this.country()) : null));
  protected readonly masked = computed(() => maskPhone(this.value()?.phone_e164 ?? ''));
  protected readonly whatsapp = computed(() => ['whatsapp', 'sms_whatsapp'].includes(this.channel()));
  /** a changed number needs its own code (APP: the OTP state resets) */
  protected readonly otp = computed(() => {
    const e = this.value()?.phone_e164;
    return !e ? 'idle' : e === this.verifiedTo() ? 'verified' : e === this.sentTo() ? 'sent' : 'idle';
  });
  protected readonly emailOk = computed(() => !this.email().trim() || EMAIL_RE.test(this.email().trim()));
  protected readonly phoneProblem = computed(() => {
    if (!this.phone()) return null;
    const p = this.value();
    if (!p) return 'register.phone_invalid';
    if (p.phone_e164 === this.flow.phone) return 'register.more_same_account';
    return p.phone_e164 === this.flow.parentPhone ? 'register.more_same_parent' : null;
  });
  protected readonly problem = computed(() => {
    if (!this.emailOk()) return 'register.email_invalid';
    if (this.phoneProblem()) return this.phoneProblem();
    if (this.phone() && this.otp() !== 'verified') return 'register.extra_verify_first';
    return this.needPassword ? (this.passwords()?.problem() ?? null) : null;
  });

  /** both fields empty = the step skipped (APP: empty strings) */
  private payload(): Record<string, string> {
    const p = this.value();
    return { extra_mobile_e164: p?.phone_e164 ?? '', extra_mobile_local: p?.phone_local ?? '', extra_mobile_country_code: this.country(), extra_email: this.email().trim() };
  }

  /** Odoo sends the code to the saved number: save the step, then ask (APP onSendOtp). */
  protected sendCode(): Promise<boolean> | void {
    const p = this.value();
    if (!p || this.phoneProblem() || !this.emailOk()) return;
    return this.flow.run(async () => {
      try {
        const body = this.payload();
        await this.flow.post('step/more_contact', body);
        this.flow.sent.more_contact = body;
        const r = await this.flow.post<OtpSent>('extra-mobile/otp/send', { turnstile: this.captcha() });
        this.sentTo.set(p.phone_e164);
        this.channel.set(r.channel ?? 'sms');
        this.code.set('');
        this.wait.set(RESEND_WAIT);
      } catch (e) {
        // "a code was just sent": it is on its way, the countdown follows Odoo's wait
        const s = Number(apiError(e).details['retry_after']);
        if (s > 0) {
          this.sentTo.set(p.phone_e164);
          this.wait.set(Math.min(Math.ceil(s), RESEND_WAIT));
        }
        throw e;
      } finally {
        this.widget()?.reset();
      }
    }, { conflict: 'register.extra_taken', rejected: 'register.extra_refused' });
  }

  protected verifyCode(): Promise<boolean> | void {
    const p = this.value();
    if (!p || this.code().length !== 6) return;
    return this.flow.run(async () => {
      try {
        await this.flow.post('extra-mobile/otp/verify', { code: this.code() });
      } catch (e) {
        this.code.set('');
        throw e;
      }
      this.verifiedTo.set(p.phone_e164);
      this.flow.extraVerified = p.phone_e164;
    }, { rejected: 'register.wrong_code' });
  }

  protected finish(): Promise<boolean> | void {
    this.tried.set(true);
    if (this.problem()) return;
    return this.flow.run(async () => {
      const body = this.payload();
      await this.flow.post('step/more_contact', body);
      this.flow.sent.more_contact = body;
      const r = await this.flow.post<Done>('complete', { password: this.flow.password ?? this.pw() });
      if (r.logged_in) {
        this.session.user.set(r.user);
        await this.router.navigateByUrl('/categories');
      } else {
        this.flow.created.set(true); // the account exists; this browser could not be signed in (a device rule)
      }
    }, { conflict: 'register.already_registered' });
  }
}
