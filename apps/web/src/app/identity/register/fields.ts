import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiDataList, TuiDropdown, TuiFilterByInputPipe, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import type { TuiCountryIsoCode } from '@taiga-ui/i18n';
import { TuiChevron, TuiComboBox, TuiInputPhoneInternational, TuiPassword, TuiSortCountriesPipe } from '@taiga-ui/kit';
import { getCountries } from 'libphonenumber-js/min';
import { useLatinDigits } from '../../core/digits';
import { passwordChecks, passwordStrength } from './rules';

/** A phone with its country picker (default Egypt, as the app off Android); the page checks it with toPhone(). */
@Component({
  selector: 'exam-phone',
  imports: [FormsModule, TuiInputPhoneInternational, TuiLabel, TuiSortCountriesPipe, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <tui-textfield>
      <label tuiLabel>{{ label() }}</label>
      <input tuiInputPhoneInternational autocomplete="tel" [attr.aria-label]="label()" [countries]="countries | tuiSortCountries" [countrySearch]="true"
             [(countryIsoCode)]="country" [(ngModel)]="phone" [ngModelOptions]="{ standalone: true }" [disabled]="disabled()" />
    </tui-textfield>
  `,
})
export class PhoneField {
  readonly label = input('');
  readonly disabled = input(false);
  readonly phone = model('');
  readonly country = model<TuiCountryIsoCode>('EG');
  protected readonly countries = getCountries();

  constructor() {
    useLatinDigits();
  }
}

/** «ذكر» / «أنثى»: Odoo's male | female. */
@Component({
  selector: 'exam-gender',
  imports: [TranslocoPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset [disabled]="disabled()">
      <legend>{{ label() }}</legend>
      <label class="choice"><input type="radio" [name]="name()" value="male" [checked]="value() === 'male'" (change)="value.set('male')" />{{ 'register.male' | transloco }}</label>
      <label class="choice"><input type="radio" [name]="name()" value="female" [checked]="value() === 'female'" (change)="value.set('female')" />{{ 'register.female' | transloco }}</label>
    </fieldset>
  `,
  styles: `
    fieldset { display: flex; flex-wrap: wrap; gap: .5rem 1.5rem; margin: 0; padding: 0; border: 0; }
    legend { inline-size: 100%; padding: 0; margin-block-end: .25rem; font-size: .875rem; color: var(--tui-text-secondary); }
    .choice { display: flex; gap: .5rem; align-items: center; cursor: pointer; }
    input { inline-size: 1.125rem; block-size: 1.125rem; margin: 0; accent-color: var(--exam-red); }
  `,
})
export class GenderField {
  readonly name = input.required<string>();
  readonly label = input('');
  readonly disabled = input(false);
  readonly value = model('');
}

export interface Opt {
  value: string | number;
  name: string;
}

/** One choice from an Odoo list (country, state, education level, relation), searchable as you type. */
@Component({
  selector: 'exam-pick',
  imports: [FormsModule, TuiChevron, TuiComboBox, TuiDataList, TuiDropdown, TuiFilterByInputPipe, TuiLabel, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <tui-textfield tuiChevron [stringify]="text">
      <label tuiLabel>{{ label() }}</label>
      <input tuiComboBox [attr.aria-label]="label()" [matcher]="matcher" [ngModel]="value()" (ngModelChange)="value.set($event)" [ngModelOptions]="{ standalone: true }" [disabled]="disabled()" />
      <tui-data-list *tuiDropdown>
        @for (o of options() | tuiFilterByInput; track o.value) { <button tuiOption type="button" [value]="o.value">{{ o.name }}</button> }
      </tui-data-list>
    </tui-textfield>
  `,
})
export class Pick {
  readonly label = input('');
  readonly options = input<readonly Opt[]>([]);
  readonly disabled = input(false);
  readonly value = model<string | number | null>(null);
  /** the control holds the option's value; the textbox and the filter show its name */
  protected readonly text = (x: Opt | string | number | null): string => (x !== null && typeof x === 'object' ? x.name : (this.options().find((o) => o.value === x)?.name ?? ''));
  protected readonly matcher = (x: string | number, q: string): boolean => this.text(x).toLowerCase() === q.toLowerCase();
}

const STRENGTH = ['register.strength_weak', 'register.strength_fair', 'register.strength_good', 'register.strength_strong'];

/** The new password and its confirmation, with the app's checklist and strength meter (APP account-password-setup). */
@Component({
  selector: 'exam-new-password',
  imports: [FormsModule, TranslocoPipe, TuiIcon, TuiInput, TuiLabel, TuiPassword, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <tui-textfield>
      <label tuiLabel for="reg-pw">{{ 'register.password' | transloco }}</label>
      <input tuiInput id="reg-pw" type="password" autocomplete="new-password" dir="ltr" [(ngModel)]="pw" [ngModelOptions]="{ standalone: true }" [disabled]="disabled()" />
      <tui-icon tuiPassword />
    </tui-textfield>
    @if (pw()) { <p class="exam-muted">{{ 'register.strength' | transloco }}: <strong>{{ strength() | transloco }}</strong></p> }
    <tui-textfield>
      <label tuiLabel for="reg-pw2">{{ 'register.password_confirm' | transloco }}</label>
      <input tuiInput id="reg-pw2" type="password" autocomplete="new-password" dir="ltr" [(ngModel)]="pw2" [ngModelOptions]="{ standalone: true }" [disabled]="disabled()" />
      <tui-icon tuiPassword />
    </tui-textfield>
    <ul class="rules">
      @for (r of rules(); track r.key) {
        <li [class.ok]="r.ok"><tui-icon [icon]="r.ok ? '@tui.check' : '@tui.circle'" aria-hidden="true" />{{ r.key | transloco }}</li>
      }
    </ul>
    <p class="exam-muted">{{ 'register.password_hint' | transloco }}</p>
  `,
  styles: `
    :host { display: grid; gap: 1rem; }
    .rules { display: grid; gap: .25rem; margin: 0; padding: 0; list-style: none; font-size: .875rem; color: var(--tui-text-secondary); }
    .rules li { display: flex; gap: .5rem; align-items: center; }
    .rules li.ok { color: var(--tui-text-positive); }
    .rules tui-icon { font-size: 1rem; }
  `,
})
export class NewPassword {
  readonly pw = model('');
  readonly pw2 = model('');
  readonly disabled = input(false);
  private readonly checks = computed(() => passwordChecks(this.pw(), this.pw2()));
  protected readonly strength = computed(() => STRENGTH[passwordStrength(this.pw()) - 1]!);
  protected readonly rules = computed(() => {
    const c = this.checks();
    return [
      { key: 'register.rule_length', ok: c.length },
      { key: 'register.rule_english', ok: c.english },
      { key: 'register.rule_spaces', ok: c.spaces },
      { key: 'register.rule_match', ok: c.match },
    ];
  });
  /** the first thing wrong, in the app's order (APP account-password-setup.ts); null when the pair is fine */
  readonly problem = computed(() => {
    const c = this.checks();
    if (!this.pw()) return 'register.password_required';
    if (!c.english) return 'register.password_arabic';
    if (!c.spaces) return 'register.password_spaces';
    if (!c.length) return 'register.password_short';
    if (!this.pw2()) return 'register.confirm_required';
    return c.match ? null : 'register.password_mismatch';
  });
}
