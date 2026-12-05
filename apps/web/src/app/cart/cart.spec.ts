import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiError } from '../core/api';
import {
  type Added, type Cart, WALLET_PHONE, active, addErrorKey, addedToastKey, afterAddError, checkoutFailure, expiryTone, groupReference, methodIcon,
  monthsKey, paidKeys, payErrorKey, payRoute, payView, poller, resultOf, selectErrorKey, settled, typeOf, walletPhone,
} from './cart';

const err = (code: string, details: Record<string, unknown> = {}): ApiError => ({ key: `errors.${code}`, code, details });

describe('cart helpers', () => {
  it("picks the app's toast for an add", () => {
    const r = (duplicate: boolean, quantity_changed: boolean, replaced: boolean) => ({ duplicate, quantity_changed, replaced }) as Added;
    expect(addedToastKey(r(false, false, true))).toBe('cart.group_replaced_toast');
    expect(addedToastKey(r(false, false, false))).toBe('cart.added_toast');
    expect(addedToastKey(r(true, true, false))).toBe('cart.updated_toast');
    expect(addedToastKey(r(true, false, false))).toBe('cart.already_in_cart_toast');
  });

  it("says a refused add in the app's words, never Odoo's", () => {
    for (const k of ['cancel_failed', 'cart_locked', 'invalid_item', 'invalid_payload', 'invalid_quantity', 'item_not_eligible', 'mixed_currency']) {
      expect(addErrorKey(err('conflict', { reason: k }))).toBe(`cart.adderror_${k}`);
    }
    for (const c of ['network', 'upstream_unavailable', 'upstream_in_doubt']) expect(addErrorKey(err(c))).toBe('cart.adderror_network');
    expect(addErrorKey(err('upstream_error', { reason: 'server_error' }))).toBe('cart.could_not_add_item');
    expect(addErrorKey(err('not_found'))).toBe('cart.could_not_add_item');
  });

  it('asks to discard a locked cart once per cart, says paid, and leaves on a lost session', () => {
    expect(afterAddError(err('conflict', { reason: 'payment_in_progress', cart_id: 41 }), undefined)).toBe('confirm');
    // a newer locked cart than the one confirmed: a new confirm; the same one again would loop: an alert
    expect(afterAddError(err('conflict', { reason: 'payment_in_progress', cart_id: 42 }), 41)).toBe('confirm');
    expect(afterAddError(err('conflict', { reason: 'payment_in_progress', cart_id: 41 }), 41)).toBe('alert');
    expect(afterAddError(err('conflict', { reason: 'payment_in_progress' }), undefined)).toBe('alert');
    expect(afterAddError(err('conflict', { reason: 'cart_paid', state: 'paid' }), 41)).toBe('paid');
    expect(afterAddError(err('login_required'), undefined)).toBe('logout');
    expect(afterAddError(err('upstream_in_doubt'), 41)).toBe('alert');
  });

  it("words a paid cart as the app's result page", () => {
    for (const f of ['', 'enrolled', 'not_required']) expect(paidKeys('paid', f)).toEqual(['cart.paid_title', 'cart.paid_message']);
    for (const f of ['pending', 'retrying', 'partial']) expect(paidKeys('paid', f)).toEqual(['cart.enrolment_pending_title', 'cart.enrolment_pending_message']);
    expect(paidKeys('paid', 'failed')).toEqual(['cart.enrolment_failed_title', 'cart.enrolment_failed_message']);
    expect(paidKeys('refunded', '')).toBeNull();
    expect(paidKeys('paid', 'something_new')).toBeNull();
  });

  it("names the months of a renewal line in the app's four forms", () => {
    expect([1, 2, 3, 10, 11, 12].map(monthsKey)).toEqual(['cart.months_one', 'cart.months_two', 'cart.months_few', 'cart.months_few', 'cart.months_many', 'cart.months_many']);
  });

  it('labels and draws each line type, and an unknown one', () => {
    expect(typeOf('online_subscription')).toEqual(['cart.itemtype_subscription', '@tui.graduation-cap']);
    expect(typeOf('course_bundle')).toEqual(['cart.itemtype_bundle', '@tui.layers']);
    expect(typeOf('fees_collection')).toEqual(['cart.itemtype_fees', '@tui.receipt']);
    expect(typeOf('activation_code')).toEqual(['cart.itemtype_unknown', '@tui.book']);
  });

  it('draws a refused checkout as a state with a link, an error with Try again, or nothing on a lost session', () => {
    expect(checkoutFailure(err('login_required'))).toBe('login');
    expect(checkoutFailure(err('conflict', { reason: 'cart_empty' }))).toBe('empty');
    expect(checkoutFailure(err('conflict', { reason: 'invalid_cart' }))).toBe('gone');
    expect(checkoutFailure(err('conflict', { reason: 'invalid_user' }))).toBe('retry');
    expect(checkoutFailure(err('upstream_unavailable'))).toBe('retry');
    expect(checkoutFailure(err('network'))).toBe('retry');
  });

  it("draws each web rail with the app's icon, and anything else as money", () => {
    expect(['creditcard', 'refcode', 'fawry_mwallet', 'fawry_myfawry', 'mobilewallet', 'future_rail', ''].map(methodIcon)).toEqual([
      '@tui.credit-card', '@tui.receipt', '@tui.smartphone', '@tui.qr-code', '@tui.wallet', '@tui.banknote', '@tui.banknote',
    ]);
  });
});

