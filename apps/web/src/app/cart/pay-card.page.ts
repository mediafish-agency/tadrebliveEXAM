import { ChangeDetectionStrategy, Component, DestroyRef, type ElementRef, Injector, type OnInit, afterNextRender, computed, inject, input, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import type { ApiError } from '../core/api';
import { I18nService } from '../core/i18n';
import { money } from '../learn/learn';
import { type Cart, checkoutFailure, focusPageHeading, payErrorKey, payView, poller } from './cart';
import { CartStore } from './cart.store';

/**
 * The app's card pay page, hosted mode only (APP cart/pages/pay-card, route `cart/pay/card?methodId=`): the total, the
 * 3D Secure note and Pay now, which opens Fawry's page in a new tab in the click (G1), then the poll until the cart
 * settles. The card number never passes through the web (D6). Once a payment is under way the URL keeps the cart
 * (`&cart=`, p3-plan.md departure 14), so a reload after it settled opens its result page.
 */
@Component({
  selector: 'exam-pay-card-page',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiLoader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // the app polls when its browser stops loading or closes (pay-card.ts :579, :586); a page cannot see Fawry's tab, so a
  // return to this one polls at once (cart-badge.ts listens the same way)
  host: { role: 'main', '(window:focus)': 'poll.now()', '(document:visibilitychange)': 'visible()' },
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
      <p class="exam-error" role="alert">{{ k | transloco }}</p>
    }

    @switch (v) {
      @case ('load') {
        <div class="state" role="status"><tui-loader size="l" /><span class="exam-sr-only">{{ 'account.loading' | transloco }}</span></div>
      }
      @case ('retry') {
        <div class="state" role="alert">
          <p class="exam-error">{{ readKey() | transloco }}</p>
          <button tuiButton type="button" appearance="secondary" size="s" (click)="reload()">{{ 'account.try_again' | transloco }}</button>
        </div>
      }
      @case ('none') {
        <div class="state">
          <p>{{ 'cart.no_active_cart' | transloco }}</p>
          <a tuiButton appearance="outline" routerLink="/categories">{{ 'cart.continue_shopping' | transloco }}</a>
        </div>
      }
      @case ('other') {
        <!-- the cart page's banner (cart-panel.ts): another payment is under way, and it stays the app's (gate d) -->
        @if (c?.state === 'ready_for_payment') {
          <p class="banner">{{ 'cart.locked_ready_message' | transloco }}</p>
        } @else {
          <p class="banner">{{ 'cart.locked_pending_message' | transloco }}</p>
        }
        @if (c && !c.web_resumable) {
          <p class="banner">{{ 'cart.unsupported_method_device' | transloco }}</p>
        }
        <a tuiButton appearance="outline" routerLink="/cart">{{ 'cart.view_full_cart' | transloco }}</a>
      }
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
  `,
  styles: `
    :host { display: grid; gap: 1rem; align-content: start; inline-size: min(100%, 48rem); margin-inline: auto; padding: 4rem 1rem 2rem; }
    .back { display: inline-flex; gap: .25rem; align-items: center; justify-self: start; color: var(--tui-text-secondary); text-decoration: none; font-size: .875rem; }
    h1 { margin: 0; font: 600 1.5rem/1.35 var(--tui-typography-family-display); }
    h1:focus { outline: none; }
    p { margin: 0; }
    .status { text-align: center; color: var(--tui-text-secondary); }
    .waiting { display: grid; justify-items: center; gap: .75rem; padding: 1.625rem 1rem 1.125rem; border: 1px solid var(--tui-border-normal); border-radius: var(--tui-radius-m); }
    .pulse { position: relative; display: inline-flex; align-items: center; justify-content: center; inline-size: 4rem; block-size: 4rem; border-radius: 50%; color: var(--exam-red); background: color-mix(in srgb, var(--exam-red) 10%, transparent); }
    .pulse tui-icon { font-size: 1.6875rem; }
    .pulse::before { content: ''; position: absolute; inset: 0; border-radius: 50%; border: 2px solid color-mix(in srgb, var(--exam-red) 35%, transparent); animation: pulse 1.8s ease-out infinite; }
    @keyframes pulse { 0% { transform: scale(1); opacity: .7; } 70% { opacity: 0; } 100% { transform: scale(1.6); opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { .pulse::before { animation: none; } }
    .state { display: grid; gap: .75rem; justify-items: center; padding-block: 2rem; text-align: center; }
    .banner { padding: .75rem 1rem; border-radius: var(--tui-radius-m); background: var(--tui-status-warning-pale); font-size: .875rem; }
    /* APP .cart-amount-row */
    .total { display: flex; justify-content: space-between; gap: 1rem; padding: 1rem; border: 1px solid var(--tui-border-normal); border-radius: var(--tui-radius-m); font-weight: 600; }
    .amount { font-weight: 800; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .secure { display: flex; gap: .5rem; align-items: center; color: var(--tui-text-secondary); font-size: .8125rem; }
  `,
})
export class PayCardPage implements OnInit {
  protected readonly store = inject(CartStore);
  protected readonly i18n = inject(I18nService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly ref = inject(DestroyRef);

  /** ?methodId=, the pick (p2-plan.md, P3 item 3) */
  readonly methodId = input<string>();
  /** &cart=, the cart of a payment under way (departure 14) */
  readonly cart = input<string>();

  protected readonly view = signal<'load' | 'retry' | 'none' | 'other' | 'ready' | 'open' | 'wait' | 'late'>('load');
  /** a translation key */
  protected readonly error = signal<string | null>(null);
  /** the errors.* key of a failed read (view retry) */
  protected readonly readKey = signal('');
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
  protected readonly poll = poller(() => this.tick(), () => this.view.set('late'));
  protected readonly money = money;
  /** the tab this page instance opened: null after a reload or a Continue checkout (p3-plan.md §6) */
  private win: Window | null = null;
  private cartId = 0;
  /** an outcome, a cancel or the page's end: nothing polls, toasts or navigates after it */
  private done = false;

  constructor() {
    // where a new page starts (cart.ts)
    afterNextRender(focusPageHeading);
    // the tab stays open: the student may still be paying in it, and the next visit resumes by polling (G2a)
    this.ref.onDestroy(() => {
      this.done = true;
      this.poll.stop();
    });
  }

  // the router binds ?methodId and &cart after it creates the page
  ngOnInit(): void {
    void this.load();
  }

  /** APP pay-card.ts ngOnInit (:125-152): the cart, then the branch (payView); the app starts the hosted page at once (G1) */
  private async load(): Promise<void> {
    let c: Cart | null = null;
    try {
      await this.store.load();
      c = this.store.cart();
    } catch (e) {
      const f = checkoutFailure(e as ApiError);
      if (f === 'login') return; // err() already went to /login
      if (f === 'retry') {
        // departure 11: never "No active cart." for a read that may pass
        this.readKey.set((e as ApiError).key);
        return this.view.set('retry');
      }
      // 'empty' and 'gone': no cart
    }
    // departure 14: the summary drops a settled cart; the pinned one opens its result page
    const pin = Number(this.cart() ?? 0);
    if (pin > 0 && c?.id !== pin) {
      const p = await this.store.cartById(pin).catch(() => null); // err() already sent a lost session to /login
      if (p && !this.done && (p.state === 'paid' || p.state === 'failed' || p.state === 'cancelled')) {
        return void this.router.navigate(['/cart/result', pin], { replaceUrl: true }); // Back does not bounce through this page
      }
    }
    this.cartId = c?.id ?? 0;
    const v = payView(c, this.methodId());
    if (v === 'wait') return this.wait(); // G2a: no init, Odoo would refuse it (cannot_resume)
    this.view.set(v);
  }

  /** the waiting view; the URL keeps the cart (departure 14), because the summary drops it once it settles */
  private wait(): void {
    if (this.done) return; // the page has gone: no URL change on another page
    this.view.set('wait');
    void this.router.navigate([], { queryParams: { cart: this.cartId }, queryParamsHandling: 'merge', replaceUrl: true });
    this.poll.start();
  }

  /** Try again after a failed read: the focused button leaves with the alert, so the h1 keeps focus (checkout.page.ts retry) */
  protected reload(): void {
    this.view.set('load');
    focusPageHeading();
    void this.load();
  }

  /** APP pay-card.ts startHostedPayment (:515-550), from a click (G1): the tab opens before any await */
  protected async pay(): Promise<void> {
    if (this.view() !== 'ready') return; // a second click finds 'open': one init per tab
    // no 'noopener': it would return null, and the tab must close on the outcome (G5a)
    const w = window.open('', '_blank');
    this.view.set('open');
    this.error.set(null);
    if (w) this.placeholder(w);
    this.win = w;
    afterNextRender(focusPageHeading, { injector: this.injector }); // the Pay now button is gone
    try {
      // the BFF passes only status 'redirect' with a checked URL: any other answer is a 502 and lands in catch, which
      // gives the app's unknown-status words (pay-card.ts :543-546)
      const r = await this.store.pay(this.cartId, Number(this.methodId()));
      if (!r) return void w?.close(); // logged out meanwhile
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
      if (err.code === 'login_required') return void w?.close();
      return this.fail(w, payErrorKey(err));
    }
  }

  /** a failed Fawry /init can leave the cart payment_pending (rail :316-338): the cart is read again and decides the view */
  private async fail(w: Window | null, key: string | null): Promise<void> {
    w?.close();
    this.error.set(key);
    await this.load();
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

  /** APP pay-card.ts pollOnce (:625-651): any other state, or an error, is pending, silently */
  private async tick(): Promise<boolean> {
    const c = await this.store.poll(this.cartId);
    if (c && (c.state === 'paid' || c.state === 'failed' || c.state === 'cancelled')) {
      void this.finish(c);
      return true;
    }
    return false;
  }

  /** APP pay-card.ts finish (:686-702) */
  private async finish(c: Cart): Promise<void> {
    if (this.done) return; // also after destroy: a poll in flight then neither toasts nor navigates
    this.done = true;
    this.poll.stop();
    try {
      this.win?.close();
    } catch {
      // COOP may have cut the handle
    }
    // replaceUrl on every outcome: Back would reopen this pay URL, which bounces to the result page (load() :180)
    if (c.state === 'paid') {
      await this.router.navigateByUrl('/courses', { replaceUrl: true }); // G3: the app's dashboard (payment-source.ts successRouteFor :554-556)
      focusPageHeading();
      // after the focus move, so reading the h1 does not cut the words off; app.ts's live region speaks them
      this.store.toast('cart.paid_title');
    } else {
      await this.router.navigate(['/cart/result', c.id], { replaceUrl: true });
    }
  }

  /** APP pay-card.ts cancel (:717-761) */
  protected async cancel(): Promise<void> {
    // done before the confirm too: a second press during the cancel opens no second confirm
    if (this.done || !(await this.store.confirm('cart.discard_in_progress_message', 'cart.discard_in_progress_title')) || this.done) return;
    this.done = true;
    this.poll.stop();
    try {
      this.win?.close();
    } catch {
      // as in finish()
    }
    const out = await this.store.cancel(this.cartId); // the button shows its loader meanwhile (store.busy)
    if (out === null || this.ref.destroyed) return; // the student left: the cancel ran, but no toast and no navigation
    if (out === 'paid') {
      await this.router.navigateByUrl('/courses', { replaceUrl: true }); // as in finish()
      focusPageHeading();
      return this.store.toast('cart.paid_title');
    }
    await this.router.navigate(['/cart/result', this.cartId], { replaceUrl: true }); // a failed cancel too: the result page reads the cart
  }

  /** G6b: the focused Refresh leaves the DOM, so the h1 first; a poll at once, then a new 30 minutes */
  protected refresh(): void {
    focusPageHeading();
    this.view.set('wait');
    this.poll.start();
    this.poll.now();
  }

  protected visible(): void {
    if (document.visibilityState === 'visible') this.poll.now();
  }
}
