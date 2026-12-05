import { ChangeDetectionStrategy, Component, DestroyRef, Directive, ElementRef, Injector, type OnInit, afterNextRender, inject, input, output, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiLoader } from '@taiga-ui/core';
import { type ApiError, errorParams } from '../core/api';
import { I18nService } from '../core/i18n';
import { money } from '../learn/learn';
import { type Cart, type PayExtra, type PayStart, active, checkoutFailure, focusPageHeading, payErrorKey, payView, poller, settled } from './cart';
import { CartStore } from './cart.store';

/** the five pay pages' styles (card, refcode, mwallet, myFawry, wallet); each page adds its own after them */
export const PAY_STYLES = `
  :host { display: grid; gap: 1rem; align-content: start; inline-size: min(100%, 48rem); margin-inline: auto; padding: 4rem 1rem 2rem; }
  .back { display: inline-flex; gap: .25rem; align-items: center; justify-self: start; color: var(--tui-text-secondary); text-decoration: none; font-size: .875rem; }
  h1 { margin: 0; font: 600 1.5rem/1.35 var(--tui-typography-family-display); }
  h1:focus { outline: none; }
  p { margin: 0; }
  .status { text-align: center; color: var(--tui-text-secondary); }
  .state { display: grid; gap: .75rem; justify-items: center; padding-block: 2rem; text-align: center; }
  .banner { padding: .75rem 1rem; border-radius: var(--tui-radius-m); background: var(--tui-status-warning-pale); font-size: .875rem; }
  /* APP .cart-amount-row */
  .total { display: flex; justify-content: space-between; gap: 1rem; padding: 1rem; border: 1px solid var(--tui-border-normal); border-radius: var(--tui-radius-m); font-weight: 600; }
  .amount { font-weight: 800; white-space: nowrap; font-variant-numeric: tabular-nums; }
  /* Taiga buttons never wrap (button.mjs :19: nowrap, overflow hidden); the app's start_over_payment is about 286 px in
     Rubik 700 at 16 px, and 320 px leaves 248 px for text */
  [tuiButton] { white-space: normal; block-size: auto; min-block-size: var(--t-size); text-align: center; }
  /* the Fawry pages' cards (APP pay-mwallet.scss :12-31, pay-myfawry.scss :4-27); the QR's #fff in both themes on
     purpose: a QR needs a light quiet zone */
  .qr, .phone { border: 1px solid var(--tui-border-normal); border-radius: var(--tui-radius-m); text-align: center; }
  .qr { padding: 1rem; }
  .qr img { display: block; inline-size: 240px; max-inline-size: 80%; block-size: auto; margin: .5rem auto 0; padding: .5rem; background: #fff; border-radius: .75rem; border: 1px solid var(--tui-border-normal); }
  .phone { padding: 1.375rem 1rem 1rem; }
  .phone tui-icon { font-size: 3.5rem; color: var(--exam-red); }
`;

/** the views every pay page draws the same way, before its own: exam-pay-state draws them */
export const shared = (v: string): boolean => ['load', 'retry', 'none', 'other'].includes(v);

