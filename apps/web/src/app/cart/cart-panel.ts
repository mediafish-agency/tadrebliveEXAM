import { ChangeDetectionStrategy, Component, DestroyRef, type ElementRef, afterNextRender, inject, input, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChip } from '@taiga-ui/kit';
import type { ApiError } from '../core/api';
import { money } from '../learn/learn';
import { type Cart, type CartLine, focusPageHeading, monthsKey, payRoute, typeOf, whenGone } from './cart';
import { CartStore } from './cart.store';

/**
 * The cart, as the app's drawer (APP cart/components/cart-drawer) or, with `full`, its cart page (APP cart/pages/
 * cart-summary, route `cart`): the lines (Odoo's description, the months of a renewal, the type, the amount), the
 * totals and the actions. Every line Odoo has is shown, none links to a course (D7: the app links none). Checkout
 * opens the methods page. On the cart page a locked cart offers Continue checkout (only when the web can resume its
 * payment) and Start a new cart (cancel only).
 */
@Component({
  selector: 'exam-cart-panel',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiChip, TuiIcon, TuiLoader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.role]': "full() ? 'main' : null", '[class.page]': 'full()' },
  template: `
    @let c = store.cart();
    <header class="head">
      @if (full()) {
        <h1 #heading tabindex="-1">{{ 'cart.title' | transloco }}</h1>
        @if (c?.lines.length; as n) {
          <span tuiChip size="xs">{{ n === 1 ? ('cart.item_count_one' | transloco) : ('cart.item_count' | transloco: { count: n }) }}</span>
        }
      } @else {
        <h2 #heading id="exam-cart-title" tabindex="-1">{{ 'cart.title' | transloco }}</h2>
        <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.x" (click)="store.open.set(false)">{{ 'learn.close' | transloco }}</button>
        <!-- the add's words (CartStore.toast): inside the aria-modal drawer that opens with them, as screen readers skip
             what is outside it (an add only succeeds with the drawer opening, so the header has none); Taiga's toast
             arrives with its text already in it, which some screen readers skip too -->
        <p class="sr-only" role="status">{{ store.said() }}</p>
      }
    </header>

    @if (error(); as e) {
      @if (e.code !== 'login_required') {
        <div class="state" role="alert">
          <p class="exam-error">{{ e.key | transloco }}</p>
          <button tuiButton type="button" appearance="secondary" size="s" (click)="load()">{{ 'account.try_again' | transloco }}</button>
        </div>
      }
    } @else if (!c && loading()) {
      <div class="state" role="status"><tui-loader size="l" /><span class="sr-only">{{ 'account.loading' | transloco }}</span></div>
    } @else if (!c?.lines.length) {
      <div class="state empty"><tui-icon icon="@tui.shopping-cart" aria-hidden="true" /><p>{{ 'cart.empty' | transloco }}</p></div>
      @if (!full()) {
        <footer class="foot">
          <button tuiButton type="button" appearance="outline" (click)="store.open.set(false)">{{ 'cart.continue_shopping' | transloco }}</button>
        </footer>
      }
    } @else if (c) {
      @if (full()) {
        <!-- APP cart-summary.ts lockedReasonKey (:284-292); the summary never returns a paid cart -->
        @if (c.state === 'ready_for_payment') {
          <p class="banner">{{ 'cart.locked_ready_message' | transloco }}</p>
        } @else if (c.state === 'payment_pending') {
          <p class="banner">{{ 'cart.locked_pending_message' | transloco }}</p>
        }
        <!-- p3-plan.md departure 8: the banner keeps the app's words, so it never points at a missing button -->
        @if (c.locked && !c.web_resumable) {
          <p class="banner">{{ 'cart.unsupported_method_device' | transloco }}</p>
        }
      }

      <ul class="lines">
        @for (l of c.lines; track l.id) {
          @let t = typeOf(l.item_type);
          <li class="line">
            <span class="tile" aria-hidden="true"><tui-icon [icon]="t[1]" /></span>
            <div class="info">
              <!-- auto: Odoo's description starts with an English prefix in Arabic too -->
              <span class="name" dir="auto" [id]="lineId(l)">{{ l.description }}</span>
              @if (l.item_type === 'online_subscription' && l.quantity > 1) {
                <span class="months">{{ monthsKey(l.quantity) | transloco: { $a: l.quantity } }}</span>
              }
              <span tuiChip size="xxs" appearance="neutral">{{ t[0] | transloco }}</span>
              @if (!full()) { <span class="price">{{ money(l.amount_total) }} {{ c.currency.symbol }}</span> }
            </div>
            @if (full()) { <span class="price">{{ money(l.amount_total) }} {{ c.currency.symbol }}</span> }
            @if (!c.locked) {
              <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.trash" [attr.aria-describedby]="lineId(l)" [disabled]="store.busy()" (click)="remove(l)">
                {{ 'cart.delete' | transloco }}
              </button>
            }
          </li>
        }
      </ul>

      <section class="totals">
        <p class="eyebrow">{{ 'cart.order_summary' | transloco }}</p>
        <dl>
          <div><dt>{{ 'cart.subtotal' | transloco }}</dt><dd>{{ money(c.amount_untaxed) }} {{ c.currency.symbol }}</dd></div>
          <div><dt>{{ 'cart.tax' | transloco }}</dt><dd>{{ money(c.amount_tax) }} {{ c.currency.symbol }}</dd></div>
          <div class="grand"><dt>{{ 'cart.total' | transloco }}</dt><dd>{{ money(c.amount_total) }} {{ c.currency.symbol }}</dd></div>
        </dl>
      </section>

      @if (!c.locked) {
        <p class="secure"><tui-icon icon="@tui.lock" aria-hidden="true" />{{ 'cart.secure_checkout' | transloco }}</p>
      }

      <footer class="foot">
        @if (!c.locked) {
          <a tuiButton appearance="accent" iconStart="@tui.lock" routerLink="/cart/checkout" (click)="store.open.set(false)">
            {{ 'cart.checkout' | transloco }} · {{ money(c.amount_total) }} {{ c.currency.symbol }}
          </a>
        } @else if (full()) {
          <!-- APP cart-summary.html :129-136; hidden while a cancel runs, so the pay page cannot open under it -->
          @if (!store.busy() && (c.state === 'ready_for_payment' || c.state === 'payment_pending') && c.web_resumable && payRoute(c.payment_method_type); as route) {
            <a tuiButton appearance="accent" [routerLink]="route" [queryParams]="{ methodId: c.payment_method_id }">{{ 'cart.continue_checkout' | transloco }}</a>
          }
          <!-- the loader stands for the app's loading modal (cart-summary.ts startOver :239) -->
          <button tuiButton type="button" appearance="outline" [loading]="store.busy()" (click)="startOver(c)">{{ 'cart.start_over' | transloco }}</button>
        }
        @if (!full()) {
          <a tuiButton appearance="outline" routerLink="/cart" (click)="store.open.set(false)">{{ 'cart.view_full_cart' | transloco }}</a>
        }
        @if (!c.locked) {
          <button tuiButton type="button" appearance="flat-destructive" [disabled]="store.busy()" (click)="clear()">{{ 'cart.clear_cart' | transloco }}</button>
        }
      </footer>
    }
  `,
  styles: `
    :host { display: grid; gap: 1rem; align-content: start; }
    :host(.page) { inline-size: min(100%, 48rem); margin-inline: auto; padding: 4rem 1rem 2rem; }
    .head { display: flex; gap: .75rem; align-items: center; justify-content: space-between; }
    :host(.page) .head { justify-content: start; }
    h1 { margin: 0; font: 600 1.5rem/1.35 var(--tui-typography-family-display); }
    h2 { margin: 0; font: 600 1.25rem/1.35 var(--tui-typography-family-display); }
    h1:focus, h2:focus { outline: none; }
    .state { display: grid; gap: .75rem; justify-items: center; padding-block: 2rem; text-align: center; }
    .state p { margin: 0; }
    .empty tui-icon { font-size: 3rem; color: var(--tui-text-tertiary); }
    /* APP cart-summary.html:22-26: the warning card */
    .banner { margin: 0; padding: .75rem 1rem; border-radius: var(--tui-radius-m); background: var(--tui-status-warning-pale); font-size: .875rem; }
    .lines { margin: 0; padding: 0; list-style: none; border: 1px solid var(--tui-border-normal); border-radius: var(--tui-radius-m); }
    .line { display: flex; gap: .75rem; align-items: flex-start; padding: .75rem; }
    .line + .line { border-block-start: 1px solid var(--tui-border-normal); }
    /* APP cart-drawer.scss: the icon tile */
    .tile { flex: none; display: grid; place-items: center; inline-size: 2.5rem; block-size: 2.5rem; border-radius: 10px; background: color-mix(in srgb, var(--exam-red) 10%, transparent); color: var(--exam-red); }
    .info { flex: 1; display: grid; gap: .3rem; justify-items: start; min-inline-size: 0; }
    .name { font-weight: 600; font-size: .875rem; line-height: 1.3; overflow-wrap: anywhere; }
    .months { color: var(--tui-text-secondary); font-size: .75rem; }
    .price { font-weight: 700; font-size: .875rem; white-space: nowrap; }
    :host(.page) .line > .price { align-self: center; }
    .totals { padding: .75rem 1rem; border: 1px solid var(--tui-border-normal); border-radius: var(--tui-radius-m); }
    .eyebrow { margin: 0 0 .5rem; color: var(--tui-text-secondary); font-size: .75rem; font-weight: 600; text-transform: uppercase; }
    dl { display: grid; gap: .375rem; margin: 0; }
    dl div { display: flex; justify-content: space-between; gap: 1rem; font-size: .875rem; }
    dd { margin: 0; white-space: nowrap; }
    dl .grand { margin-block-start: .25rem; padding-block-start: .5rem; border-block-start: 1px solid var(--tui-border-normal); font-weight: 700; font-size: 1rem; }
    .secure { display: flex; gap: .5rem; align-items: center; margin: 0; color: var(--tui-text-secondary); font-size: .8125rem; }
    .foot { display: grid; gap: .5rem; }
    /* the drawer's actions stay in view while its lines scroll (APP ion-footer) */
    :host(:not(.page)) .foot { position: sticky; inset-block-end: 0; padding-block: .5rem; background: var(--tui-background-elevation-1); }
    .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  `,
})
export class CartPanel {
  protected readonly store = inject(CartStore);
  private readonly router = inject(Router);
  private readonly ref = inject(DestroyRef);

