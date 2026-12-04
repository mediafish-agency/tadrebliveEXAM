import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton } from '@taiga-ui/core';
import type { TuiCountryIsoCode } from '@taiga-ui/i18n';
import { TuiBadge, TuiButtonLoading } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { type ApiError, apiError, errorParams } from '../core/api';
import { OtpInput } from '../core/otp-input';
import { Turnstile } from '../core/turnstile';
import { PhoneField } from './register/fields';
import { RESEND_WAIT, countdown } from './register/flow';
import { maskPhone, toPhone } from './register/rules';

interface AccountPhone {
  id: number;
  phone: string;
  masked: string;
  is_primary: boolean;
  is_verified: boolean;
}

/**
 * «أرقام الهاتف» (APP user/pages/about, own profile; 02 I12): the account's phones, and a new one added with a code sent
 * to it (APP components/add-phone-modal). Odoo keeps them; the BFF uses the session's user.
 */
@Component({
  selector: 'exam-phones',
  imports: [FormsModule, OtpInput, PhoneField, TranslocoPipe, Turnstile, TuiBadge, TuiButton, TuiButtonLoading],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2>{{ 'account.phones' | transloco }}</h2>
    @if (loadError(); as e) {
      <p class="exam-error" role="alert">{{ e.key | transloco }}</p>
      <button tuiButton type="button" appearance="secondary" size="s" (click)="load()">{{ 'account.try_again' | transloco }}</button>
    } @else if (!phones()) {
      <p class="exam-muted">{{ 'account.loading' | transloco }}</p>
    } @else {
      <ul class="list">
        @for (p of phones(); track p.id) {
          <li>
            <bdo dir="ltr">{{ p.masked }}</bdo>
            @if (p.is_primary) { <span tuiBadge appearance="primary" size="s">{{ 'account.primary' | transloco }}</span> }
            @if (p.is_verified) { <span tuiBadge appearance="positive" size="s">{{ 'account.verified' | transloco }}</span> }
          </li>
        } @empty {
          <li class="exam-muted">{{ 'account.no_phones' | transloco }}</li>
        }
      </ul>
      @if (added()) { <p class="exam-ok" role="status">{{ 'account.phone_added' | transloco }}</p> }
    }
    @switch (step()) {
      @case ('list') {
        @if (phones()) { <button tuiButton type="button" appearance="secondary" size="s" (click)="open()">{{ 'account.add_phone' | transloco }}</button> }
      }
      @case ('phone') {
        <form class="exam-form" (ngSubmit)="send()">
          <h3>{{ 'account.add_phone' | transloco }}</h3>
          <p class="exam-muted">{{ 'account.add_phone_hint' | transloco }}</p>
          <exam-phone [label]="'register.phone' | transloco" [(phone)]="phone" [(country)]="country" [disabled]="busy()" />
          @if (tried() && problem(); as p) { <p class="exam-error" role="alert">{{ p | transloco }}</p> }
          <exam-turnstile (token)="captcha.set($event)" />
          @if (error(); as e) { <p class="exam-error" role="alert">{{ e.key | transloco: e.params }}</p> }
          <div class="row">
            <button tuiButton type="submit" appearance="accent" [loading]="busy()" [disabled]="!captcha()">{{ 'account.send_code' | transloco }}</button>
            <button tuiButton type="button" appearance="flat" [disabled]="busy()" (click)="step.set('list')">{{ 'account.cancel' | transloco }}</button>
          </div>
        </form>
      }
      @case ('otp') {
        <form class="exam-form" (submit)="$event.preventDefault(); verify()">
          <h3>{{ 'account.add_phone' | transloco }}</h3>
          <p class="exam-muted">{{ 'account.code_sent_to' | transloco }} <strong dir="ltr" class="exam-ltr">{{ masked() }}</strong></p>
          <exam-otp-input [label]="'register.otp_code' | transloco" [(value)]="code" [disabled]="busy()" (completed)="verify()" />
          @if (error(); as e) { <p class="exam-error" role="alert">{{ e.key | transloco: e.params }}</p> }
          <button tuiButton type="submit" appearance="accent" [loading]="busy()" [disabled]="code().length !== 6">{{ 'account.verify_add' | transloco }}</button>
          <p class="exam-muted">{{ 'register.no_code' | transloco }}
            @if (wait() > 0) { {{ 'register.resend_in' | transloco: { seconds: wait() } }} }
          </p>
          @if (wait() === 0) {
            <exam-turnstile (token)="captcha.set($event)" />
            <button tuiButton type="button" appearance="secondary" size="s" [disabled]="!captcha() || busy()" (click)="send()">{{ 'register.resend' | transloco }}</button>
          }
          <button tuiButton type="button" appearance="flat" size="s" [disabled]="busy()" (click)="change()">{{ 'account.change_number' | transloco }}</button>
        </form>
      }
    }
  `,
  styles: `
    :host { display: grid; gap: 1rem; justify-items: start; }
    :host > * { justify-self: stretch; }
    :host > button { justify-self: start; }
    h2, h3 { margin: 0; font-size: 1rem; font-weight: 600; }
    .list { display: grid; gap: .5rem; margin: 0; padding: 0; list-style: none; }
    .list li { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
    .row { display: flex; flex-wrap: wrap; gap: .5rem; }
  `,
})
export class PhonesCard {
  private readonly http = inject(HttpClient);
  /** the web session has ended: the page logs out */
  readonly expired = output();
  private readonly widget = viewChild(Turnstile);

  protected readonly phones = signal<AccountPhone[] | null>(null);
  protected readonly loadError = signal<ApiError | null>(null);
  protected readonly step = signal<'list' | 'phone' | 'otp'>('list');
  protected readonly phone = signal('');
  protected readonly country = signal<TuiCountryIsoCode>('EG');
  protected readonly captcha = signal<string | null>(null);
  protected readonly code = signal('');
  protected readonly wait = countdown(0);
  protected readonly busy = signal(false);
  protected readonly tried = signal(false);
  protected readonly added = signal(false);
  protected readonly error = signal<{ key: string; params: Record<string, unknown> } | null>(null);
  private readonly value = computed(() => toPhone(this.phone(), this.country()));
  protected readonly masked = computed(() => maskPhone(this.value()?.phone_e164 ?? ''));
  /** Odoo's 409 does not say whose number it is; one already on this list is caught here (the app shows Odoo's words) */
  protected readonly problem = computed(() => {
    const v = this.value();
    if (!v) return this.phone() ? 'register.phone_invalid' : 'register.phone_required';
    return this.phones()?.some((p) => p.phone === v.phone_e164) ? 'account.phone_yours' : null;
  });

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      this.phones.set((await firstValueFrom(this.http.get<{ phones: AccountPhone[] }>('/api/account/phones'))).phones);
    } catch (e) {
      const err = apiError(e);
      if (err.code === 'login_required') return this.expired.emit();
      this.loadError.set(err);
    }
  }

  protected open(): void {
    this.phone.set('');
    this.tried.set(false);
    this.added.set(false);
    this.error.set(null);
    this.step.set('phone');
  }

  protected change(): void {
    this.error.set(null);
    this.step.set('phone');
  }

  /** the first send and every resend (APP add-phone-modal: a resend is send_otp again) */
  protected send(): Promise<void> | void {
    this.tried.set(true);
    const v = this.value();
    if (!v || this.problem() || !this.captcha()) return;
    return this.run(async () => {
      try {
        await firstValueFrom(this.http.post('/api/account/phones/send', { phone_e164: v.phone_e164, phone_country_code: v.phone_country_code, turnstile: this.captcha() }));
        this.code.set('');
        this.wait.set(RESEND_WAIT);
        this.step.set('otp');
      } catch (e) {
        // Odoo's "a code was just sent, wait N seconds" (APP: the countdown follows retry_after, 60 at most)
        const s = Number(apiError(e).details['retry_after']);
        if (s > 0 && this.step() === 'otp') this.wait.set(Math.min(Math.ceil(s), RESEND_WAIT));
        throw e;
      } finally {
        this.captcha.set(null); // a token is good for one call; the next widget may not be on the page yet
        this.widget()?.reset();
      }
    }, { conflict: 'account.phone_taken', rejected: 'register.phone_invalid' });
  }

  protected verify(): Promise<void> | void {
    if (this.code().length !== 6) return;
    return this.run(async () => {
      try {
        await firstValueFrom(this.http.post('/api/account/phones/verify', { code: this.code() }));
      } catch (e) {
        this.code.set(''); // a wrong code: type it again
        if (apiError(e).code === 'flow_expired') this.step.set('phone');
        throw e;
      }
      this.step.set('list');
      this.added.set(true);
      await this.load();
    }, { rejected: 'register.wrong_code', conflict: 'account.phone_taken' });
  }

  /** words: this card's text for a BFF code; any other code gets the shared errors.* text */
  private async run(work: () => Promise<void>, words: Record<string, string>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await work();
    } catch (e) {
      const err = apiError(e);
      if (err.code === 'login_required') return this.expired.emit();
      this.error.set({ key: words[err.code] ?? err.key, params: errorParams(err) });
    } finally {
      this.busy.set(false);
    }
  }
}
