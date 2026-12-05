import { ChangeDetectionStrategy, Component, type ElementRef, afterNextRender, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import type { ApiError } from '../core/api';
import { I18nService } from '../core/i18n';
import { money } from '../learn/learn';
import { type CheckoutView, type Method, checkoutFailure, focusPageHeading, methodIcon, payRoute, whenGone } from './cart';
import { CartStore } from './cart.store';

/**
 * The app's checkout page (APP cart/pages/checkout, route `cart/checkout`): the total, then one row per payment method
 * the web lists (image or icon, name, instructions) and the secure note.
 */
@Component({
  selector: 'exam-checkout-page',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiIcon, TuiLoader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'main' },
  template: `
    <!-- the store's cart, which the drawer on top of this page also changes (APP checkout.ts:56-59 follows MfCart.cart$) -->
    @let c = store.cart();
    @let f = failure();
    <a class="back" routerLink="/cart">
      <tui-icon [icon]="i18n.isRtl() ? '@tui.arrow-right' : '@tui.arrow-left'" aria-hidden="true" />{{ 'common.back' | transloco }}
    </a>
    <h1 #heading tabindex="-1">{{ 'cart.checkout_title' | transloco }}</h1>

    <!-- the list stays on screen while the other language loads -->
    @if (!view() && loading()) {
      <div class="state" role="status"><tui-loader size="l" /><span class="exam-sr-only">{{ 'account.loading' | transloco }}</span></div>
    } @else if (f === 'retry') {
      <div class="state" role="alert">
        <p class="exam-error">{{ 'cart.could_not_load_methods' | transloco }}</p>
        <button tuiButton type="button" appearance="secondary" size="s" (click)="retry()">{{ 'account.try_again' | transloco }}</button>
      </div>
    } @else if (f === 'login') {
      <!-- the store has gone to the login page -->
    } @else if (f === 'empty' || (f !== 'gone' && c?.lines.length === 0)) {
      <div class="state empty">
        <tui-icon icon="@tui.shopping-cart" aria-hidden="true" />
        <p>{{ 'cart.empty' | transloco }}</p>
        <a tuiButton appearance="outline" routerLink="/categories">{{ 'cart.continue_shopping' | transloco }}</a>
      </div>
    } @else if (f === 'gone' || !c) {
      <div class="state">
        <p>{{ 'cart.no_active_cart' | transloco }}</p>
        <a tuiButton appearance="outline" routerLink="/categories">{{ 'cart.continue_shopping' | transloco }}</a>
      </div>
    } @else if (c.locked) {
      <!-- the cart page's banner (cart-panel.ts): Odoo refuses every pick on a cart that is not a draft (handler :424-428) -->
      @if (c.state === 'ready_for_payment') {
        <p class="banner">{{ 'cart.locked_ready_message' | transloco }}</p>
      } @else if (c.state === 'payment_pending') {
        <p class="banner">{{ 'cart.locked_pending_message' | transloco }}</p>
      }
      <!-- p3-plan.md departure 8: no Continue checkout for this payment on the cart page either -->
      @if (!c.web_resumable) {
        <p class="banner">{{ 'cart.unsupported_method_device' | transloco }}</p>
      }
      <a tuiButton appearance="outline" routerLink="/cart">{{ 'cart.view_full_cart' | transloco }}</a>
    } @else if (view(); as v) {
      <!-- APP .cart-total-hero (theme.custom.scss:767-797) -->
      <p class="hero">
        <span class="hero-label">{{ 'cart.total' | transloco }}</span>
        <span class="hero-value">{{ money(c.amount_total) }} {{ c.currency.symbol }}</span>
      </p>
      @if (!v.methods.length) {
        <div class="state empty"><tui-icon icon="@tui.credit-card" aria-hidden="true" /><p>{{ 'cart.no_methods' | transloco }}</p></div>
      } @else {
        <h2 id="exam-methods">{{ 'cart.choose_method' | transloco }}</h2>
        <ul class="methods" role="list" aria-labelledby="exam-methods">
          @for (m of v.methods; track m.id) {
            <li>
              <!-- alt="": the name is text in the same button -->
              <button type="button" class="row" [attr.aria-describedby]="m.instructions ? 'exam-m-' + m.id : null" [disabled]="store.busy()" (click)="pick(m)">
                <span class="tile" [class.image]="m.image">
                  @if (m.image) { <img [src]="m.image" alt="" /> } @else { <tui-icon [icon]="methodIcon(m.method_type)" aria-hidden="true" /> }
                </span>
                <span class="name" dir="auto">{{ m.name }}</span>
                <tui-icon class="chev" [icon]="i18n.isRtl() ? '@tui.chevron-left' : '@tui.chevron-right'" aria-hidden="true" />
              </button>
              <!-- outside the button, so its links are not inside one; Angular's sanitizer runs on it. dir="auto" on an
                   inner div: .instr's margins follow the page's direction, not the text's (Odoo falls back to en_US).
                   Its images are blocked by the /learn CSP's img-src until the Odoo origin is added (F3) -->
              @if (m.instructions) {
                <div class="instr"><div class="exam-rich" dir="auto" [id]="'exam-m-' + m.id" [innerHTML]="m.instructions"></div></div>
              }
            </li>
          }
        </ul>
        <p class="secure"><tui-icon icon="@tui.lock" aria-hidden="true" />{{ 'cart.secure_checkout' | transloco }}</p>
      }
    }
  `,
  styles: `
    :host { display: grid; gap: 1rem; align-content: start; inline-size: min(100%, 48rem); margin-inline: auto; padding: 4rem 1rem 2rem; }
    .back { display: inline-flex; gap: .25rem; align-items: center; justify-self: start; color: var(--tui-text-secondary); text-decoration: none; font-size: .875rem; }
    h1 { margin: 0; font: 600 1.5rem/1.35 var(--tui-typography-family-display); }
    h1:focus { outline: none; }
    h2 { margin: 0; font: 600 1.125rem/1.35 var(--tui-typography-family-display); }
    .state { display: grid; gap: .75rem; justify-items: center; padding-block: 2rem; text-align: center; }
    .state p { margin: 0; }
    .empty tui-icon { font-size: 3rem; color: var(--tui-text-tertiary); }
    .banner { margin: 0; padding: .75rem 1rem; border-radius: var(--tui-radius-m); background: var(--tui-status-warning-pale); font-size: .875rem; }
    .hero {
      display: grid; gap: .25rem; justify-items: center; margin: 0; padding: 1.25rem; border-radius: var(--tui-radius-l); text-align: center;
      border: 1px solid color-mix(in srgb, var(--exam-red) 12%, transparent);
      background: linear-gradient(135deg, color-mix(in srgb, var(--exam-red) 12%, transparent), color-mix(in srgb, var(--exam-red) 4%, transparent));
    }
    .hero-label { color: var(--tui-text-secondary); font-size: .75rem; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; }
    .hero-value { font-size: 2rem; font-weight: 800; font-variant-numeric: tabular-nums; }
    .methods { margin: 0; padding: 0; list-style: none; border: 1px solid var(--tui-border-normal); border-radius: var(--tui-radius-m); overflow: hidden; }
    .methods li + li { border-block-start: 1px solid var(--tui-border-normal); }
    .row { display: flex; gap: .75rem; align-items: center; inline-size: 100%; padding: .75rem; border: 0; background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
    .row:hover:enabled { background: var(--tui-background-neutral-1); }
    .row:disabled { cursor: progress; }
    .row:focus-visible { outline: 2px solid var(--tui-border-focus); outline-offset: -2px; }
    /* APP .cart-icon-tile, white behind a provider's logo */
    .tile { flex: none; display: grid; place-items: center; inline-size: 2.5rem; block-size: 2.5rem; border-radius: 10px; background: color-mix(in srgb, var(--exam-red) 10%, transparent); color: var(--exam-red); }
    .tile.image { background: var(--tui-background-base); border: 1px solid var(--tui-border-normal); }
    .tile img { inline-size: 1.75rem; block-size: 1.75rem; object-fit: contain; }
    /* the name only as wide as its text, so a name in the other language stays by its tile (dir="auto") */
    .name { flex: 0 1 auto; min-inline-size: 0; font-weight: 600; font-size: .875rem; overflow-wrap: anywhere; }
    .chev { flex: none; margin-inline-start: auto; color: var(--tui-text-tertiary); }
    /* APP .cart-method-instructions (theme.custom.scss:585-600), under the name: the tile and the gaps before it */
    .instr { max-inline-size: 340px; margin-block: 0; margin-inline: 4rem .75rem; padding-block-end: .75rem; color: var(--tui-text-secondary); font-size: .8125rem; line-height: 1.35; }
    .secure { display: flex; gap: .5rem; align-items: center; margin: 0; color: var(--tui-text-secondary); font-size: .8125rem; }
  `,
})
export class CheckoutPage {
  protected readonly store = inject(CartStore);
  protected readonly i18n = inject(I18nService);

