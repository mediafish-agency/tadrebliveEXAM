import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { getCountries } from 'libphonenumber-js/min';
import { firstValueFrom } from 'rxjs';
import { type ApiError, apiError } from '../core/api';
import { I18nService } from '../core/i18n';
import { Session, type User } from '../core/session';
import { squareJpeg } from '../core/square-jpeg';
import { type Opt, Pick } from './register/fields';

interface Profile {
  account_number: string;
  firstname: string;
  lastname: string;
  city: string;
  country: string;
  address: string;
  picture: string | null;
}

/**
 * «الملف الشخصي» (APP user/pages/about, own profile; 02 I13): the account number, the picture and the details the
 * app's edit form changes (names, city, country, address). Moodle keeps them; the BFF uses the session's user.
 */
@Component({
  selector: 'exam-profile',
  imports: [FormsModule, Pick, TranslocoPipe, TuiButton, TuiButtonLoading, TuiInput, TuiLabel, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2>{{ 'account.profile' | transloco }}</h2>
    @if (loadError()) {
      <p class="exam-error" role="alert">{{ loadError()!.key | transloco }}</p>
      <button tuiButton type="button" appearance="secondary" size="s" (click)="load()">{{ 'account.try_again' | transloco }}</button>
    } @else if (!loaded()) {
      <p class="exam-muted">{{ 'account.loading' | transloco }}</p>
    } @else {
      <div class="who">
        @if (picture(); as src) {
          <img class="avatar" [src]="src" [alt]="'account.picture' | transloco" width="96" height="96" />
        } @else {
          <span class="avatar initial" aria-hidden="true">{{ first().trim().charAt(0) }}</span>
        }
        <div class="who-text">
          <p>{{ 'account.account_number' | transloco }}: <strong dir="ltr">{{ accountNumber() }}</strong></p>
          <input #file type="file" accept="image/*" hidden (change)="pick($event)" />
          <button tuiButton type="button" appearance="secondary" size="s" [loading]="uploading()" [disabled]="saving()" (click)="file.click()">
            {{ 'account.new_picture' | transloco }}
          </button>
        </div>
      </div>
      @if (pictureError(); as k) { <p class="exam-error" role="alert">{{ k | transloco }}</p> }
      <form class="exam-form" (ngSubmit)="save()">
        <tui-textfield>
          <label tuiLabel for="pf-first">{{ 'account.first_name' | transloco }}</label>
          <input tuiInput id="pf-first" autocomplete="given-name" maxlength="100" [(ngModel)]="first" [ngModelOptions]="{ standalone: true }" [disabled]="saving()" />
        </tui-textfield>
        <tui-textfield>
          <label tuiLabel for="pf-last">{{ 'account.last_name' | transloco }}</label>
          <input tuiInput id="pf-last" autocomplete="family-name" maxlength="100" [(ngModel)]="last" [ngModelOptions]="{ standalone: true }" [disabled]="saving()" />
        </tui-textfield>
        <tui-textfield>
          <label tuiLabel for="pf-city">{{ 'account.city' | transloco }}</label>
          <input tuiInput id="pf-city" autocomplete="address-level2" maxlength="120" [(ngModel)]="city" [ngModelOptions]="{ standalone: true }" [disabled]="saving()" />
        </tui-textfield>
        <exam-pick [label]="'account.country' | transloco" [options]="countries()" [(value)]="country" [disabled]="saving()" />
        <tui-textfield>
          <label tuiLabel for="pf-address">{{ 'account.address' | transloco }}</label>
          <input tuiInput id="pf-address" autocomplete="street-address" maxlength="255" [(ngModel)]="address" [ngModelOptions]="{ standalone: true }" [disabled]="saving()" />
        </tui-textfield>
        @if (tried() && problem(); as p) { <p class="exam-error" role="alert">{{ p | transloco }}</p> }
        @if (saveError(); as e) { <p class="exam-error" role="alert">{{ e.key | transloco }}</p> }
        @if (saved()) { <p class="exam-ok" role="status">{{ 'account.profile_saved' | transloco }}</p> }
        <button tuiButton type="submit" appearance="accent" [loading]="saving()" [disabled]="uploading()">{{ 'account.save_profile' | transloco }}</button>
      </form>
    }
  `,
  styles: `
    :host { display: grid; gap: 1rem; }
    h2 { margin: 0; font-size: 1rem; font-weight: 600; }
    .who { display: flex; gap: 1rem; align-items: center; }
    .who-text { display: grid; gap: .5rem; justify-items: start; }
    .who-text p { margin: 0; }
    .avatar { flex: none; inline-size: 6rem; block-size: 6rem; border-radius: 50%; object-fit: cover; }
    .initial { display: grid; place-items: center; background: var(--tui-background-neutral-1); font-size: 2rem; font-weight: 600; }
  `,
})
export class ProfileCard {
  private readonly http = inject(HttpClient);
  private readonly session = inject(Session);
  private readonly i18n = inject(I18nService);
  /** the Moodle token has expired: the page logs out */
  readonly expired = output();

  protected readonly loaded = signal(false);
  protected readonly loadError = signal<ApiError | null>(null);
  protected readonly accountNumber = signal('');
  protected readonly picture = signal<string | null>(null);
  protected readonly first = signal('');
  protected readonly last = signal('');
  protected readonly city = signal('');
  protected readonly country = signal<string | number | null>(null);
  protected readonly address = signal('');
  protected readonly saving = signal(false);
  protected readonly uploading = signal(false);
  protected readonly tried = signal(false);
  protected readonly saved = signal(false);
  protected readonly saveError = signal<ApiError | null>(null);
  protected readonly pictureError = signal<string | null>(null);

  /** Moodle keeps ISO codes; the names come from the browser in the page language */
  protected readonly countries = computed<Opt[]>(() => {
    const lang = this.i18n.lang();
    const names = new Intl.DisplayNames([lang], { type: 'region' });
    const codes = new Set<string>(getCountries());
    if (typeof this.country() === 'string' && this.country()) codes.add(this.country() as string);
    return [...codes].map((c) => ({ value: c, name: names.of(c) ?? c })).sort((a, b) => a.name.localeCompare(b.name, lang));
  });
  /** the app asks for both names (APP about.ts editProfile: core.required) */
  protected readonly problem = computed(() => (!this.first().trim() ? 'account.first_required' : !this.last().trim() ? 'account.last_required' : null));

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      const p = await firstValueFrom(this.http.get<Profile>('/api/account/profile'));
      this.accountNumber.set(p.account_number);
      this.picture.set(p.picture);
      this.first.set(p.firstname);
      this.last.set(p.lastname);
      this.city.set(p.city);
      this.country.set(p.country || null);
      this.address.set(p.address);
      this.loaded.set(true);
    } catch (e) {
      const err = apiError(e);
      if (err.code === 'login_required') return this.expired.emit();
      this.loadError.set(err);
    }
  }

  protected async save(): Promise<void> {
    this.tried.set(true);
    this.saved.set(false);
    if (this.problem() || this.saving()) return;
    this.saving.set(true);
    this.saveError.set(null);
    try {
      const body = { firstname: this.first().trim(), lastname: this.last().trim(), city: this.city().trim(), country: (this.country() as string | null) ?? '', address: this.address().trim() };
      const r = await firstValueFrom(this.http.post<{ ok: true; user: User }>('/api/account/profile', body));
      this.session.user.set(r.user);
      this.saved.set(true);
    } catch (e) {
      const err = apiError(e);
      if (err.code === 'login_required') return this.expired.emit();
      this.saveError.set(err);
    } finally {
      this.saving.set(false);
    }
  }

  protected async pick(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // the same file can be picked again
    if (!file) return;
    this.pictureError.set(null);
    let url: string;
    try {
      url = await squareJpeg(file);
    } catch {
      return this.pictureError.set('account.picture_unreadable');
    }
    this.uploading.set(true);
    try {
      const r = await firstValueFrom(this.http.post<{ picture: string | null }>('/api/account/picture', { image_base64: url.slice(url.indexOf(',') + 1) }));
      this.picture.set(r.picture);
    } catch (e) {
      const err = apiError(e);
      if (err.code === 'login_required') return this.expired.emit();
      // Moodle refuses pictures when the site turns them off (core_user_update_picture: userimagesdisabled)
      this.pictureError.set(err.code === 'rejected' ? 'account.picture_refused' : err.key);
    } finally {
      this.uploading.set(false);
    }
  }
}