  /** the cart page (route data), else the drawer */
  readonly full = input(false);

  protected readonly loading = signal(true);
  protected readonly error = signal<ApiError | null>(null);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  protected readonly money = money;
  protected readonly typeOf = typeOf;
  protected readonly monthsKey = monthsKey;
  protected readonly payRoute = payRoute;

  constructor() {
    // APP: the drawer and the page read the cart each time they open (cart-drawer.ts:54-70, cart-summary.ts:50-63)
    void this.load();
    // the page: where a new page starts (cart.ts); Try again and View full cart remove the control that had focus
    afterNextRender(() => {
      if (this.full()) focusPageHeading();
    });
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      await this.store.load();
    } catch (e) {
      this.error.set(e as ApiError);
    } finally {
      this.loading.set(false);
    }
  }

  /** the drawer and the page may both be in the DOM: ids by mode, so a trash button names its own line */
  protected lineId(l: CartLine): string {
    return `exam-cart-${this.full() ? 'p' : 'd'}-${l.id}`;
  }

  // the focused button is gone after a remove or clear: the heading takes focus
  protected async remove(l: CartLine): Promise<void> {
    if (await this.store.remove(l)) this.focusHeading();
  }

  protected async clear(): Promise<void> {
    if (await this.store.clear()) this.focusHeading();
  }

  /** APP cart-summary.ts startOver (:221-273) without create_cart (P2 item 6): the next add makes the draft (cart.controller.ts :7-9) */
  protected async startOver(c: Cart): Promise<void> {
    if (c.state === 'payment_pending' && !(await this.store.confirm('cart.discard_in_progress_message', 'cart.discard_in_progress_title'))) return;
    const out = await this.store.cancel(c.id);
    if (out === null || this.ref.destroyed) return; // the student left: the cancel ran, no navigation or alert (as pay-card.page.ts cancel)
    if (out === 'paid') return void this.router.navigate(['/cart/result', c.id]); // cart-summary.ts :250-255; cancel() already cleared the badge
    if (out === 'pending') await this.store.alert('cart.could_not_start_new_cart');
    await this.load();
    this.focusHeading();
  }

  /** after the confirm has left: until then it holds focus, and on the page the heading is inert */
  private focusHeading(): void {
    whenGone(document.querySelector('tui-modal'), () => this.heading()?.nativeElement.focus());
  }
}
