import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, output, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { I18nService } from '../core/i18n';
import { dayDate, elapsed, formatTime, type LearnContents, statusState } from './learn';

/**
 * The app's subscription status card (APP course/components/subscription-status): started → ends, the time left
 * (amber within 7 days, red within one), the elapsed bar, "Renewed until" and Renew, disabled until the cart (P5).
 * Ticks every minute; at the end it hides and tells the page, which asks Odoo once more (a queued renewal may be the
 * active line now). Unlike the app, the dates follow a language switch at once.
 */
@Component({
  selector: 'exam-subscription-card',
  imports: [TranslocoPipe, TuiButton, TuiIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (state() !== 'ended') {
      <div class="card" [class]="state()" role="group" [attr.aria-label]="'learn.subscription_title' | transloco">
        <div class="row">
          @if (started()) {
            <div class="date"><span class="cap">{{ 'learn.subscription_starts' | transloco }}</span><span class="val">{{ started() }}</span></div>
            <tui-icon class="to" [icon]="i18n.isRtl() ? '@tui.arrow-left' : '@tui.arrow-right'" aria-hidden="true" />
          }
          <div class="date"><span class="cap">{{ 'learn.subscription_ends' | transloco }}</span><span class="val">{{ ends() }}</span></div>
          <span class="pill"><tui-icon icon="@tui.hourglass" aria-hidden="true" />{{ 'learn.subscription_remaining' | transloco: { $a: left() } }}</span>
        </div>
        @if (bar() !== null) {
          <div class="bar" aria-hidden="true"><div [style.inline-size.%]="bar()"></div></div>
        }
        @if (renewed() || status().can_renew) {
          <div class="foot">
            @if (renewed()) {
              <span class="renewed"><tui-icon icon="@tui.rotate-cw" aria-hidden="true" />{{ 'learn.subscription_renewed_until' | transloco: { $a: renewed() } }}</span>
            }
            @if (status().can_renew) {
              <!-- the app adds the renewal to the cart: disabled until P5 -->
              <button tuiButton type="button" appearance="outline" size="xs" iconStart="@tui.rotate-cw" class="renew" [disabled]="true">{{ 'learn.subscription_renew' | transloco }}</button>
            }
          </div>
        }
      </div>
    }
  `,
  styles: `
    /* APP subscription-status.scss: success, warning-shade, danger of the light theme */
    .card { --accent: #2e7d32; display: grid; gap: .5rem; padding: .625rem .75rem; border: 1px solid color-mix(in srgb, var(--accent) 28%, transparent); border-radius: 14px; background: color-mix(in srgb, var(--accent) 7%, transparent); }
    .card.soon { --accent: #815713; }
    .card.urgent { --accent: #c62828; }
    .row { display: flex; flex-wrap: wrap; gap: .5rem .75rem; align-items: center; }
    .date { display: grid; }
    .cap { font-size: .625rem; color: var(--tui-text-secondary); }
    .val { font-size: .875rem; font-weight: 500; white-space: nowrap; }
    .to { font-size: .875rem; color: var(--tui-text-secondary); }
    /* the accent darkened for small text: the app's green and red on their tints are under AA 4.5:1 */
    .pill { display: inline-flex; gap: .25rem; align-items: center; margin-inline-start: auto; padding: .25rem .625rem; border-radius: 999px; background: color-mix(in srgb, var(--accent) 14%, transparent); color: color-mix(in srgb, var(--accent) 80%, #000); font-size: .75rem; font-weight: 500; }
    .pill tui-icon { font-size: .75rem; }
    .bar { block-size: 4px; border-radius: 2px; background: color-mix(in srgb, var(--accent) 16%, transparent); overflow: hidden; }
    .bar div { block-size: 100%; background: var(--accent); transition: inline-size .4s ease-out; }
    @media (prefers-reduced-motion: reduce) { .bar div { transition: none; } }
    .foot { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
    .renewed { display: inline-flex; gap: .25rem; align-items: center; font-size: .75rem; color: var(--tui-text-secondary); }
    .renewed tui-icon { font-size: .6875rem; color: #2e7d32; }
    .renew { margin-inline-start: auto; color: var(--accent); }
  `,
})
export class SubscriptionCard {
  readonly status = input.required<NonNullable<LearnContents['status']>>();
  /** the line has run out */
  readonly ended = output<void>();

  protected readonly i18n = inject(I18nService);
  private readonly now = signal(Math.floor(Date.now() / 1000));
  private readonly secondsLeft = computed(() => Math.max(0, this.status().end_timestamp - this.now()));
  protected readonly state = computed(() => statusState(this.secondsLeft()));
  /** whole minutes, never under one (APP subscription-status.ts:209) */
  protected readonly left = computed(() => {
    const s = this.secondsLeft();
    return formatTime(Math.max(60, s - (s % 60)), (k) => this.i18n.t(k));
  });
  protected readonly bar = computed(() => elapsed(this.status().start_timestamp, this.status().end_timestamp, this.now()));
  protected readonly started = computed(() => dayDate(this.status().start_date, this.i18n.lang()));
  protected readonly ends = computed(() => dayDate(this.status().end_date, this.i18n.lang()));
  protected readonly renewed = computed(() => dayDate(this.status().renewed_until, this.i18n.lang()));

  constructor() {
    const timer = setInterval(() => this.now.set(Math.floor(Date.now() / 1000)), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
    effect(() => {
      if (this.state() === 'ended') untracked(() => this.ended.emit());
    });
  }
}
