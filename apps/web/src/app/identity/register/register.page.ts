import { ChangeDetectionStrategy, Component, effect, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton } from '@taiga-ui/core';
import { AddressStep, InfoStep, PasswordStep } from './about.steps';
import { EducationStep } from './education.step';
import { ImageStep, ParentStep } from './family.steps';
import { RegisterFlow } from './flow';
import { MoreStep } from './more.step';
import { OtpStep, SignupStep } from './phone.steps';

/**
 * The app's 9-step registration over /api/register (02 I2–I7): one screen per Odoo step, in the order Odoo answers;
 * a reload resumes at Odoo's current step with its saved answers. Done → logged in on /categories.
 */
@Component({
  selector: 'exam-register',
  providers: [RegisterFlow],
  imports: [AddressStep, EducationStep, ImageStep, InfoStep, MoreStep, OtpStep, ParentStep, PasswordStep, RouterLink, SignupStep, TranslocoPipe, TuiButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="exam-page">
      <section class="exam-card">
        @if (flow.created()) {
          <h1>{{ 'register.created_title' | transloco }}</h1>
          <p>{{ 'register.created_sign_in' | transloco }}</p>
          <a tuiButton appearance="accent" routerLink="/login">{{ 'login.submit' | transloco }}</a>
        } @else {
          @switch (flow.step()) {
            @case ('account_signup') { <exam-reg-signup /> }
            @case ('otp_verify') { <exam-reg-otp /> }
            @case ('password_setup') { <exam-reg-password /> }
            @case ('account_information') { <exam-reg-info /> }
            @case ('account_address') { <exam-reg-address /> }
            @case ('education_information') { <exam-reg-education /> }
            @case ('parent_information') { <exam-reg-parent /> }
            @case ('user_image') { <exam-reg-image /> }
            @case ('more_contact') { <exam-reg-more /> }
            @default { @if (!flow.error()) { <p class="exam-muted">{{ 'register.loading' | transloco }}</p> } }
          }
          @if (flow.error(); as e) { <p class="exam-error" role="alert">{{ e.key | transloco: e.params }}</p> }
          @if (flow.canGoBack()) {
            <button tuiButton type="button" appearance="flat" size="s" [disabled]="flow.busy()" (click)="flow.back()">{{ 'common.back' | transloco }}</button>
          }
          <a routerLink="/login">{{ 'register.have_account' | transloco }}</a>
        }
      </section>
    </main>
  `,
})
export class RegisterPage {
  protected readonly flow = inject(RegisterFlow);

  constructor() {
    void this.flow.init();
    // a new step starts at its title, not where the last one's button was
    effect(() => {
      this.flow.step();
      window.scrollTo({ top: 0 });
    });
  }
}
