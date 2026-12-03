import { ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiDay } from '@taiga-ui/cdk';
import { TuiButton, TuiCalendar, TuiDropdown, TuiInput, TuiLabel, TuiTextfield, tuiDateFormatProvider } from '@taiga-ui/core';
import { TuiButtonLoading, TuiInputDate } from '@taiga-ui/kit';
import { GenderField, NewPassword, type Opt, Pick } from './fields';
import { RegisterFlow } from './flow';
import { oldEnough } from './rules';

/** «إنشاء كلمة المرور» (APP account-password-setup): Odoo checks it and forgets it; registration_complete gets it again. */
@Component({
  selector: 'exam-reg-password',
  imports: [FormsModule, NewPassword, TranslocoPipe, TuiButton, TuiButtonLoading],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="exam-form" (ngSubmit)="submit()">
      <h1>{{ 'register.password_title' | transloco }}</h1>
      <exam-new-password [(pw)]="pw" [(pw2)]="pw2" [disabled]="flow.busy()" />
      @if (tried() && fields().problem(); as p) { <p class="exam-error" role="alert">{{ p | transloco }}</p> }
      <button tuiButton type="submit" appearance="accent" [loading]="flow.busy()">{{ 'register.continue' | transloco }}</button>
    </form>
  `,
})
export class PasswordStep {
  protected readonly flow = inject(RegisterFlow);
  protected readonly fields = viewChild.required(NewPassword);
  protected readonly pw = signal(this.flow.password ?? '');
  protected readonly pw2 = signal(this.flow.password ?? '');
  protected readonly tried = signal(false);

  protected submit(): Promise<boolean> | void {
    this.tried.set(true);
    if (this.fields().problem()) return;
    this.flow.password = this.pw();
    return this.flow.save('password_setup', { password: this.pw() });
  }
}

/** «معلومات الحساب» (APP account-information): names, gender, date of birth (6 years old at least). */
@Component({
  selector: 'exam-reg-info',
  imports: [FormsModule, GenderField, TranslocoPipe, TuiButton, TuiButtonLoading, TuiCalendar, TuiDropdown, TuiInput, TuiInputDate, TuiLabel, TuiTextfield],
  providers: [tuiDateFormatProvider({ mode: 'dd/mm/yyyy', separator: '/' })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="exam-form" (ngSubmit)="submit()">
      <h1>{{ 'register.info_title' | transloco }}</h1>
      <p class="exam-warn">{{ 'register.info_warning' | transloco }}</p>
      <tui-textfield>
        <label tuiLabel for="reg-first">{{ 'register.first_name' | transloco }}</label>
        <input tuiInput id="reg-first" autocomplete="given-name" maxlength="100" [(ngModel)]="first" [ngModelOptions]="{ standalone: true }" [disabled]="flow.busy()" />
      </tui-textfield>
      <tui-textfield>
        <label tuiLabel for="reg-last">{{ 'register.last_name' | transloco }}</label>
        <input tuiInput id="reg-last" autocomplete="family-name" maxlength="100" [(ngModel)]="last" [ngModelOptions]="{ standalone: true }" [disabled]="flow.busy()" />
      </tui-textfield>
      <exam-gender name="reg-gender" [label]="'register.gender' | transloco" [(value)]="gender" [disabled]="flow.busy()" />
      <tui-textfield>
        <label tuiLabel for="reg-dob">{{ 'register.dob' | transloco }}</label>
        <input tuiInputDate id="reg-dob" [min]="min" [max]="max" [(ngModel)]="dob" [ngModelOptions]="{ standalone: true }" [disabled]="flow.busy()" />
        <tui-calendar *tuiDropdown />
      </tui-textfield>
      @if (tried() && problem(); as p) { <p class="exam-error" role="alert">{{ p | transloco }}</p> }
      <button tuiButton type="submit" appearance="accent" [loading]="flow.busy()">{{ 'register.continue' | transloco }}</button>
    </form>
  `,
})
export class InfoStep {
  protected readonly flow = inject(RegisterFlow);
  private readonly start = (this.flow.sent.account_information ?? this.flow.saved().saved_account_info ?? {}) as Partial<Record<string, string>>;
  protected readonly first = signal(this.start['first_name'] ?? '');
  protected readonly last = signal(this.start['last_name'] ?? '');
  protected readonly gender = signal(this.start['gender'] ?? '');
  protected readonly dob = signal<TuiDay | null>(/^\d{4}-\d{2}-\d{2}$/.test(this.start['date_of_birth'] ?? '') ? TuiDay.jsonParse(this.start['date_of_birth']!) : null);
  private readonly today = TuiDay.currentLocal();
  protected readonly min = this.today.append({ year: -120 });
  protected readonly max = this.today.append({ year: -6 });
  protected readonly tried = signal(false);
  protected readonly problem = computed(() => {
    if (!this.first().trim()) return 'register.first_required';
    if (!this.last().trim()) return 'register.last_required';
    if (!this.gender()) return 'register.gender_required';
    const d = this.dob();
    if (!d) return 'register.dob_required';
    return oldEnough(d, this.today) ? null : 'register.dob_too_young';
  });

  protected submit(): Promise<boolean> | void {
    this.tried.set(true);
    if (this.problem()) return;
    return this.flow.save('account_information', {
      first_name: this.first().trim(), last_name: this.last().trim(), gender: this.gender(), date_of_birth: this.dob()!.toJSON(),
    });
  }
}

interface Place {
  id: number;
  name: string;
  code?: string;
}