describe('pay helpers', () => {
  it("says a refused select in the app's words", () => {
    expect(selectErrorKey(err('conflict', { reason: 'cart_locked', state: 'payment_pending' }))).toBe('cart.locked_pending_message');
    expect(selectErrorKey(err('conflict', { reason: 'cart_locked', state: 'ready_for_payment' }))).toBe('cart.locked_ready_message');
    expect(selectErrorKey(err('conflict', { reason: 'invalid_cart' }))).toBe('cart.no_active_cart');
    // Odoo's own cart_locked, after the BFF's re-read: the list's reload shows the banner
    expect(selectErrorKey(err('conflict', { reason: 'cart_locked' }))).toBe('cart.could_not_save_method');
    expect(selectErrorKey(err('conflict', { reason: 'invalid_payment_method' }))).toBe('cart.could_not_save_method');
    expect(selectErrorKey(err('network'))).toBe('cart.could_not_save_method');
  });

  it("says a refused init in the app's words, never Odoo's, or leaves it to the re-read cart", () => {
    for (const k of ['already_subscribed', 'invalid_quantity', 'open_ended_subscription', 'price_changed', 'subscription_suspended']) {
      expect(payErrorKey(err('conflict', { reason: k }))).toBe(`cart.payerror_${k}`);
    }
    expect(payErrorKey(err('conflict', { reason: 'device_mismatch' }))).toBe('common.deviceerror_device_mismatch');
    expect(payErrorKey(err('conflict', { reason: 'device_binding_required' }))).toBe('common.deviceerror_device_binding_required');
    expect(payErrorKey(err('conflict', { reason: 'payment_in_progress', cart_id: 42 }))).toBeNull();
    expect(payErrorKey(err('conflict', { reason: 'cannot_resume' }))).toBeNull();
    for (const e of [
      err('upstream_error', { reason: 'provider_error' }), err('conflict', { reason: 'provider_error' }), err('conflict', { reason: 'invalid_payment_method' }),
      err('conflict', { reason: 'device_emulator_blocked' }), err('upstream_in_doubt'), err('network'),
    ]) expect(payErrorKey(e)).toBe('cart.pay_card_failed');
  });

  it("says a refused P4 init in the page's words: R4's banner, the app's refcode words, R3's wait, else failed or unexpected", () => {
    for (const k of ['insufficient_balance', 'no_wallet']) expect(payErrorKey(err('conflict', { reason: k }), 'cart.wallet_failed')).toBe('cart.insufficient_balance');
    expect(payErrorKey(err('upstream_error', { reason: 'refcode_redirect' }), 'cart.refcode_failed')).toBe('cart.refcode_not_supported_here');
    for (const [failed, unexpected] of [['cart.refcode_failed', 'cart.refcode_unexpected_response'], ['cart.wallet_failed', 'cart.wallet_unexpected_response']]) {
      // the BFF's wrong-shape answer is the app's unknown status; Odoo's unkeyed 500 is a refusal
      expect(payErrorKey(err('upstream_error', { reason: 'unexpected_answer' }), failed, unexpected)).toBe(unexpected);
      for (const e of [err('upstream_error'), err('upstream_error', { reason: 'provider_error' }), err('conflict', { reason: 'invalid_payment_method' })]) {
        expect(payErrorKey(e, failed, unexpected)).toBe(failed);
      }
    }
    // mwallet and myFawry pass no `unexpected`: their failure words serve both
    expect(payErrorKey(err('upstream_error', { reason: 'unexpected_answer' }), 'cart.mwallet_failed')).toBe('cart.mwallet_failed');
    expect(payErrorKey(err('too_many_attempts', { retry_after: 900 }), 'cart.mwallet_failed')).toBe('errors.too_many_attempts');
    // Nest's throttler: a 429 with no body (core/api.ts apiError)
    expect(payErrorKey(err('too_many_attempts'))).toBe('cart.pay_card_failed');
    expect(payErrorKey(err('too_many_attempts'), 'cart.mwallet_failed')).toBe('cart.mwallet_failed');
    expect(payErrorKey(err('conflict', { reason: 'payment_in_progress', cart_id: 42 }), 'cart.mwallet_failed')).toBeNull();
  });

  it("draws each cart state as the app's result page", () => {
    const hero = (title: string, message: string, icon: string, tone: string, paid: boolean, retry: boolean) => ({ title, message, icon, tone, paid, retry });
    for (const f of ['', 'enrolled', 'not_required']) {
      expect(resultOf('paid', f)).toEqual(hero('cart.paid_title', 'cart.paid_message', '@tui.circle-check', 'positive', true, false));
    }
    for (const f of ['pending', 'retrying', 'partial']) {
      expect(resultOf('paid', f)).toEqual(hero('cart.enrolment_pending_title', 'cart.enrolment_pending_message', '@tui.clock', 'warning', true, false));
    }
    expect(resultOf('paid', 'failed')).toEqual(hero('cart.enrolment_failed_title', 'cart.enrolment_failed_message', '@tui.circle-x', 'warning', true, false));
    // an unpaid cart's fulfilment is never read: Odoo sends 'pending' (MOB cart.py:153-166), an older Odoo '' (the BFF's catch)
    for (const f of ['', 'pending']) {
      expect(resultOf('cancelled', f)).toEqual(hero('cart.cancelled_title', 'cart.failed_message', '@tui.circle-x', 'negative', false, true));
      expect(resultOf('failed', f)).toEqual(hero('cart.failed_title', 'cart.failed_message', '@tui.circle-x', 'negative', false, true));
      for (const s of ['payment_pending', 'ready_for_payment']) {
        expect(resultOf(s, f)).toEqual(hero('cart.pending_title', 'cart.pending_message', '@tui.clock', 'warning', false, false));
      }
      for (const s of ['draft', 'refunded', 'cancel_confirmed']) expect(resultOf(s, f)).toBeNull();
    }
    expect(resultOf('paid', 'something_new')).toBeNull();
  });

  it('routes only the rails that have a web pay page', () => {
    expect(['creditcard', 'refcode', 'fawry_mwallet', 'fawry_myfawry', 'mobilewallet'].map(payRoute)).toEqual([
      '/cart/pay/card', '/cart/pay/refcode', '/cart/pay/mwallet', '/cart/pay/myfawry', '/cart/pay/wallet',
    ]);
    for (const t of ['tadrebwallet', 'paymob_applepay', '']) expect(payRoute(t), t).toBeNull();
  });

  it('tells the active states (the summary, the pin) from the settled ones (the poll)', () => {
    const states = ['draft', 'ready_for_payment', 'payment_pending', 'paid', 'failed', 'cancelled', 'cancel_confirmed', 'refunded'];
    expect(states.filter(active)).toEqual(['draft', 'ready_for_payment', 'payment_pending']);
    expect(states.filter(settled)).toEqual(['paid', 'failed', 'cancelled']);
  });

  it("groups a reference as the app's voucher: threes from the right, a short lead folded in", () => {
    expect(groupReference('9661674707')).toBe('9661 674 707');
    expect(groupReference('123456')).toBe('123456');
    expect(groupReference('1234567')).toBe('1234 567');
    expect(groupReference('123456789')).toBe('123 456 789');
    expect(groupReference('FWR-12345678')).toBe('FWR12 345 678');
    expect(groupReference('')).toBe('');
  });

  it('keeps 11 Latin digits of a typed or pasted wallet number, and accepts only 01 and 9 digits', () => {
    expect(walletPhone('٠١٠١٢٣٤٥٦٧٨')).toBe('01012345678');
    expect(walletPhone('010 1234 5678')).toBe('01012345678');
    expect(walletPhone('010-1234-5678x')).toBe('01012345678');
    expect(walletPhone('010123456789')).toBe('01012345678');
    expect(walletPhone('01a')).toBe('01');
    expect(['01012345678', '0101234567', '010123456789', '11012345678', '+201012345678', '٠١٠١٢٣٤٥٦٧٨'].filter((p) => WALLET_PHONE.test(p))).toEqual(['01012345678']);
  });

  it("tones the reference's expiry chip as the app: expired at 0, soon within 6 hours", () => {
    expect([-60, 0, 1, 21_600, 21_601].map(expiryTone)).toEqual(['expired', 'expired', 'soon', 'soon', 'ok']);
  });

  it("picks the pay page's view from the cart and the ?methodId=", () => {
    const c = (state: string, payment_method_id: number | false) => ({ state, payment_method_id }) as Cart;
    expect(payView(null, '1')).toBe('none');
    for (const m of [undefined, '', 'abc', '0', '-1', '1.5']) expect(payView(c('draft', 1), m), String(m)).toBe('none');
    expect(payView(c('draft', 2), '1')).toBe('ready');
    expect(payView(c('payment_pending', 1), '1')).toBe('wait');
    expect(payView(c('payment_pending', 2), '1')).toBe('other');
    expect(payView(c('payment_pending', false), '1')).toBe('other');
    expect(payView(c('ready_for_payment', 1), '1')).toBe('ready');
    expect(payView(c('ready_for_payment', 2), '1')).toBe('other');
  });
});

