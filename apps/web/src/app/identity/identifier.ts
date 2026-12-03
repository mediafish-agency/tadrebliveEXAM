import { ChangeDetectionStrategy, Component, computed, input, model, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import type { TuiCountryIsoCode } from '@taiga-ui/i18n';
import { TuiInputPhoneInternational, TuiSegmented, TuiSortCountriesPipe } from '@taiga-ui/kit';
import { getCountries, isValidPhoneNumber, parsePhoneNumberFromString } from 'libphonenumber-js/min';
import { toLatinDigits, useLatinDigits } from '../core/digits';

export type Mode = 'phone' | 'account_email';
export interface Identifier {
  identifier: string;
  mode: Mode;
}

/**
 * What the app sends as `identifier` (APP core/features/login/pages/credentials/credentials.ts): a phone in E.164 once
 * libphonenumber-js calls it valid (getE164Phone); else an email or an account number of 3+ digits
 * (isValidAccountOrEmail). null = not sendable yet.
 */
export function toIdentifier(mode: Mode, phone: string, account: string): Identifier | null {
  if (mode === 'phone') {
    const p = toLatinDigits(phone);
    return isValidPhoneNumber(p) ? { identifier: parsePhoneNumberFromString(p)!.number, mode } : null;
  }
  const v = toLatinDigits(account).trim();
  const ok = v.includes('@') ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) : /^\d{3,}$/.test(v);
  return ok ? { identifier: v, mode } : null;
}

/** «رقم الموبايل» | «رقم الحساب أو البريد»: the login and forgot-password identifier, as the app asks for it. */
@Component({
  selector: 'exam-identifier',
  imports: [FormsModule, TranslocoPipe, TuiInput, TuiInputPhoneInternational, TuiLabel, TuiSegmented, TuiSortCountriesPipe, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <tui-segmented [activeItemIndex]="mode() === 'phone' ? 0 : 1" (activeItemIndexChange)="mode.set($event ? 'account_email' : 'phone')">
      <button type="button" [attr.aria-pressed]="mode() === 'phone'" [disabled]="disabled()">{{ 'id.by_phone' | transloco }}</button>
      <button type="button" [attr.aria-pressed]="mode() !== 'phone'" [disabled]="disabled()">{{ 'id.by_account' | transloco }}</button>
    </tui-segmented>
    @if (mode() === 'phone') {
      <tui-textfield>
        <label tuiLabel for="exam-phone">{{ 'id.phone' | transloco }}</label>
        <input tuiInputPhoneInternational id="exam-phone" name="phone" autocomplete="tel" [countries]="countries | tuiSortCountries" [countrySearch]="true"
               [(countryIsoCode)]="country" [(ngModel)]="phone" [ngModelOptions]="{ standalone: true }" [disabled]="disabled()" />
      </tui-textfield>
    } @else {
      <tui-textfield>
        <label tuiLabel for="exam-account">{{ 'id.account' | transloco }}</label>
        <input tuiInput id="exam-account" name="account" autocomplete="username" spellcheck="false" [(ngModel)]="account" [ngModelOptions]="{ standalone: true }" [disabled]="disabled()" />
      </tui-textfield>
    }
  `,
  styles: `:host { display: grid; gap: 1rem; } tui-segmented { inline-size: 100%; } tui-segmented > button { flex: 1; }`,
})
export class IdentifierField {
  readonly mode = model<Mode>('phone');
  readonly disabled = input(false);
  protected readonly countries = getCountries();
  protected readonly country = signal<TuiCountryIsoCode>('EG');
  protected readonly phone = signal('');
  protected readonly account = signal('');
  /** null until the value is sendable */
  readonly value = computed(() => toIdentifier(this.mode(), this.phone(), this.account()));

  constructor() {
    useLatinDigits();
  }
}
