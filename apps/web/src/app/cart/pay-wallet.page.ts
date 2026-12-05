import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import type { ApiError } from '../core/api';
import type { PayStart, Wallet } from './cart';
import { PAY_STYLES, PayPage, PayState } from './pay.page';

/**
 * The app's internal-wallet page (APP cart/pages/pay-wallet-confirm, route `cart/pay/wallet?methodId=`): the total, the
 * balance and the balance after, then Pay now, which Odoo debits at once (the answer is `paid`). No top-up link (D6).
 * A pending cart under the wallet method holds another rail's transaction: it gets the card's wait view (departure 4).
 */
@Component({
  selector: 'exam-pay-wallet-page',
  imports: [PayState, RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiLoader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let c = store.cart();
    @let v = view();
    <a class="back" routerLink="/cart/checkout">
      <tui-icon [icon]="i18n.isRtl() ? '@tui.arrow-right' : '@tui.arrow-left'" aria-hidden="true" />{{ 'common.back' | transloco }}
    </a>
    <h1 tabindex="-1">{{ 'cart.pay_wallet_title' | transloco }}</h1>
    <p class="status" role="status">@if (status(); as s) { {{ s | transloco }} }</p>
    <!-- the app's alert after a refused init (pay-wallet-confirm.ts :96-106) is this line (departure 13) -->
    @if (error(); as k) {
      <p class="exam-error" role="alert">{{ k | transloco: params() }}</p>
    }

    @if (shared(v)) {
      <exam-pay-state [view]="v" [readKey]="readKey()" (retry)="reload()" />
    } @else {
      @switch (v) {
        @case ('ready') {
          <!-- pay-wallet-confirm.html :22-71 -->
          @if (c) {
            @if (wallet(); as w) {
              @let after = w.balance - c.amount_total;
              @let short = w.balance < c.amount_total;
              <div class="sum">
                <p class="row first"><span>{{ 'cart.total' | transloco }}</span><span class="amount">{{ money(c.amount_total) }} {{ c.currency.symbol }}</span></p>
                <p class="row"><span>{{ 'cart.wallet_balance' | transloco }}</span><span>{{ money(w.balance) }} {{ w.currency_symbol }}</span></p>
                <!-- only the number is isolated: a leading minus reads to the left of the digits in Arabic too (departure 24) -->
                <p class="row"><span>{{ 'cart.wallet_after' | transloco }}</span><span [class.negative]="after < 0"><bdi dir="ltr">{{ money(after) }}</bdi> {{ w.currency_symbol }}</span></p>
              </div>
              <!-- after a refused init (insufficient_balance, no_wallet) the alert above already says it -->
              @if (short && error() !== 'cart.insufficient_balance') {
                <p class="banner warn"><tui-icon icon="@tui.triangle-alert" aria-hidden="true" />{{ 'cart.insufficient_balance' | transloco }}</p>
              }
              <button tuiButton type="button" appearance="accent" [disabled]="short" (click)="start()">{{ 'cart.pay_now' | transloco }}</button>
            }
          }
        }
        @case ('open') {
          <!-- the status region speaks -->
          <div class="state"><tui-loader size="l" /></div>
        }
        @default {
          <!-- wait and late: the card's (pay-card.page.ts) without the pay link -->
          @if (c) {
            <p class="total"><span>{{ 'cart.total' | transloco }}</span><span class="amount">{{ money(c.amount_total) }} {{ c.currency.symbol }}</span></p>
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
      /* APP .cart-summary-card: the amount row, then .cart-detail-row */
      .sum { display: grid; gap: .375rem; padding: 1rem; border: 1px solid var(--tui-border-normal); border-radius: var(--tui-radius-m); }
      .row { display: flex; justify-content: space-between; gap: .75rem; color: var(--tui-text-secondary); font-variant-numeric: tabular-nums; }
      .row > span:last-child { white-space: nowrap; }
      .first { color: var(--tui-text-primary); font-weight: 600; }
      .negative { color: var(--tui-text-negative); }
      .warn { display: flex; gap: .625rem; align-items: flex-start; }
      .warn tui-icon { flex-shrink: 0; font-size: 1.25rem; }
    `,
  ],
})
export class PayWalletPage extends PayPage {
  protected readonly rail = 'mobilewallet';
  protected readonly failed = 'cart.wallet_failed';
  protected override readonly unexpected = 'cart.wallet_unexpected_response';

  protected readonly wallet = signal<Wallet | null>(null);
  protected readonly status = computed(() => {
    if (this.inDoubt()) return 'cart.pending_message';
    const v = this.view();
    if (this.store.busy() || v === 'open') return 'account.loading';
    if (v === 'wait') return 'cart.pending_message';
    // its words are generic: "Payment is taking longer than expected. You can check again later."
    return v === 'late' ? 'cart.pay_card_poll_timeout' : '';
  });

  /** a payable cart reads the balance first (pay-wallet-confirm.ts :65-73); a pending one waits, with no init */
  protected override enter(v: 'ready' | 'wait'): void | Promise<void> {
    return v === 'wait' ? this.wait() : this.readWallet();
  }

  /** R4: no wallet is a zero balance (the banner, Pay now disabled); any other failed read gets Try again */
  private async readWallet(): Promise<void> {
    try {
      const w = await this.store.wallet();
      if (!w || this.done) return; // logged out meanwhile
      this.wallet.set(w);
    } catch (e) {
      const err = e as ApiError;
      if (err.code === 'login_required') return; // err() already went to /login
      if (err.details['reason'] !== 'no_wallet') {
        this.readKey.set(err.key);
        return this.view.set('retry');
      }
      this.wallet.set({ balance: 0, currency_symbol: this.store.cart()?.currency.symbol ?? '' });
    }
    this.view.set('ready');
  }

  /** confirm (:84-118): a paid cart opens its result page, with no toast (:108-111) */
  protected answer(r: PayStart): void {
    if (r.status !== 'paid') return void this.fail(this.unexpected);
    void this.router.navigate(['/cart/result', r.cart.id], { replaceUrl: true });
  }
}
