import { HttpClient } from '@angular/common/http';
import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { TuiDialogService } from '@taiga-ui/core';
import { TUI_CONFIRM, TuiToastService } from '@taiga-ui/kit';
import { type Observable, firstValueFrom } from 'rxjs';
import { type ApiError, apiError } from '../core/api';
import { I18nService } from '../core/i18n';
import { Session } from '../core/session';
import {
  type AddRequest, type Added, type Cart, type CartLine, type CheckoutView, type PayExtra, type PayStart, type Wallet, active, addErrorKey, addedToastKey,
  afterAddError, selectErrorKey, whenGone,
} from './cart';

/**
 * The student's cart, the app's MfCart and MfCartHelper (APP core/features/cart/services) over /api/cart: nothing is
 * kept but Odoo's last answer. Every text given to a Taiga dialog or toast is one of our translations: Taiga draws them
 * with [innerHTML].
 */
@Injectable({ providedIn: 'root' })
export class CartStore {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly session = inject(Session);
  private readonly i18n = inject(I18nService);
  private readonly dialogs = inject(TuiDialogService);
  private readonly toasts = inject(TuiToastService);

  /** the header button's count (APP cart-badge.html:2 shows it above 0) */
  readonly count = signal(0);
  /** what the drawer and the cart page draw */
  readonly cart = signal<Cart | null>(null);
  /** the drawer */
  readonly open = signal(false);
  /** an add, remove or clear in flight: one at a time (APP purchase-options.ts:149-160) */
  readonly busy = signal(false);
  /** the last toast's words, for the drawer's live region (CartPanel) */
  readonly said = signal('');
  /** bumped when a discard finds the cart paid: the pages holding what it bought reload (APP MF_CART_PAID_EVENT) */
  readonly paid = signal(0);
  /** bumped by reset(): an answer that comes back after a logout (and maybe the next student's login) touches nothing */
  private gen = 0;

  constructor() {
    // APP cart-badge.ts:73-82: a login reads the count, a logout forgets the cart
    let last: number | undefined;
    effect(() => {
      const id = this.session.user()?.id;
      if (id === last) return;
      last = id;
      untracked(() => {
        this.reset();
        if (id !== undefined) void this.refresh();
      });
    });
  }

  /** GET /api/cart/summary; a failure keeps the last count */
  async refresh(): Promise<void> {
    const gen = this.gen;
    try {
      const n = (await firstValueFrom(this.http.get<{ item_count: number }>(this.url('/summary')))).item_count;
      if (gen === this.gen) this.count.set(n);
    } catch (e) {
      if (gen === this.gen) this.err(e);
    }
  }

  /** GET /api/cart (APP cart-drawer.ts:54-70); throws the ApiError */
  async load(): Promise<void> {
    const gen = this.gen;
    try {
      const r = await firstValueFrom(this.http.get<{ cart: Cart | null }>(this.url('')));
      if (gen === this.gen) this.set(r.cart);
    } catch (e) {
      if (gen === this.gen) throw this.err(e);
    }
  }

  /** GET /api/cart/checkout (APP checkout.ts:69): the cart and the methods the web lists; null after a logout; throws the ApiError */
  async checkout(): Promise<CheckoutView | null> {
    const gen = this.gen;
    try {
      const r = await firstValueFrom(this.http.get<CheckoutView>(this.url('/checkout')));
      if (gen !== this.gen) return null;
      this.set(r.cart);
      return r;
    } catch (e) {
      if (gen === this.gen) throw this.err(e);
      return null;
    }
  }

