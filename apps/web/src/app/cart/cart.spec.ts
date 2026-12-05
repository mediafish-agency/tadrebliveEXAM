import { describe, expect, it } from 'vitest';
import type { ApiError } from '../core/api';
import { type Added, addErrorKey, addedToastKey, afterAddError, checkoutFailure, methodIcon, monthsKey, paidKeys, typeOf } from './cart';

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
