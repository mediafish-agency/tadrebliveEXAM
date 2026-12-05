import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import type { PayStart } from './cart';
import { PAY_STYLES, PayPage, PayState } from './pay.page';

/**
 * The app's myFawry page (APP cart/pages/pay-myfawry, route `cart/pay/myfawry?methodId=`): it inits on open (on a
 * pending cart that is the resume, the same link and QR), then shows an Open myFawry app link and the QR, and polls.
 * The app opens the link by itself after the init (pay-myfawry.ts :161-162, :170-175); a browser launches an app only
 * from a tap, so here the link waits for one (departure 1).
 */
@Component({
  selector: 'exam-pay-myfawry-page',
  imports: [PayState, RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiLoader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let c = store.cart();
    @let v = view();
    <a class="back" routerLink="/cart/checkout">
      <tui-icon [icon]="i18n.isRtl() ? '@tui.arrow-right' : '@tui.arrow-left'" aria-hidden="true" />{{ 'common.back' | transloco }}
    </a>
    <h1 tabindex="-1">{{ 'cart.pay_myfawry_title' | transloco }}</h1>
    <p class="status" role="status">@if (status(); as s) { {{ s | transloco }} }</p>
    @if (error(); as k) {
      <p class="exam-error" role="alert">{{ k | transloco: params() }}</p>
    }

    @if (shared(v)) {
      <exam-pay-state [view]="v" [readKey]="readKey()" (retry)="reload()" />
    } @else {
      @switch (v) {
        @case ('open') {
          <div class="state"><tui-loader size="l" /></div>
        }
        @case ('ready') {
          <!-- the init failed and the cart is unlocked: the error line above -->
          <button tuiButton type="button" appearance="accent" (click)="start()">{{ 'account.try_again' | transloco }}</button>
        }
        @default {
          <!-- wait and late (pay-myfawry.html :25-79) -->
          @if (c) {
            <p class="total"><span>{{ 'cart.total' | transloco }}</span><span class="amount">{{ money(c.amount_total) }} {{ c.currency.symbol }}</span></p>
          }
          @if (link()) {
            <!-- same tab, no target: the app it opens leaves this page as it is (p4-research-web §4.7) -->
            <div class="phone app-link" [class.has-qr]="!!qr()">
              <tui-icon icon="@tui.smartphone" aria-hidden="true" />
              <a tuiButton appearance="accent" [href]="link()">{{ 'cart.myfawry_open_app' | transloco }}</a>
            </div>
          }
          @if (qr()) {
            <div class="qr">
              <p>{{ 'cart.myfawry_qr_hint' | transloco }}</p>
              <!-- alt="": the hint above names the QR -->
              <img [src]="qr()" alt="" />
            </div>
          }
          @if (!link() && !qr()) {
            <!-- a failed init left the cart locked: the error line above; Try again is the resume -->
            <button tuiButton type="button" appearance="accent" [disabled]="store.busy()" (click)="start()">{{ 'account.try_again' | transloco }}</button>
          }
          @if (v === 'late') {
            <button tuiButton type="button" appearance="secondary" [disabled]="store.busy()" (click)="refresh()">{{ 'common.refresh' | transloco }}</button>
          }
          <button tuiButton type="button" appearance="flat" [loading]="store.busy() && leaving() === 'start'" [disabled]="store.busy() && leaving() !== 'start'" (click)="startOver()">
            {{ 'cart.start_over_payment' | transloco }}
          </button>
          <button tuiButton type="button" appearance="outline" [loading]="store.busy() && leaving() === 'cancel'" [disabled]="store.busy() && leaving() !== 'cancel'" (click)="cancel()">
            {{ 'cart.cancel_payment' | transloco }}
          </button>
        }
      }
    }
  `,
  styles: [
    PAY_STYLES,
    `
      .app-link { display: grid; justify-items: center; gap: 1rem; }
      .app-link a { justify-self: stretch; }
      /* R7 (b), departure 22: a desktop pointer cannot open the app; the QR is the way on, as Odoo's own wait page
         (ACC mf_payment_fawry views/fawry_templates.xml :128-150). Without a QR the link stays */
      @media (hover: hover) and (pointer: fine) { .app-link.has-qr { display: none; } }
    `,
  ],
})
export class PayMyfawryPage extends PayPage {
  protected readonly rail = 'fawry_myfawry';
  protected readonly failed = 'cart.myfawry_failed';
  protected override readonly unexpected = 'cart.myfawry_failed';

  /** the BFF passes only a myfawry: link or an https one on a payment host (R2); '' when it dropped it */
  protected readonly link = signal('');
  /** a PNG data URI (R6); '' when the BFF dropped it */
  protected readonly qr = signal('');
  protected readonly status = computed(() => {
    if (this.inDoubt()) return 'cart.pending_message';
    const v = this.view();
    // the app's loading modal during the init (pay-myfawry.ts :126): nothing opens by itself (departure 1)
    if (this.store.busy() || v === 'open') return 'account.loading';
    if (v === 'late') return 'cart.myfawry_poll_timeout';
    return v === 'wait' && (this.link() || this.qr()) ? 'cart.myfawry_waiting' : '';
  });

  /**
   * The app inits on open (pay-myfawry.ts :100-103); after a failed init the cart decides. A re-read drops the link
   * and QR: the order they belonged to may be gone.
   */
  protected override enter(v: 'ready' | 'wait', first: boolean): void | Promise<void> {
    this.link.set('');
    this.qr.set('');
    return first ? this.start() : v === 'wait' ? this.wait() : this.view.set('ready');
  }

  /** handleInitResult (pay-myfawry.ts :150-167); a paid answer is G3 */
  protected answer(r: PayStart): void {
    if (r.status === 'paid') return void this.finish(r.cart);
    if (r.status !== 'awaiting_myfawry') return void this.fail(this.unexpected);
    this.link.set(r.deep_link);
    this.qr.set(r.qr);
    this.wait();
  }
}