  protected readonly view = signal<CheckoutView | null>(null);
  protected readonly loading = signal(true);
  protected readonly failure = signal<'login' | 'empty' | 'gone' | 'retry' | null>(null);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  /** only the latest answer is drawn: two quick language toggles cannot leave the older language on screen */
  private req = 0;
  protected readonly money = money;
  protected readonly methodIcon = methodIcon;

  constructor() {
    // read when the page opens (APP checkout.ts:69), and again in the other language: Odoo translates the names and
    // instructions (MOB mf_mobile_app_payment_methods.py:39, :56), as the pages keyed on i18n.lang() refetch (course.page.ts:294)
    effect(() => {
      this.i18n.lang();
      untracked(() => void this.load());
    });
    // where a new page starts (cart.ts)
    afterNextRender(focusPageHeading);
  }

  protected async load(): Promise<void> {
    const n = ++this.req;
    this.loading.set(true);
    this.failure.set(null);
    try {
      const v = await this.store.checkout();
      if (n === this.req && v) this.view.set(v);
    } catch (e) {
      // after a refusal no list is on screen, so the next reload shows the loader rather than the old cart
      if (n === this.req) { this.failure.set(checkoutFailure(e as ApiError)); this.view.set(null); }
    } finally {
      if (n === this.req) this.loading.set(false);
    }
  }

  /** the focused Try again leaves the DOM with the error block: the heading keeps focus on the page */
  protected retry(): void {
    this.heading()?.nativeElement.focus();
    void this.load();
  }

  /** APP checkout.ts pick (:83-121): a type with no pay page here gets the app's own words; otherwise select, then its page */
  protected async pick(m: Method): Promise<void> {
    const route = payRoute(m.method_type);
    const c = this.store.cart();
    if (!route) return void this.store.alert('cart.unsupported_method_device');
    if (c && !(await this.store.choose(c.id, m.id, route))) {
      // a refusal was alerted: the list is read again, and shows the banner when the cart was locked meanwhile. The alert
      // gives focus back to the row, which the reload may remove: the h1 takes it once the alert has left (cart-panel.ts focusHeading)
      whenGone(document.querySelector('tui-modal'), () => this.heading()?.nativeElement.focus());
      void this.load();
    }
  }
}
