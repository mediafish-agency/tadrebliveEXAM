import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSegmented } from '@taiga-ui/kit';
import { type PayStart, WALLET_PHONE, walletPhone } from './cart';
import { PAY_STYLES, PayPage, PayState } from './pay.page';

/**
 * The app's Fawry wallet page (APP cart/pages/pay-mwallet, route `cart/pay/mwallet?methodId=`): the total, then On my
 * phone (a Request-to-Pay to a wallet number) or Scan QR, Pay now, then the approve or QR card and the 5 s poll. A
 * pending cart resumes on open, with no fields (pay-mwallet.ts resume :118-142). The number lives in this page only:
 * never in the URL, storage or the store.
 */
@Component({
  selector: 'exam-pay-mwallet-page',
  imports: [PayState, RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiSegmented, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let c = store.cart();
    @let v = view();
    <a class="back" routerLink="/cart/checkout">
      <tui-icon [icon]="i18n.isRtl() ? '@tui.arrow-right' : '@tui.arrow-left'" aria-hidden="true" />{{ 'common.back' | transloco }}
    </a>
    <h1 tabindex="-1">{{ 'cart.pay_mwallet_title' | transloco }}</h1>
    @let waiting = status() === 'cart.mwallet_waiting';
    <!-- while waiting, a small loader beside the words (pay-mwallet.html :90-93) -->
    <p class="status" role="status" [class.spin]="waiting">
      @if (waiting) { <tui-loader size="s" /> }
      @if (status(); as s) { {{ s | transloco }} }
    </p>
    @if (error(); as k) {
      <p class="exam-error" role="alert">{{ k | transloco: params() }}</p>
    }

    @if (shared(v)) {
      <exam-pay-state [view]="v" [readKey]="readKey()" (retry)="reload()" />
    } @else {
      @if (v !== 'open' && c) {
        <p class="total"><span>{{ 'cart.total' | transloco }}</span><span class="amount">{{ money(c.amount_total) }} {{ c.currency.symbol }}</span></p>
      }
      @switch (v) {
        @case ('open') {
          <div class="state"><tui-loader size="l" /></div>
        }
        @case ('ready') {
          <!-- the form (pay-mwallet.html :34-70, :99-109) -->
          <tui-segmented [activeItemIndex]="subtype() === 'r2p' ? 0 : 1" (activeItemIndexChange)="setSubtype($event ? 'qr' : 'r2p')">
            <button type="button" [attr.aria-pressed]="subtype() === 'r2p'">{{ 'cart.mwallet_r2p_tab' | transloco }}</button>
            <button type="button" [attr.aria-pressed]="subtype() === 'qr'">{{ 'cart.mwallet_qr_tab' | transloco }}</button>
          </tui-segmented>
          @if (subtype() === 'r2p') {
            <!-- no maxlength: a pasted number with spaces or dashes is cleaned whole (walletPhone caps it, departure 9) -->
            <tui-textfield>
              <label tuiLabel for="exam-wallet-phone">{{ 'cart.mwallet_phone_label' | transloco }}</label>
              <input tuiInput id="exam-wallet-phone" type="tel" inputmode="numeric" autocomplete="tel-national" dir="ltr" placeholder="01XXXXXXXXX"
                     [value]="phone()" (input)="onPhone($event)" />
            </tui-textfield>
            <!-- under the field, the house's place for a field's check (phone.steps.ts; departure 23) -->
            @if (phoneBad()) {
              <p class="exam-error" role="alert">{{ 'cart.mwallet_invalid_phone' | transloco }}</p>
            }
            <p class="note">{{ 'cart.mwallet_r2p_hint' | transloco }}</p>
          } @else {
            <p class="note">{{ 'cart.mwallet_qr_intro' | transloco }}</p>
          }
          <button tuiButton type="button" appearance="accent" (click)="pay()">{{ 'cart.pay_now' | transloco }}</button>
        }
        @default {
          <!-- wait and late (pay-mwallet.html :72-94, :111-124) -->
          @switch (mode()) {
            @case ('scan') {
              <div class="qr">
                <p>{{ 'cart.mwallet_scan_hint' | transloco }}</p>
                <!-- alt="": the hint above names the QR -->
                <img [src]="qr()" alt="" />
              </div>
            }
            @case ('approve') {
              <div class="phone">
                <tui-icon icon="@tui.smartphone" aria-hidden="true" />
                <p>{{ 'cart.mwallet_approve_hint' | transloco }}</p>
              </div>
            }
            @default {
              <!-- a failed init left the cart locked: the error line above; Try again is the resume (no fields) -->
              <button tuiButton type="button" appearance="accent" [disabled]="store.busy()" (click)="start()">{{ 'account.try_again' | transloco }}</button>
            }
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
      .spin { display: flex; gap: .5rem; align-items: center; justify-content: center; }
      tui-segmented { inline-size: 100%; }
      tui-segmented > button { flex: 1; }
      /* APP .cart-note */
      .note { color: var(--tui-text-secondary); font-size: .875rem; }
      .phone p { margin-block: .75rem 0; }
    `,
  ],
})
export class PayMwalletPage extends PayPage {
  protected readonly rail = 'fawry_mwallet';
  protected readonly failed = 'cart.mwallet_failed';
  protected override readonly unexpected = 'cart.mwallet_failed';

  /** On my phone is the default (pay-mwallet.ts :74) */
  protected readonly subtype = signal<'r2p' | 'qr'>('r2p');
  /** Latin digits only, at most 11; no prefill (:75) */
  protected readonly phone = signal('');
  protected readonly phoneBad = signal(false);
  /**
   * The waiting card, set only by an answer: null is a cart a failed init left locked. Not error(): payErrorKey gives
   * null for payment_in_progress, and the page would show the approve card for a push that was never sent.
   */
  protected readonly mode = signal<'approve' | 'scan' | null>(null);
  protected readonly qr = signal('');
  protected readonly status = computed(() => {
    if (this.inDoubt()) return 'cart.pending_message';
    const v = this.view();
    if (this.store.busy() || v === 'open') return 'account.loading';
    if (v === 'late') return 'cart.mwallet_poll_timeout';
    // no card: the poll is silent (departure 6)
    return v === 'wait' && this.mode() ? 'cart.mwallet_waiting' : '';
  });

  /**
   * A pending cart resumes on open (pay-mwallet.ts ngOnInit :93), else the form; after a failed init the cart decides.
   * A re-read drops the card: the push or QR it showed may be gone.
   */
  protected override enter(v: 'ready' | 'wait', first: boolean): void | Promise<void> {
    this.mode.set(null);
    return first && v === 'wait' ? this.start() : v === 'wait' ? this.wait() : this.view.set('ready');
  }

  /** setSubtype (:164-167) */
  protected setSubtype(s: 'r2p' | 'qr'): void {
    this.subtype.set(s);
    this.error.set(null);
    this.phoneBad.set(false);
  }

  /** onPhoneInput (:169-171), writing the cleaned value back as OtpInput does: a dropped character never stays on screen */
  protected onPhone(e: Event): void {
    const el = e.target as HTMLInputElement;
    const v = walletPhone(el.value);
    if (el.value !== v) el.value = v;
    this.phone.set(v);
  }

  /** pay (:181-191): the number is checked on Pay only */
  protected pay(): void {
    this.phoneBad.set(false);
    this.error.set(null);
    if (this.subtype() === 'qr') return void this.start({ wallet_subtype: 'qr' });
    if (!WALLET_PHONE.test(this.phone())) return this.phoneBad.set(true);
    void this.start({ wallet_subtype: 'r2p', wallet_phone: this.phone() });
  }

  /** handleInitResult (:223-244); a resumed approval shows the approve card, as the app (:113-115) */
  protected answer(r: PayStart): void {
    if (r.status === 'paid') return void this.finish(r.cart); // G3
    if (r.status === 'awaiting_wallet_scan') {
      this.qr.set(r.wallet_qr);
      this.mode.set('scan');
      return this.wait();
    }
    if (r.status !== 'awaiting_wallet_approval') return void this.fail(this.unexpected);
    this.mode.set('approve');
    this.wait();
  }
}
