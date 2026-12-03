import { HttpClient } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { parsePhoneNumberFromString } from 'libphonenumber-js/min';
import { firstValueFrom } from 'rxjs';
import { apiError, errorParams } from '../../core/api';
import { I18nService } from '../../core/i18n';

/** Odoo's step names (mf_registration_session.py STEP_SEQUENCE); Odoo answers the next one after each save. */
export const STEPS = [
  'account_signup', 'otp_verify', 'password_setup', 'account_information', 'account_address', 'education_information',
  'parent_information', 'user_image', 'more_contact',
] as const;
export type Step = (typeof STEPS)[number];
export const asStep = (v: unknown): Step | null => (STEPS as readonly unknown[]).includes(v) ? (v as Step) : null;

/** GET /api/register (Odoo registration_resume): the saved answers come only after the OTP. */
export interface Resume {
  current_step?: string;
  phone_e164?: string;
  saved_account_info?: { first_name: string; last_name: string; gender: string; date_of_birth: string };
  saved_education_info?: Record<'education_system_code' | 'education_language_code' | 'education_stage_code' | 'education_grade_code' | 'education_branch_code', string>;
  saved_parent_info?: { first_name: string; last_name: string; gender: string; phone_e164: string; phone_country_code: string; relation: string };
  saved_user_image?: { has_image: boolean };
  saved_more_contact?: { extra_mobile_e164: string; extra_mobile_country_code: string; extra_email: string; extra_mobile_otp_verified: boolean };
}
export interface OtpSent {
  channel?: string;
}

/** The app waits 60 s before a resend (APP account-otp-verify.ts RESEND_COOLDOWN). */
export const RESEND_WAIT = 60;

/** Seconds left before a resend, counting down; call from a component constructor. */
export function countdown(start: number) {
  const left = signal(start);
  const t = setInterval(() => left.update((s) => (s > 0 ? s - 1 : 0)), 1000);
  inject(DestroyRef).onDestroy(() => clearInterval(t));
  return left;
}

/**
 * The registration in this tab (02 I2–I7): which step shows, what was sent, and the calls to /api/register. Odoo
 * decides the order (education → parent only when the system needs one); Back walks this tab's own trail.
 */
@Injectable()
export class RegisterFlow {
  private http = inject(HttpClient);
  private i18n = inject(I18nService);

  /** null while loading */
  readonly step = signal<Step | null>(null);
  readonly busy = signal(false);
  readonly error = signal<{ key: string; params: Record<string, unknown> } | null>(null);
  readonly saved = signal<Resume>({});
  /** set when the account exists but this browser was not logged in (a device rule): sign in instead */
  readonly created = signal(false);
  readonly channel = signal('sms');
  private readonly trail = signal<Step[]>([]);
  readonly canGoBack = computed(() => this.trail().length > 0);
  /** what this tab sent per step: a form opened again by Back shows it */
  readonly sent: Partial<Record<Step, Record<string, unknown>>> = {};
  /** in memory only: registration_complete takes it again, Odoo does not keep it (APP registration.ts complete) */
  password: string | null = null;
  /** the account phone (E.164) and its country: the address's default country, and the parent / extra-mobile checks */
  phone = '';
  phoneCountry = 'EG';
  parentPhone = '';
  /** the second mobile whose code was verified in this tab */
  extraVerified = '';
  /** seconds before the first resend on the code step (0 after a reload: the code may be old) */
  resendWait = 0;

  async init(): Promise<void> {
    await this.run(async () => {
      const r = await this.get<Resume>('/api/register').catch(() => this.post<Resume>('start', { lang: this.i18n.lang() }));
      this.absorb(r);
      this.step.set(asStep(r.current_step) ?? 'account_signup');
    });
  }

  /** registration_resume after the OTP, for the saved answers (best effort, as the app). */
  async resume(): Promise<void> {
    const r = await this.get<Resume>('/api/register').catch(() => null);
    if (r) this.absorb(r);
  }

  /** `fresh`: the trail restarts (after the OTP there is no way back to the phone). */
  go(next: Step, fresh = false): void {
    const cur = this.step();
    this.trail.set(fresh || !cur ? [] : [...this.trail(), cur]);
    this.error.set(null);
    this.step.set(next);
  }

  back(): void {
    const t = [...this.trail()];
    const prev = t.pop();
    if (!prev) return;
    this.trail.set(t);
    this.error.set(null);
    this.step.set(prev);
  }

  /** registration_save_step, then Odoo's next step. */
  save(step: Step, body: Record<string, unknown>): Promise<boolean> {
    return this.run(async () => {
      const r = await this.post<{ current_step?: string }>(`step/${step}`, body);
      this.sent[step] = body;
      const next = asStep(r.current_step);
      if (next && next !== step) this.go(next);
    });
  }

  /**
   * One call at a time, its error shown under the form. `keys` names what an error means on this step (Odoo's
   * refusals carry no reason the BFF passes on). An expired session starts a new one at the phone step.
   */
  async run(work: () => Promise<void>, keys: Record<string, string> = {}): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    this.error.set(null);
    try {
      await work();
      return true;
    } catch (e) {
      const err = apiError(e);
      this.error.set({ key: keys[err.code] ?? (err.code === 'flow_expired' ? 'register.expired' : err.key), params: errorParams(err) });
      if (err.code === 'flow_expired') {
        this.trail.set([]);
        this.step.set('account_signup');
        await this.post('start', { lang: this.i18n.lang() }).catch(() => undefined);
      }
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  post<T>(path: string, body: unknown): Promise<T> {
    return firstValueFrom(this.http.post<T>(`/api/register/${path}`, body));
  }

  get<T>(url: string): Promise<T> {
    return firstValueFrom(this.http.get<T>(url));
  }

  /** GET /api/lookups/<path> in the page's language. */
  lookup<T>(path: string, params: Record<string, string> = {}): Promise<T> {
    return firstValueFrom(this.http.get<T>(`/api/lookups/${path}`, { params: { ...params, lang: this.i18n.lang() } }));
  }

  private absorb(r: Resume): void {
    this.saved.set(r);
    if (r.phone_e164) {
      this.phone = r.phone_e164;
      this.phoneCountry = parsePhoneNumberFromString(r.phone_e164)?.country ?? this.phoneCountry;
    }
    if (r.saved_parent_info?.phone_e164) this.parentPhone = r.saved_parent_info.phone_e164;
  }
}
