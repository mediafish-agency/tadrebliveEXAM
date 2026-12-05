import { ChangeDetectionStrategy, Component, type ElementRef, afterNextRender, computed, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { type ApiError, errorParams } from '../core/api';
import { focusPageHeading, payErrorKey } from './cart';
import { PAY_STYLES, PayPage, PayState } from './pay.page';

/**
 * The app's card pay page, hosted mode only (APP cart/pages/pay-card, route `cart/pay/card?methodId=`): the total, the
 * 3D Secure note and Pay now, which opens Fawry's page in a new tab in the click (G1), then the poll until the cart
 * settles. The card number never passes through the web (D6). Once a payment is under way the URL keeps the cart
 * (`&cart=`, p3-plan.md departure 14), so a reload after it settled opens its result page.
 */
@Component({
  selector: 'exam-pay-card-page',
  imports: [PayState, RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiLoader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let c = store.cart();
    @let v = view();
    <a class="back" routerLink="/cart/checkout">
      <tui-icon [icon]="i18n.isRtl() ? '@tui.arrow-right' : '@tui.arrow-left'" aria-hidden="true" />{{ 'common.back' | transloco }}
    </a>
    <h1 tabindex="-1">{{ 'cart.pay_card_title' | transloco }}</h1>
    <!-- the one status region: there before its words, which change with the state, never with a poll -->
    @let polling = status() === 'cart.pay_card_3ds_wait';
    <!-- while polling it is the app's waiting card (pay-card.html :26-34, pay-card.scss .mf-pay-pulse) -->
    <p class="status" role="status" [class.waiting]="polling">
      @if (polling) { <span class="pulse" aria-hidden="true"><tui-icon icon="@tui.shield-half" /></span> }
      @if (status(); as s) { {{ s | transloco }} }
    </p>
    @if (error(); as k) {
      <p class="exam-error" role="alert">{{ k | transloco: params() }}</p>
    }

    @if (shared(v)) {
      <exam-pay-state [view]="v" [readKey]="readKey()" (retry)="reload()" />
    } @else {
      @switch (v) {
        @case ('ready') {
          <!-- the app's native-card pay section without the card form (pay-card.html :38-49, :230-233, :242-247) -->
          @if (c) {
            <p class="total"><span>{{ 'cart.total' | transloco }}</span><span class="amount">{{ money(c.amount_total) }} {{ c.currency.symbol }}</span></p>
            <p class="secure"><tui-icon icon="@tui.lock" aria-hidden="true" />{{ 'cart.pay_card_3ds_hint' | transloco }}</p>
            <button tuiButton type="button" appearance="accent" iconStart="@tui.lock" (click)="pay()">
              {{ 'cart.pay_now' | transloco }} · {{ money(c.amount_total) }} {{ c.currency.symbol }}
            </button>
          }
        }
        @case ('open') {
          <!-- the status region speaks -->
          <div class="state"><tui-loader size="l" /></div>
        }
        @default {
          <!-- wait and late (pay-card.html :259-269) -->
          @if (link() && !store.busy()) {
            <a #payLink tuiButton appearance="accent" [href]="link()" target="_blank" (click)="openLink($event)">{{ 'cart.pay_now' | transloco }}</a>
          }
          @if (v === 'late') {
            <button tuiButton type="button" appearance="secondary" [disabled]="store.busy()" (click)="refresh()">{{ 'common.refresh' | transloco }}</button>
          }
          <button tuiButton type="button" appearance="outline" [loading]="store.busy()" (click)="cancel()">{{ 'cart.cancel_payment' | transloco }}</button>
        }
      }
    }
  `,
  styles: [
    PAY_STYLES,
    `
      .waiting { display: grid; justify-items: center; gap: .75rem; padding: 1.625rem 1rem 1.125rem; border: 1px solid var(--tui-border-normal); border-radius: var(--tui-radius-m); }
      .pulse { position: relative; display: inline-flex; align-items: center; justify-content: center; inline-size: 4rem; block-size: 4rem; border-radius: 50%; color: var(--exam-red); background: color-mix(in srgb, var(--exam-red) 10%, transparent); }
      .pulse tui-icon { font-size: 1.6875rem; }
      .pulse::before { content: ''; position: absolute; inset: 0; border-radius: 50%; border: 2px solid color-mix(in srgb, var(--exam-red) 35%, transparent); animation: pulse 1.8s ease-out infinite; }
      @keyframes pulse { 0% { transform: scale(1); opacity: .7; } 70% { opacity: 0; } 100% { transform: scale(1.6); opacity: 0; } }
      @media (prefers-reduced-motion: reduce) { .pulse::before { animation: none; } }
      .secure { display: flex; gap: .5rem; align-items: center; color: var(--tui-text-secondary); font-size: .8125rem; }
    `,
  ],
})
export class PayCardPage extends PayPage {
  protected readonly rail = 'creditcard';
  protected readonly failed = 'cart.pay_card_failed';

  /** Fawry's URL when the tab was blocked */
  protected readonly link = signal<string | null>(null);
  private readonly payLink = viewChild<ElementRef<HTMLElement>>('payLink');
  /** only the cancel sets busy on this page: the app shows a loading modal there (pay-card.ts cancel :739-745) */
  protected readonly status = computed(() => {
    if (this.store.busy()) return 'account.loading';
    const v = this.view();
    if (v === 'open') return 'cart.opening_provider';
    // with an error or the blocked link no payment page is open yet: the link is the only way on
    if (v === 'wait') return this.error() || this.link() ? '' : 'cart.pay_card_3ds_wait';
    return v === 'late' ? 'cart.pay_card_poll_timeout' : '';
  });
  /** the tab this page instance opened: null after a reload or a Continue checkout (p3-plan.md §6) */
  private win: Window | null = null;

  /** unused: the card opens its tab in the click, before any await, so it reads its answer in pay() */
  protected answer(): void {
    // nothing
  }

  /** APP pay-card.ts startHostedPayment (:515-550), from a click (G1): the tab opens before any await */
  protected async pay(): Promise<void> {
    if (this.view() !== 'ready') return; // a second click finds 'open': one init per tab
    // no 'noopener': it would return null, and the tab must close on the outcome (G5a)
    const w = window.open('', '_blank');
    this.view.set('open');
    this.error.set(null);
    this.link.set(null); // an earlier init's link (before the app's Start over) is for a cancelled charge
    if (w) this.placeholder(w);
    this.win = w;
    afterNextRender(focusPageHeading, { injector: this.injector }); // the Pay now button is gone
    try {
      // the BFF passes only status 'redirect' with a checked URL: any other answer is a 502 and lands in catch, which
      // gives the app's unknown-status words (pay-card.ts :543-546)
      const r = await this.store.pay(this.cartId, Number(this.methodId()), this.rail);
      if (!r || r.status !== 'redirect') return void w?.close(); // logged out meanwhile (the BFF sends a card only `redirect`)
      // still set after the page has gone: the student may be paying in that tab
      if (w && !w.closed) w.location.href = r.redirect_url; // a cross-origin location can be set, not read
      else if (!this.done) {
        // blocked (or an in-app WebView): a link, never this tab (Fawry returns to Odoo's page, with no way back)
        this.link.set(r.redirect_url);
        // no payment page is open yet: focus goes to the only way on
        afterNextRender(() => this.payLink()?.nativeElement.focus(), { injector: this.injector });
      }
      this.wait(); // after destroy: wait() returns, and the final stop() keeps the poller off
    } catch (e) {
      const err = e as ApiError; // thrown through err(), which sent a lost session to /login
      w?.close();
      if (err.code === 'login_required') return;
      // a failed Fawry /init can leave the cart payment_pending (rail :316-338): fail() reads the cart again
      return this.fail(payErrorKey(err), errorParams(err));
    }
  }

  /**
   * The blocked path: a fresh click may open the tab with a handle, which then closes on the outcome and on Cancel
   * payment (G5a); when even that is refused (an in-app WebView), the anchor's own target="_blank" opens the page with
   * no handle. Either way the link goes: one open per init, as the app (reusing Fawry's URL is unverified, G2).
   */
  protected openLink(e: Event): void {
    const w = window.open(this.link()!, '_blank'); // no 'noopener': it would return null
    if (w) {
      e.preventDefault();
      this.win = w;
    }
    this.link.set(null);
    afterNextRender(focusPageHeading, { injector: this.injector }); // the focused link is gone
  }

  /** what the blank tab says until Fawry's page loads (up to ~20 s, Fawry tx :561); it is our origin, so our CSP applies */
  private placeholder(w: Window): void {
    const t = this.i18n.t('cart.opening_provider');
    w.document.title = t;
    w.document.documentElement.lang = this.i18n.lang();
    w.document.documentElement.dir = this.i18n.dir();
    w.document.body.textContent = t;
  }

  protected override closeTab(): void {
    try {
      this.win?.close();
    } catch {
      // COOP may have cut the handle
    }
  }
}
