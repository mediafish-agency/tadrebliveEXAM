import { ChangeDetectionStrategy, Component, type ElementRef, afterNextRender, computed, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { formatTime, userDate } from '../learn/learn';
import { type PayStart, expiryTone, groupReference } from './cart';
import { PAY_STYLES, PayPage, PayState } from './pay.page';

/**
 * The app's reference-code page (APP cart/pages/pay-refcode, route `cart/pay/refcode?methodId=`): it inits on open
 * (on a pending cart that is the resume, the same voucher), then shows Fawry's reference to pay at an outlet, the
 * amount, the expiry, the steps, Done and Start over. No poll: the webhook or the crons settle it (pay-refcode.ts :51-54).
 */
@Component({
  selector: 'exam-pay-refcode-page',
  imports: [PayState, RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiLoader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let c = store.cart();
    @let v = view();
    <a class="back" routerLink="/cart/checkout">
      <tui-icon [icon]="i18n.isRtl() ? '@tui.arrow-right' : '@tui.arrow-left'" aria-hidden="true" />{{ 'common.back' | transloco }}
    </a>
    <h1 tabindex="-1">{{ 'cart.pay_refcode_title' | transloco }}</h1>
    <p class="status" role="status">@if (status(); as s) { {{ s | transloco }} }</p>
    @if (error(); as k) {
      <p class="exam-error" role="alert">{{ k | transloco: params() }}</p>
    }

    @if (shared(v)) {
      <exam-pay-state [view]="v" [readKey]="readKey()" (retry)="reload()" />
    } @else {
      @switch (v) {
        @case ('open') {
          <!-- the status region speaks (pay-refcode.html :12-17) -->
          <div class="state"><tui-loader size="l" /></div>
        }
        @case ('ready') {
          <!-- the init failed and the cart is unlocked: the error line above -->
          <button tuiButton type="button" appearance="accent" (click)="start()">{{ 'account.try_again' | transloco }}</button>
        }
        @default {
          @if (voucher(); as r) {
            <!-- pay-refcode.html :25-116 -->
            <section class="card">
              <div class="head">
                <!-- a heading that takes focus: the reference is the page's result -->
                <h2 #voucherHead class="eyebrow" tabindex="-1">{{ 'cart.refcode_label' | transloco }}</h2>
                <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.copy" (click)="store.copy(r.ref)">{{ 'cart.copy_reference' | transloco }}</button>
              </div>
              <!-- read aloud at a counter: grouped, and left to right in Arabic too -->
              <bdi class="digits" dir="ltr">{{ groupReference(r.ref) }}</bdi>
              <div class="tear" aria-hidden="true"></div>
              @if (c) {
                <p class="row"><span>{{ 'cart.amount' | transloco }}</span><span class="amount">{{ money(c.amount_total) }} {{ c.currency.symbol }}</span></p>
              }
              @if (r.expiry !== null) {
                <div class="row expiry">
                  <span>{{ 'cart.expires_at' | transloco }}</span>
                  <span class="when">
                    <span class="date">{{ userDate(r.expiry / 1000, i18n.lang(), false) }}</span>
                    @if (tone() === 'expired') {
                      <span class="chip expired">{{ 'cart.refcode_expired' | transloco }}</span>
                    } @else {
                      <span class="chip" [class.soon]="tone() === 'soon'">{{ 'cart.refcode_expires_in' | transloco: { $a: remaining() } }}</span>
                    }
                  </span>
                </div>
              }
            </section>
            <section class="card">
              <h2 class="eyebrow">{{ 'cart.refcode_steps_title' | transloco }}</h2>
              <ol class="steps" role="list">
                <li><span class="num" aria-hidden="true">1</span>{{ 'cart.refcode_step_outlet' | transloco }}</li>
                <li><span class="num" aria-hidden="true">2</span>{{ 'cart.refcode_step_give' | transloco }}</li>
                <li><span class="num" aria-hidden="true">3</span>{{ 'cart.refcode_step_auto' | transloco }}</li>
              </ol>
            </section>
            <p class="info"><tui-icon icon="@tui.info" aria-hidden="true" />{{ 'cart.refcode_close_safe' | transloco }}</p>
            <!-- done (:289-291): the cart stays pending, the cart page offers Continue checkout -->
            <a tuiButton appearance="accent" routerLink="/courses">{{ 'cart.done' | transloco }}</a>
            <button tuiButton type="button" appearance="flat" [loading]="store.busy()" (click)="startOver(true)">{{ 'cart.start_over_payment' | transloco }}</button>
          } @else {
            <!-- a failed init left the cart locked: the error line above; Try again is the resume -->
            <button tuiButton type="button" appearance="accent" [disabled]="store.busy()" (click)="start()">{{ 'account.try_again' | transloco }}</button>
            <button tuiButton type="button" appearance="flat" [loading]="store.busy() && leaving() === 'start'" [disabled]="store.busy() && leaving() !== 'start'" (click)="startOver(true)">
              {{ 'cart.start_over_payment' | transloco }}
            </button>
            <button tuiButton type="button" appearance="outline" [loading]="store.busy() && leaving() === 'cancel'" [disabled]="store.busy() && leaving() !== 'cancel'" (click)="cancel()">
              {{ 'cart.cancel_payment' | transloco }}
            </button>
          }
        }
      }
    }
  `,
  styles: [
    PAY_STYLES,
    `
      h2 { margin: 0; font: inherit; }
      h2:focus { outline: none; }
      .card { display: grid; gap: .5rem; padding: 1rem; border: 1px solid var(--tui-border-normal); border-radius: var(--tui-radius-m); }
      .head { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
      /* APP .cart-eyebrow */
      .eyebrow { text-transform: uppercase; letter-spacing: .04em; font-size: .75rem; font-weight: 600; color: var(--tui-text-secondary); }
      /* APP pay-refcode.scss .refcode-digits: monospaced, so no digit is ambiguous */
      .digits { display: block; font: 700 1.9rem/1.15 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; letter-spacing: 1px; word-spacing: .25em; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
      .tear { margin-block: .625rem; border-block-start: 1px dashed var(--tui-border-normal); }
      .row { display: flex; justify-content: space-between; align-items: baseline; gap: .75rem; color: var(--tui-text-secondary); }
      .row .amount { color: var(--tui-text-primary); font-size: 1.5rem; }
      .expiry { align-items: flex-start; }
      .when { display: grid; justify-items: end; gap: .25rem; text-align: end; }
      .date { color: var(--tui-text-primary); }
      /* APP .cart-chip; the warning and negative tones as the result page's medallions */
      .chip { padding: .1875rem .5625rem; border-radius: 1.25rem; font-size: .75rem; font-weight: 600; background: color-mix(in srgb, var(--exam-red) 9%, transparent); color: var(--tui-text-action); }
      .chip.soon { background: var(--tui-status-warning-pale); color: var(--tui-text-primary); }
      .chip.expired { background: var(--tui-status-negative-pale); color: var(--tui-text-negative); }
      .steps { display: grid; margin: 0; padding: 0; list-style: none; }
      .steps li { display: flex; align-items: center; gap: .75rem; padding-block: .4375rem; font-size: .875rem; }
      .num { flex-shrink: 0; display: grid; place-items: center; inline-size: 1.625rem; block-size: 1.625rem; border-radius: 50%; background: color-mix(in srgb, var(--exam-red) 9%, transparent); color: var(--tui-text-action); font-size: .8125rem; font-weight: 700; font-variant-numeric: tabular-nums; }
      .info { display: flex; gap: .625rem; align-items: flex-start; padding: .75rem 1rem; border-radius: var(--tui-radius-m); background: var(--tui-background-neutral-1); font-size: .875rem; }
      .info tui-icon { flex-shrink: 0; font-size: 1.25rem; }
    `,
  ],
})
export class PayRefcodePage extends PayPage {
  protected readonly rail = 'refcode';
  protected readonly failed = 'cart.refcode_failed';
  protected override readonly unexpected = 'cart.refcode_unexpected_response';

  /** Fawry's reference and its expiry (epoch ms, the BFF's expiry_ms) */
  protected readonly voucher = signal<{ ref: string; expiry: number | null } | null>(null);
  private readonly voucherHead = viewChild<ElementRef<HTMLElement>>('voucherHead');
  /** the clock of the chip, set every minute while the reference is valid (pay-refcode.ts :223-232) */
  protected readonly now = signal(Date.now());
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly left = computed(() => {
    const e = this.voucher()?.expiry;
    return e == null ? null : Math.floor((e - this.now()) / 1000);
  });
  protected readonly tone = computed(() => {
    const s = this.left();
    return s === null ? null : expiryTone(s);
  });
  /** whole minutes, never under one: learn.ts formatTime has no seconds unit (subscription-card.ts :76-79) */
  protected readonly remaining = computed(() => formatTime(Math.max(60, this.left() ?? 0), (k) => this.i18n.t(k)));
  protected readonly status = computed(() => {
    if (this.inDoubt()) return 'cart.pending_message';
    if (this.store.busy()) return 'account.loading';
    const v = this.view();
    if (v === 'open') return 'cart.requesting_reference';
    // said once: the region speaks when its words change
    return v === 'wait' && this.voucher() && this.tone() === 'expired' ? 'cart.refcode_expired' : '';
  });
  protected readonly groupReference = groupReference;
  protected readonly userDate = userDate;

  constructor() {
    super();
    this.ref.onDestroy(() => clearInterval(this.timer));
  }

  /**
   * The app inits on open, every time (pay-refcode.ts ngOnInit :90-110); after a failed init the cart decides, with no
   * poll. A re-read drops the voucher: the reference it showed may have been cancelled or replaced.
   */
  protected override enter(v: 'ready' | 'wait', first: boolean): void | Promise<void> {
    this.voucher.set(null);
    return first ? this.start() : v === 'wait' ? this.wait(false) : this.view.set('ready');
  }

  /** APP pay-refcode.ts startPayment (:137-160); a redirect answer is the BFF's 502 refcode_redirect */
  protected answer(r: PayStart): void {
    if (r.status !== 'awaiting_offline_payment') return void this.fail(this.unexpected);
    clearInterval(this.timer);
    this.now.set(Date.now());
    const expiry = r.expiry_ms;
    if (expiry !== null && expiry > Date.now()) {
      // minutes are enough for a reference that lives about 48 hours (:229-231); it stops once expired (:240-246)
      this.timer = setInterval(() => {
        this.now.set(Date.now());
        if (Date.now() >= expiry) clearInterval(this.timer);
      }, 60_000);
    }
    this.voucher.set({ ref: r.reference_number, expiry });
    this.wait(false); // the &cart= pin, no poll
    // the reference is the result: focus goes to its heading, after the h1 focus that start() queued
    afterNextRender(() => this.voucherHead()?.nativeElement.focus(), { injector: this.injector });
  }

  /**
   * A returning tab (departure 20): a GET only, no Fawry query and no write. A cart cancelled or reset elsewhere leaves
   * the voucher (load() routes it: the pin opens a settled cart's result page, a draft shows Try again); a failed read
   * keeps it.
   */
  protected override back(): void {
    this.now.set(Date.now()); // a returning tab shows the right time at once
    if (this.view() !== 'wait' || !this.voucher() || this.done) return;
    void this.store.cartById(this.cartId).then((c) => {
      if (c && c.state !== 'payment_pending' && !this.done) {
        this.refocus(); // the voucher, and the heading that held focus, leave on every branch of load()
        void this.load(false);
      }
    }, () => undefined);
  }
}