  /**
   * APP MfCartHelper.addToCart (cart-helper.ts:62-101): a locked cart is discarded only after the student confirms
   * (the BFF names it, the second POST names it back); then the toast, and the drawer.
   */
  async add(req: AddRequest): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    const gen = this.gen;
    let discard: number | undefined;
    try {
      for (;;) {
        try {
          const r = await firstValueFrom(this.http.post<Added>(this.url('/lines'), discard ? { ...req, discard } : req));
          if (gen !== this.gen) return;
          this.set(r.cart);
          this.toast(addedToastKey(r));
          this.open.set(true);
          return;
        } catch (e) {
          // before err(): a previous student's lost session must not log out the next one
          if (gen !== this.gen) return;
          const err = this.err(e);
          const next = afterAddError(err, discard);
          if (next === 'logout') return;
          if (next === 'confirm') {
            // APP cart-helper.ts:141-149
            const yes = await this.confirm('cart.discard_in_progress_message', 'cart.discard_in_progress_title');
            if (gen !== this.gen || !yes) return;
            discard = err.details['cart_id'] as number;
            continue;
          }
          // whatever failed, the count may have changed (an add in doubt, a cart paid or cancelled elsewhere)
          void this.refresh();
          if (next === 'paid') {
            // APP cart-helper.ts discardInFlightPayment (:153-158): the paid cart's result page, which focuses its own h1;
            // only a discard POST gets cart_paid, so discard is that cart
            this.paid.update((n) => n + 1);
            void this.router.navigate(['/cart/result', discard]);
          } else {
            await this.alert(addErrorKey(err));
          }
          return;
        }
      }
    } finally {
      // after a reset, busy is the next student's
      if (gen === this.gen) this.busy.set(false);
    }
  }

  /** APP cart-drawer.ts remove (:136-153); true when the line was sent for removal */
  async remove(line: CartLine): Promise<boolean> {
    const c = this.cart();
    if (!c || this.busy() || !(await this.confirm('cart.confirm_remove'))) return false;
    await this.change(this.http.delete<{ cart: Cart }>(this.url(`/${c.id}/lines/${line.id}`)));
    return true;
  }

  /** APP cart-drawer.ts clearAll (:121-134): nothing for an empty or locked cart */
  async clear(): Promise<boolean> {
    const c = this.cart();
    if (!c || !c.lines.length || c.locked || this.busy() || !(await this.confirm('cart.confirm_clear_cart'))) return false;
    await this.change(this.http.delete<{ cart: Cart }>(this.url(`/${c.id}/lines`)));
    return true;
  }

  /**
   * APP checkout.ts pick (:95-120): select the method, then its pay page with ?methodId= (p2-plan.md, P3 item 3).
   * false: a refusal was alerted, and the checkout page reloads its list.
   */
  async choose(cartId: number, methodId: number, route: string): Promise<boolean> {
    if (this.busy()) return true;
    this.busy.set(true);
    const gen = this.gen;
    try {
      const r = await firstValueFrom(this.http.put<{ cart: Cart }>(this.url(`/${cartId}/method`), { method: methodId }));
      if (gen !== this.gen) return true;
      this.set(r.cart);
      void this.router.navigate([route], { queryParams: { methodId } });
      return true;
    } catch (e) {
      if (gen !== this.gen) return true;
      const err = this.err(e);
      if (err.code === 'login_required') return true;
      await this.alert(selectErrorKey(err));
      return false;
    } finally {
      if (gen === this.gen) this.busy.set(false);
    }
  }

  /**
   * APP cart.ts initPayment (:636-668): `rail` is the page's own (the BFF refuses a method of another type), `extra` the
   * Fawry wallet's fields. The answer's cart is locked, or paid (the wallet), which leaves the badge as poll() does.
   * null after a logout; throws the ApiError.
   */
  async pay(cartId: number, method: number, rail: string, extra: PayExtra = {}): Promise<PayStart | null> {
    const gen = this.gen;
    try {
      const r = await firstValueFrom(this.http.post<PayStart>(this.url(`/${cartId}/pay`), { method, rail, ...extra }));
      if (gen !== this.gen) return null;
      this.set(active(r.cart.state) ? r.cart : null);
      return r;
    } catch (e) {
      if (gen === this.gen) throw this.err(e);
      return null;
    }
  }

  /**
   * APP pay-card.ts pollOnce (:625-651): the cart, or null on any failure, silently. A cart that left the active states
   * is no longer the summary's, so the badge shows 0 (APP cart.ts :808-829).
   */
  async poll(cartId: number): Promise<Cart | null> {
    const gen = this.gen;
    try {
      const r = await firstValueFrom(this.http.post<{ cart: Cart }>(this.url(`/${cartId}/poll`), {}));
      if (gen !== this.gen) return null;
      // a poll answered after a cancel, a load or a new draft must not bring the old cart back
      if (this.cart()?.id === cartId) this.set(active(r.cart.state) ? r.cart : null);
      return r.cart;
    } catch (e) {
      if (gen === this.gen) this.err(e);
      return null;
    }
  }

  /**
   * APP pay-card.ts cancel (:717-761): the BFF's outcome, 'pending' on any failure (APP cartStateToPaymentState,
   * payment-source.ts:409-422), null on a lost session or after a logout. A cancelled or settled cart is no longer the
   * active one, so the badge shows 0 (APP cart.ts :799-829); a failed cancel keeps both (payment-source.ts:385-391).
   */
  async cancel(cartId: number): Promise<'paid' | 'go' | 'pending' | null> {
    this.busy.set(true);
    const gen = this.gen;
    try {
      const { outcome } = await firstValueFrom(this.http.post<{ outcome: 'paid' | 'go' | 'pending' }>(this.url(`/${cartId}/cancel`), {}));
      if (gen !== this.gen) return null;
      if (outcome === 'go' || outcome === 'paid') this.set(null);
      return outcome;
    } catch (e) {
      return gen !== this.gen || this.err(e).code === 'login_required' ? null : 'pending';
    } finally {
      if (gen === this.gen) this.busy.set(false);
    }
  }

  /**
   * APP result.ts retry (:209-231) without Odoo's message (G4a): the failed cart's lines in a new draft; false on a
   * refusal (alerted), null after a logout or on a lost session
   */
  async recreate(cartId: number): Promise<boolean | null> {
    this.busy.set(true);
    const gen = this.gen;
    try {
      const r = await firstValueFrom(this.http.post<{ cart: Cart }>(this.url(`/${cartId}/recreate`), {}));
      if (gen !== this.gen) return null;
      this.set(r.cart);
      return true;
    } catch (e) {
      if (gen !== this.gen || this.err(e).code === 'login_required') return null;
      await this.alert('cart.could_not_start_new_cart');
      return false;
    } finally {
      if (gen === this.gen) this.busy.set(false);
    }
  }

  /**
   * R1, Start over on the refcode, mwallet and myFawry pages: cancel, then the cancelled cart's lines in a new draft
   * (G4's guard), never reset_cart_payment (the app's, pay-refcode.ts :307-341), which hides a late payment from every
   * cron. 'pending': the cancel failed and was alerted, the payment is live; null after a logout or on a lost session.
   */
  async startOver(cartId: number): Promise<'paid' | 'fresh' | 'cancelled' | 'pending' | null> {
    const out = await this.cancel(cartId);
    if (out === 'pending') {
      await this.alert('cart.start_over_failed'); // APP pay-refcode.ts :331-336
      return 'pending';
    }
    if (out !== 'go') return out; // 'paid', or null
    const r = await this.recreate(cartId); // alerts could_not_start_new_cart on a refusal
    return r === null ? null : r ? 'fresh' : 'cancelled';
  }

  /** GET /api/cart/wallet (APP pay-wallet-confirm.ts :50-73): the balance before Pay; null after a logout; throws the ApiError */
  async wallet(): Promise<Wallet | null> {
    const gen = this.gen;
    try {
      const r = await firstValueFrom(this.http.get<Wallet>(this.url('/wallet')));
      return gen === this.gen ? r : null;
    } catch (e) {
      if (gen === this.gen) throw this.err(e);
      return null;
    }
  }

  /** APP result.ts copyReference, the result page's and the voucher's; a failed write says nothing, as nothing was copied */
  async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return;
    }
    this.toast('cart.reference_copied');
  }

  /** GET /api/cart/:id (APP result.ts loadCart :82-93): not set(), as it may not be the active cart; null after a logout; throws the ApiError */
  async cartById(id: number): Promise<Cart | null> {
    const gen = this.gen;
    try {
      const r = await firstValueFrom(this.http.get<{ cart: Cart }>(this.url(`/${id}`)));
      return gen === this.gen ? r.cart : null;
    } catch (e) {
      if (gen === this.gen) throw this.err(e);
      return null;
    }
  }

  /** the app shows Odoo's prose here (cart-drawer.ts:132, 149): the web's own error words, then the cart again */
  private async change(req: Observable<{ cart: Cart }>): Promise<void> {
    this.busy.set(true);
    const gen = this.gen;
    try {
      const r = await firstValueFrom(req);
      if (gen === this.gen) this.set(r.cart);
    } catch (e) {
      if (gen !== this.gen) return;
      const err = this.err(e);
      if (err.code === 'login_required') return;
      await this.alert(err.key);
      if (gen === this.gen) await this.load().catch(() => undefined);
    } finally {
      if (gen === this.gen) this.busy.set(false);
    }
  }

  /** the app rewrites its summary from every answer that carries the cart (APP cart.ts:799-829) */
  private set(cart: Cart | null): void {
    this.cart.set(cart);
    this.count.set(cart?.lines.length ?? 0);
  }

  private reset(): void {
    this.gen++;
    this.busy.set(false);
    this.count.set(0);
    this.cart.set(null);
    this.open.set(false);
  }

  /** the error of a BFF call; a lost session goes to the login page, as the pages do (course.page.ts:314-319) */
  private err(e: unknown): ApiError {
    const err = apiError(e);
    if (err.code === 'login_required') {
      this.session.user.set(null);
      void this.router.navigateByUrl('/login');
    }
    return err;
  }

  /** APP CoreAlerts.confirm: Cancel / OK (core/services/overlays/alerts.ts:71-101); Escape is Cancel; also the pay page's and the cart page's */
  async confirm(message: string, title?: string): Promise<boolean> {
    await this.settled();
    const [label, content] = this.words(message, title);
    const data = { content, yes: this.i18n.t('cart.ok'), no: this.i18n.t('account.cancel') };
    const yes = await firstValueFrom(this.dialogs.open<boolean>(TUI_CONFIRM, { label, size: 's', data }), { defaultValue: false });
    // its leave gives focus back to the button that opened it: a focus move or navigation after OK sticks only once it has gone
    await this.settled();
    return yes;
  }

  /** APP CoreAlerts.show: one OK button (a string dialog's button reads `data`); also the checkout page's */
  async alert(message: string, title?: string): Promise<void> {
    await this.settled();
    const [label, text] = this.words(message, title);
    return firstValueFrom(this.dialogs.open(text, { label, size: 's', data: this.i18n.t('cart.ok') }), { defaultValue: undefined });
  }

  /**
   * After the last dialog has left. One opened during its leave animation (an answer quicker than 300 ms) takes focus
   * from inside it, and gives it back to that detached button when it closes: focus falls to the body.
   */
  private settled(): Promise<void> {
    return new Promise((done) => whenGone(document.querySelector('tui-modal'), done));
  }

  /**
   * A dialog's [label, text]. tui-modal is named by the h2 holding the label (aria-labelledby=context.id, core
   * portals-modal.mjs:30; TuiDialogComponent draws that h2 with [innerHTML], for TUI_CONFIRM only when the label is set,
   * always for a string: core portals-dialog.mjs:84, :98) and nothing points at the text. So without a title the
   * message is the label and the text is empty (an empty string still draws the alert's OK: taiga-ui-polymorpheus.mjs:107);
   * with one, the message is also in the h2, visually hidden, and is read with the name, as ion-alert reads its message.
   */
  private words(message: string, title?: string): [string, string] {
    const m = this.i18n.t(message);
    return title ? [`${this.i18n.t(title)}<span class="exam-sr-only">. ${m}</span>`, m] : [m, ''];
  }

  /**
   * APP CoreToasts.show(…, 1800) (cart-helper.ts:93-96), also put in the drawer's live region: emptied, then filled
   * 100 ms later as the CDK's LiveAnnouncer does (cdk _a11y-module-chunk.mjs:510-538), so the drawer that opens with it
   * has drawn the region empty and a repeat is spoken again
   */
  toast(key: string): void {
    const text = this.i18n.t(key);
    this.toasts.open(text, { autoClose: 1800 }).subscribe();
    this.said.set('');
    setTimeout(() => this.said.set(text), 100);
  }

  private url(path: string): string {
    return `/api/cart${path}?lang=${this.i18n.lang()}`;
  }
}