/** The pay pages' load, retry, none and other views (P3's card page :44-70). */
@Component({
  selector: 'exam-pay-state',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiLoader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (view()) {
      @case ('load') {
        <div class="state" role="status"><tui-loader size="l" /><span class="exam-sr-only">{{ 'account.loading' | transloco }}</span></div>
      }
      @case ('retry') {
        <div class="state" role="alert">
          <p class="exam-error">{{ readKey() | transloco }}</p>
          <button tuiButton type="button" appearance="secondary" size="s" (click)="retry.emit()">{{ 'account.try_again' | transloco }}</button>
        </div>
      }
      @case ('none') {
        <div class="state">
          <p>{{ 'cart.no_active_cart' | transloco }}</p>
          <a tuiButton appearance="outline" routerLink="/categories">{{ 'cart.continue_shopping' | transloco }}</a>
        </div>
      }
      @case ('other') {
        @let c = store.cart();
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
    }
  `,
  // contents: its views sit in the page's grid, as they did inside the card page
  styles: [PAY_STYLES, ':host { display: contents; }'],
})
export class PayState {
  protected readonly store = inject(CartStore);
  readonly view = input.required<string>();
  /** the errors.* key of a failed read (view retry) */
  readonly readKey = input('');
  readonly retry = output();
}

/**
 * What the five pay pages share (APP cart/pages/pay-*), moved from P3's card page: the cart read with the &cart= pin
 * (p3-plan.md departure 14), the poll, the outcome, Cancel payment, and R1's Start over. A page sets its rail and its
 * failure words, and draws its own ready, open, wait and late views.
 */
@Directive({
  // the app polls when its browser stops loading or closes (pay-card.ts :579, :586); a page cannot see Fawry's tab or
  // the myFawry app, so a return to this one acts at once (cart-badge.ts listens the same way)
  host: { role: 'main', '(window:focus)': 'back()', '(document:visibilitychange)': 'visible()' },
})
export abstract class PayPage implements OnInit {
  protected readonly store = inject(CartStore);
  protected readonly i18n = inject(I18nService);
  protected readonly router = inject(Router);
  protected readonly injector = inject(Injector);
  protected readonly ref = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** ?methodId=, the pick (p2-plan.md, P3 item 3) */
  readonly methodId = input<string>();
  /** &cart=, the cart of a payment under way (departure 14) */
  readonly cart = input<string>();

  /** sent with every init: the BFF refuses a method of another type (p4-plan.md departure 18) */
  protected abstract readonly rail: string;
  /** the page's words for a refused init (APP messageFor's fallback) */
  protected abstract readonly failed: string;
  /** the page's words for an answer of the wrong shape (the app's unknown status); else `failed` */
  protected readonly unexpected?: string;

  protected readonly view = signal<'load' | 'retry' | 'none' | 'other' | 'ready' | 'open' | 'wait' | 'late'>('load');
  /** a translation key */
  protected readonly error = signal<string | null>(null);
  /** the error's Transloco params (R3's minutes) */
  protected readonly params = signal<Record<string, unknown>>({});
  /** an init in doubt is being settled (departure 19) */
  protected readonly inDoubt = signal(false);
  /** the errors.* key of a failed read (view retry) */
  protected readonly readKey = signal('');
  /** the button that is leaving the page: it shows the loader, the other is disabled */
  protected readonly leaving = signal<'cancel' | 'start' | null>(null);
  protected readonly poll = poller(() => this.tick(), () => this.view.set('late'));
  protected readonly money = money;
  protected readonly shared = shared;
  protected cartId = 0;
  /** an outcome, a cancel, a Start over or the page's end: nothing polls, toasts or navigates after it */
  protected done = false;

  constructor() {
    // where a new page starts (cart.ts)
    afterNextRender(focusPageHeading);
    // a payment page in another tab or app stays open: the next visit resumes (G2a)
    this.ref.onDestroy(() => {
      this.done = true;
      this.poll.stop();
    });
  }

  // the router binds ?methodId and &cart after it creates the page
  ngOnInit(): void {
    void this.load();
  }

  /**
   * APP pay-card.ts ngOnInit (:125-152): the cart, then the branch (payView), then the page's enter(). `first` is false
   * after a failed init: the page shows the cart, never inits again by itself (departure 6).
   */
  protected async load(first = true): Promise<void> {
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
    // departure 16: the summary drops a cart that left the active states; the pinned one opens its result page. After an
    // init the pin is also the cart it was for, so a payment that went through while its answer was lost is found
    const pin = Number(this.cart() ?? 0) || this.cartId;
    if (pin > 0 && c?.id !== pin) {
      const p = await this.store.cartById(pin).catch(() => null); // err() already sent a lost session to /login
      if (p && !this.done && !active(p.state)) {
        return void this.router.navigate(['/cart/result', pin], { replaceUrl: true }); // Back does not bounce through this page
      }
    }
    this.cartId = c?.id ?? 0;
    const v = payView(c, this.methodId());
    return v === 'ready' || v === 'wait' ? this.enter(v, first) : this.view.set(v);
  }

  /** a cart that can be paid on this page: P3's card waits on a pending cart (G2a: no init, Odoo would refuse it) */
  protected enter(v: 'ready' | 'wait', _first: boolean): void | Promise<void> {
    return v === 'wait' ? this.wait() : this.view.set('ready');
  }

  /** the waiting view; the URL keeps the cart (departure 14), because the summary drops it once it settles */
  protected wait(poll = true): void {
    if (this.done) return; // the page has gone: no URL change on another page
    this.view.set('wait');
    this.pin();
    if (poll) this.poll.start();
  }

  private pin(): void {
    void this.router.navigate([], { queryParams: { cart: this.cartId }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  /** Try again after a failed read: the focused button leaves with the alert, so the h1 keeps focus (checkout.page.ts retry) */
  protected reload(): void {
    this.view.set('load');
    focusPageHeading();
    void this.load();
  }

  /** APP cart.ts initPayment (:636-668), the Fawry rails' and the wallet's init; the card opens its tab in its own pay() */
  protected async start(extra?: PayExtra): Promise<void> {
    if (this.view() === 'open' || this.done) return; // one init per press, as the card's pay()
    this.view.set('open');
    this.error.set(null);
    // the pin before the answer (departure 16): a reload while Odoo may still run the init, or during its in-doubt wait
    // (19), finds the cart; a paid wallet cart has left the summary
    this.pin();
    afterNextRender(focusPageHeading, { injector: this.injector }); // the pressed button is gone
    try {
      const r = await this.store.pay(this.cartId, Number(this.methodId()), this.rail, extra);
      if (r && !this.done) this.answer(r);
    } catch (e) {
      const err = e as ApiError; // err() already sent a lost session to /login
      if (err.code === 'login_required') return;
      // a 45 s timeout or a dropped answer: Odoo may still be running the init (the wallet's debit and enrolment are one
      // savepoint, pay handler :826-860)
      if (err.code === 'upstream_in_doubt') {
        // a cart that left the active states opens its result page at once: no alert for a payment that went through
        const c = await this.settle();
        return this.fail(c && !active(c.state) ? null : 'errors.upstream_in_doubt');
      }
      await this.fail(payErrorKey(err, this.failed, this.unexpected), errorParams(err));
    }
  }

  /** the BFF's init answer for this page's rail (cart.ts PayStart) */
  protected abstract answer(r: PayStart): void;

  /**
   * An init in doubt (departure 19): re-read the cart (a GET, never the poll, which writes) every 5 s while it is a
   * draft, up to 120 s (Odoo's default limit_time_real; production's value is needs verification 15). The view stays
   * 'open': the loader, no button.
   */
  private async settle(): Promise<Cart | null> {
    this.inDoubt.set(true);
    let c: Cart | null = null;
    for (let i = 0; i < 24 && !this.done; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      if (this.done) break; // the page has gone meanwhile: fail()'s load() still updates the shared cart and badge
      c = await this.store.cartById(this.cartId).catch(() => null);
      if (c && c.state !== 'draft' && c.state !== 'ready_for_payment') break;
    }
    this.inDoubt.set(false);
    return c;
  }

  /** a refused init can leave the cart payment_pending (rail :316-338): the cart is read again and decides the view */
  protected async fail(key: string | null, params: Record<string, unknown> = {}): Promise<void> {
    this.error.set(key);
    this.params.set(params);
    await this.load(false);
  }

  /** APP pay-card.ts pollOnce (:625-651): any other state, or an error, is pending, silently */
  private async tick(): Promise<boolean> {
    const c = await this.store.poll(this.cartId);
    // after the await: a Start over holds the page; keep polling, its 'pending' outcome needs the poll (returning true
    // would turn the poller off, cart.ts poller)
    if (!c || this.done) return false;
    if (settled(c.state)) {
      void this.finish(c);
      return true;
    }
    // the app's Start over (reset_cart_payment, pay handler :627-636) put the cart back to draft with no method, or the
    // app pays it under another method: the cart decides again (departure 21). Never poll.stop(): it is final, and the
    // next wait() could not poll
    if (c.state === 'draft' || c.payment_method_id !== Number(this.methodId())) {
      // the card's tab pays a transaction that is no longer the cart's: the reset cancels it in Odoo (pay handler
      // :617-620) but not at Fawry (no fawry_ref_number for a card, Fawry tx :688-697), and the next Pay now replaces win
      this.closeTab();
      this.refocus(); // the waiting view leaves with its focused Start over, Cancel payment or Refresh
      void this.load(false);
      return true;
    }
    return false;
  }

  /** APP pay-card.ts finish (:686-702) */
  protected async finish(c: Cart): Promise<void> {
    if (this.done) return; // also after destroy: a poll in flight then neither toasts nor navigates
    this.done = true;
    this.poll.stop();
    this.closeTab();
    // replaceUrl on every outcome: Back would reopen this pay URL, which bounces to the result page (load())
    if (c.state === 'paid') return this.toCourses();
    await this.router.navigate(['/cart/result', c.id], { replaceUrl: true });
  }

  /** the card's Fawry tab, closed on an outcome and on Cancel payment (G5a); the other pages open none */
  protected closeTab(): void {
    // nothing to close
  }

  /** G3: the app's dashboard (payment-source.ts successRouteFor :554-556) */
  private async toCourses(): Promise<void> {
    await this.router.navigateByUrl('/courses', { replaceUrl: true });
    focusPageHeading();
    // after the focus move, so reading the h1 does not cut the words off; app.ts's live region speaks them
    this.store.toast('cart.paid_title');
  }

  /** APP pay-card.ts cancel (:717-761) */
  protected async cancel(): Promise<void> {
    // done before the confirm too: a second press during the cancel opens no second confirm
    if (this.done || !(await this.store.confirm('cart.discard_in_progress_message', 'cart.discard_in_progress_title')) || this.done) return;
    this.done = true;
    this.leaving.set('cancel');
    this.poll.stop();
    this.closeTab();
    const out = await this.store.cancel(this.cartId); // the button shows its loader meanwhile (store.busy)
    if (out === null || this.ref.destroyed) return; // the student left: the cancel ran, but no toast and no navigation
    if (out === 'paid') return this.toCourses();
    await this.router.navigate(['/cart/result', this.cartId], { replaceUrl: true }); // a failed cancel too: the result page reads the cart
  }

  /**
   * R1, Start over on the refcode, mwallet and myFawry pages: cancel, then the same lines in a new draft, then the
   * checkout list (APP pay-refcode.ts startOver :307-341 calls reset_cart_payment instead, departure 2)
   */
  protected async startOver(ask = false): Promise<void> {
    if (this.done || this.store.busy()) return;
    if (ask && !(await this.store.confirm('cart.confirm_start_over_refcode'))) return; // APP pay-refcode.ts :312, no header
    if (this.done) return;
    this.done = true; // finish() and cancel() now do nothing; tick() acts on nothing, so the poll lives on
    this.leaving.set('start');
    const out = await this.store.startOver(this.cartId);
    if (out === null || this.ref.destroyed) return;
    if (out === 'paid') return this.toCourses();
    // the checkout page focuses its own h1
    if (out === 'fresh') return void this.router.navigateByUrl('/cart/checkout', { replaceUrl: true });
    if (out === 'cancelled') return void this.router.navigate(['/cart/result', this.cartId], { replaceUrl: true });
    this.done = false; // 'pending': start_over_failed was said; the BFF read the cart as still payment_pending, so the payment is live
    this.back(); // mwallet and myFawry poll at once (a cart that settled during the alert finishes); refcode re-reads once
  }

  /** G6b: the focused Refresh leaves the DOM, so the h1 first; a poll at once, then a new 30 minutes */
  protected refresh(): void {
    focusPageHeading();
    this.view.set('wait');
    this.poll.start();
    this.poll.now();
  }

  /** a view change nobody pressed for: the h1 takes focus only from inside the page (refresh()); focus in the header
   *  stays there (cart-badge.ts refocus) */
  protected refocus(): void {
    if (this.host.nativeElement.contains(document.activeElement)) focusPageHeading();
  }

  /** a return to this tab: a poll at once (outside a wait the poller is off, and this does nothing) */
  protected back(): void {
    this.poll.now();
  }

  protected visible(): void {
    if (document.visibilityState === 'visible') this.back();
  }
}
