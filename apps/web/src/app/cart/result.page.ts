import { ChangeDetectionStrategy, Component, DestroyRef, type OnInit, afterNextRender, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import type { ApiError } from '../core/api';
import { money } from '../learn/learn';
import { type Cart, checkoutFailure, focusPageHeading, resultOf } from './cart';
import { CartStore } from './cart.store';

/**
 * The app's result page (APP cart/pages/result, route `cart/result/:id`): the cart's state as a hero, the amount when
 * paid, Fawry's reference with a copy button, then Go to my courses or Try again. It reads the cart once, as the app.
 */
@Component({
  selector: 'exam-result-page',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiLoader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'main' },
  template: `
    <!-- no back link (result.html :1-5) -->
    <h1 tabindex="-1">{{ 'cart.result_title' | transloco }}</h1>

    @if (gone()) {
      <div class="state">
        <p>{{ 'cart.no_active_cart' | transloco }}</p>
        <a tuiButton appearance="outline" routerLink="/categories">{{ 'cart.continue_shopping' | transloco }}</a>
      </div>
    } @else if (error(); as e) {
      <div class="state" role="alert">
        <p class="exam-error">{{ e.key | transloco }}</p>
        <button tuiButton type="button" appearance="secondary" size="s" (click)="reload()">{{ 'account.try_again' | transloco }}</button>
      </div>
    } @else if (loading()) {
      <div class="state" role="status"><tui-loader size="l" /><span class="exam-sr-only">{{ 'account.loading' | transloco }}</span></div>
    } @else if (cart(); as c) {
      @let r = result();
      @if (r) {
        <section class="hero">
          <span class="medal" [class]="r.tone"><tui-icon [icon]="r.icon" aria-hidden="true" /></span>
          <h2>{{ r.title | transloco }}</h2>
          <p>{{ r.message | transloco }}</p>
          @if (r.paid) {
            <p class="amount">{{ money(c.amount_total) }} {{ c.currency.symbol }}</p>
          }
        </section>
      }
      <!-- in any state: a student chasing a payment that did not complete quotes it to support (result.html :106-121) -->
      @if (c.fawry_reference) {
        <div class="ref">
          <span class="ref-label">{{ 'cart.fawry_reference' | transloco }}</span>
          <bdi class="ref-value" dir="ltr">{{ c.fawry_reference }}</bdi>
          <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.copy" (click)="copy(c.fawry_reference)">{{ 'cart.copy_reference' | transloco }}</button>
        </div>
      }
      <!-- result.html :126-142 -->
      @if (r?.paid) {
        <a tuiButton appearance="accent" routerLink="/courses">{{ 'cart.go_to_courses' | transloco }}</a>
      } @else if (r?.retry) {
        <!-- the loader stands for the app's loading modal (result.ts retry :217-221) -->
        <button tuiButton type="button" appearance="accent" [loading]="store.busy()" (click)="retry(c)">{{ 'account.try_again' | transloco }}</button>
      }
    }
  `,
  styles: `
    :host { display: grid; gap: 1rem; align-content: start; inline-size: min(100%, 48rem); margin-inline: auto; padding: 4rem 1rem 2rem; }
    h1 { margin: 0; font: 600 1.5rem/1.35 var(--tui-typography-family-display); }
    h1:focus { outline: none; }
    h2 { margin: 0; font: 600 1.25rem/1.35 var(--tui-typography-family-display); }
    p { margin: 0; }
    .state { display: grid; gap: .75rem; justify-items: center; padding-block: 2rem; text-align: center; }
    .hero { display: grid; gap: .5rem; justify-items: center; padding-block: 1rem; text-align: center; }
    .hero p { color: var(--tui-text-secondary); }
    /* APP .cart-hero-icon: the state's medallion */
    .medal { display: grid; place-items: center; inline-size: 4rem; block-size: 4rem; border-radius: 50%; font-size: 2rem; }
    .positive { background: var(--tui-status-positive-pale); color: var(--tui-text-positive); }
    .warning { background: var(--tui-status-warning-pale); color: var(--tui-text-primary); }
    .negative { background: var(--tui-status-negative-pale); color: var(--tui-text-negative); }
    .hero .amount { color: var(--tui-text-primary); font-size: 1.5rem; font-weight: 800; font-variant-numeric: tabular-nums; }
    /* APP .cart-reference-block */
    .ref { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; padding: .75rem 1rem; border: 1px solid var(--tui-border-normal); border-radius: var(--tui-radius-m); }
    .ref-label { color: var(--tui-text-secondary); font-size: .875rem; }
    .ref-value { font-weight: 700; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
    .ref button { margin-inline-start: auto; }
  `,
})
export class ResultPage implements OnInit {
  protected readonly store = inject(CartStore);
  private readonly router = inject(Router);
  private readonly ref = inject(DestroyRef);

  /** :id */
  readonly id = input<string>();

  protected readonly cart = signal<Cart | null>(null);
  protected readonly loading = signal(true);
  /** a read that may pass (departure 11); not `failed`, which is also a cart state */
  protected readonly error = signal<ApiError | null>(null);
  /** a malformed, missing or foreign cart: nothing to retry */
  protected readonly gone = signal(false);
  protected readonly result = computed(() => {
    const c = this.cart();
    return c && resultOf(c.state, c.fulfilment_state);
  });
  protected readonly money = money;

  constructor() {
    // where a new page starts (cart.ts)
    afterNextRender(focusPageHeading);
  }

  // the router binds :id after it creates the page; no reload on a language change, as the app
  ngOnInit(): void {
    void this.load();
  }

  /** APP result.ts ngOnInit (:62-80) and loadCart (:82-93) */
  private async load(): Promise<void> {
    const n = Number(this.id());
    // CategoryId's range (learn.controller.ts :139): a malformed id sends no call, as the app returns early (result.ts :63-71)
    if (!Number.isInteger(n) || n <= 0 || n > 2 ** 31 - 1) {
      this.gone.set(true);
      return this.loading.set(false);
    }
    this.loading.set(true);
    this.error.set(null);
    try {
      this.cart.set(await this.store.cartById(n));
    } catch (e) {
      // cart.ts checkoutFailure: Odoo's invalid_cart is a missing or foreign cart, which cannot be retried
      const f = checkoutFailure(e as ApiError);
      if (f === 'gone' || f === 'empty') this.gone.set(true);
      else if (f === 'retry') this.error.set(e as ApiError);
    } finally {
      this.loading.set(false);
    }
  }

  /** the focused Try again leaves the DOM with the alert: the h1 keeps focus */
  protected reload(): void {
    this.error.set(null);
    focusPageHeading();
    void this.load();
  }

  /** APP result.ts copyReference; a failed write says nothing, as nothing was copied */
  protected async copy(ref: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(ref);
    } catch {
      return;
    }
    this.store.toast('cart.reference_copied');
  }

  /** APP result.ts retry (:209-231), G4a: the failed cart's lines in a new draft; the cart page focuses its own h1 */
  protected async retry(c: Cart): Promise<void> {
    // the student left meanwhile (the app's loading modal would have kept them): the new draft is set, no navigation
    if ((await this.store.recreate(c.id)) && !this.ref.destroyed) void this.router.navigateByUrl('/cart');
  }
}