describe('poller', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it('polls 5 s after start(), then 5 s after each answer', async () => {
    const poll = vi.fn(async () => false);
    const p = poller(poll, vi.fn());
    p.start();
    expect(poll).not.toHaveBeenCalled();
    await wait(4999);
    expect(poll).not.toHaveBeenCalled();
    await wait(1);
    expect(poll).toHaveBeenCalledTimes(1);
    await wait(5000);
    expect(poll).toHaveBeenCalledTimes(2);
    p.stop();
  });

  it('polls exactly 360 times in 30 minutes, the last at 1800 s, then says late once and stops', async () => {
    const t0 = Date.now();
    const at: number[] = [];
    const poll = vi.fn(async () => (at.push(Date.now() - t0), false));
    const late = vi.fn();
    poller(poll, late).start();
    await wait(30 * 60_000);
    expect(poll).toHaveBeenCalledTimes(360);
    expect([at[0], at.at(-1)]).toEqual([5000, 1_800_000]);
    expect(late).toHaveBeenCalledTimes(1);
    await wait(60 * 60_000);
    expect([poll.mock.calls.length, late.mock.calls.length, vi.getTimerCount()]).toEqual([360, 1, 0]);
  });

  it('the 30 minutes are clock time, not 360 polls: a tab whose timers lagged says late after its next answer', async () => {
    const poll = vi.fn(async () => false);
    const late = vi.fn();
    poller(poll, late).start();
    vi.setSystemTime(Date.now() + 31 * 60_000); // the clock ran on while a hidden tab's timers waited (departure 4)
    await wait(5000);
    expect([poll.mock.calls.length, late.mock.calls.length, vi.getTimerCount()]).toEqual([1, 1, 0]);
  });

  it('now() after start() polls at once, and the next comes 5 s after its answer', async () => {
    const poll = vi.fn(async () => false);
    const p = poller(poll, vi.fn());
    p.start();
    p.now();
    expect(poll).toHaveBeenCalledTimes(1);
    await wait(5000);
    expect(poll).toHaveBeenCalledTimes(2);
    p.stop();
  });

  it('never sends two at once: a slow answer delays the next, and now() meanwhile sends nothing', async () => {
    let open = 0;
    let most = 0;
    const poll = vi.fn(() => {
      most = Math.max(most, ++open);
      return new Promise<boolean>((done) => setTimeout(() => (open--, done(false)), 8000));
    });
    const p = poller(poll, vi.fn());
    p.start();
    await wait(5000);
    expect(poll).toHaveBeenCalledTimes(1);
    p.now();
    expect(poll).toHaveBeenCalledTimes(1);
    await wait(8000 + 4999); // the answer at 13 s, the next poll at 18 s
    expect(poll).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(poll).toHaveBeenCalledTimes(2);
    expect(most).toBe(1);
    p.stop();
  });

  it('after late(), now() polls once and schedules nothing; start() begins a new wait', async () => {
    const poll = vi.fn(async () => false);
    const late = vi.fn();
    const p = poller(poll, late);
    p.start();
    await wait(30 * 60_000);
    expect(late).toHaveBeenCalledTimes(1);
    p.now();
    await wait(60_000);
    expect(poll).toHaveBeenCalledTimes(361);
    p.start();
    await wait(10_000);
    expect(poll).toHaveBeenCalledTimes(363);
    p.stop();
  });

  it('stops when poll() says done', async () => {
    const poll = vi.fn(async () => true);
    const p = poller(poll, vi.fn());
    p.start();
    await wait(60_000);
    p.now();
    expect(poll).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stop() is final: no poll and no timer after it, even from a poll in flight', async () => {
    let answer!: (done: boolean) => void;
    const poll = vi.fn(() => new Promise<boolean>((done) => (answer = done)));
    const p = poller(poll, vi.fn());
    p.start();
    await wait(5000);
    p.stop();
    answer(false);
    await wait(0);
    expect(vi.getTimerCount()).toBe(0);
    p.start();
    p.now();
    await wait(60_000);
    expect(poll).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('counts a rejected poll() as not done', async () => {
    const poll = vi.fn(async (): Promise<boolean> => {
      throw new Error('lost');
    });
    const late = vi.fn();
    const p = poller(poll, late);
    p.start();
    await wait(10_000);
    expect(poll).toHaveBeenCalledTimes(2);
    expect(late).not.toHaveBeenCalled();
    p.stop();
  });
});