/**
 * «عنوانك» (APP account-address): the country (the signup phone's by default) and its state when it has any, street,
 * city, postal code. Odoo does not resume it; Back shows what this tab sent.
 */
@Component({
  selector: 'exam-reg-address',
  imports: [FormsModule, Pick, TranslocoPipe, TuiButton, TuiButtonLoading, TuiInput, TuiLabel, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="exam-form" (ngSubmit)="submit()">
      <h1>{{ 'register.address_title' | transloco }}</h1>
      @if (countries(); as list) {
        <exam-pick [label]="'register.country' | transloco" [options]="list" [value]="country()" (valueChange)="pickCountry($event)" [disabled]="flow.busy()" />
      } @else if (countriesFailed()) {
        <p class="exam-error" role="alert">{{ 'register.countries_failed' | transloco }}</p>
        <button tuiButton type="button" appearance="secondary" size="s" (click)="loadCountries()">{{ 'register.try_again' | transloco }}</button>
      } @else {
        <p class="exam-muted">{{ 'register.countries_loading' | transloco }}</p>
      }
      @if (states().length) {
        <exam-pick [label]="'register.state' | transloco" [options]="states()" [(value)]="state" [disabled]="flow.busy()" />
      } @else if (statesFailed()) {
        <p class="exam-muted">{{ 'register.states_failed' | transloco }}</p>
      }
      <tui-textfield>
        <label tuiLabel for="reg-street">{{ 'register.street' | transloco }}</label>
        <input tuiInput id="reg-street" autocomplete="street-address" maxlength="200" [(ngModel)]="street" [ngModelOptions]="{ standalone: true }" [disabled]="flow.busy()" />
      </tui-textfield>
      <tui-textfield>
        <label tuiLabel for="reg-city">{{ 'register.city' | transloco }}</label>
        <input tuiInput id="reg-city" autocomplete="address-level2" maxlength="100" [(ngModel)]="city" [ngModelOptions]="{ standalone: true }" [disabled]="flow.busy()" />
      </tui-textfield>
      <tui-textfield>
        <label tuiLabel for="reg-zip">{{ 'register.zip' | transloco }}</label>
        <input tuiInput id="reg-zip" inputmode="numeric" autocomplete="postal-code" maxlength="20" [(ngModel)]="zip" [ngModelOptions]="{ standalone: true }" [disabled]="flow.busy()" />
      </tui-textfield>
      @if (tried() && problem(); as p) { <p class="exam-error" role="alert">{{ p | transloco }}</p> }
      <button tuiButton type="submit" appearance="accent" [loading]="flow.busy()" [disabled]="!countries()">{{ 'register.continue' | transloco }}</button>
    </form>
  `,
})
export class AddressStep {
  protected readonly flow = inject(RegisterFlow);
  private readonly start = (this.flow.sent.account_address ?? {}) as { country_id?: number; state_id?: number | null; street?: string; city?: string; zip?: string };
  protected readonly countries = signal<Opt[] | null>(null);
  protected readonly countriesFailed = signal(false);
  protected readonly states = signal<Opt[]>([]);
  protected readonly statesFailed = signal(false);
  protected readonly country = signal<number | null>(this.start.country_id ?? null);
  protected readonly state = signal<string | number | null>(this.start.state_id ?? null);
  protected readonly street = signal(this.start.street ?? '');
  protected readonly city = signal(this.start.city ?? '');
  protected readonly zip = signal(this.start.zip ?? '');
  protected readonly tried = signal(false);
  /** the state is asked only when the country has states, or when they could not be loaded (APP syncStateValidator) */
  protected readonly problem = computed(() => {
    if (this.country() === null) return 'register.country_required';
    if (this.states().length && this.state() === null) return 'register.state_required';
    if (!this.street().trim()) return 'register.street_required';
    if (!this.city().trim()) return 'register.city_required';
    return null;
  });

  constructor() {
    void this.loadCountries();
  }

  protected async loadCountries(): Promise<void> {
    this.countriesFailed.set(false);
    let list: Place[];
    try {
      list = (await this.flow.lookup<{ countries?: Place[] }>('countries')).countries ?? [];
    } catch {
      list = [];
    }
    if (!list.length) {
      this.countriesFailed.set(true);
      return;
    }
    this.countries.set(list.map((c) => ({ value: c.id, name: c.name })));
    if (this.country() === null) this.country.set(list.find((c) => c.code?.toUpperCase() === this.flow.phoneCountry)?.id ?? null);
    const id = this.country();
    if (id !== null) await this.loadStates(id);
  }

  protected pickCountry(v: string | number | null): void {
    const id = v === null ? null : Number(v);
    if (id === this.country()) return;
    this.country.set(id);
    this.state.set(null);
    this.states.set([]);
    if (id !== null) void this.loadStates(id);
  }

  private async loadStates(id: number): Promise<void> {
    this.statesFailed.set(false);
    try {
      const r = await this.flow.lookup<{ states?: Place[] }>(`countries/${id}/states`);
      if (this.country() === id) this.states.set((r.states ?? []).map((s) => ({ value: s.id, name: s.name })));
    } catch {
      if (this.country() === id) this.statesFailed.set(true);
    }
  }

  protected submit(): Promise<boolean> | void {
    this.tried.set(true);
    if (this.problem() || !this.countries()) return;
    const state = this.states().length ? this.state() : null;
    return this.flow.save('account_address', {
      country_id: this.country(), state_id: state === null ? null : Number(state), street: this.street().trim(), city: this.city().trim(), zip: this.zip().trim(),
    });
  }
}
