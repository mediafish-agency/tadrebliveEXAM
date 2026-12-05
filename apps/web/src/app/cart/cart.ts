import type { ApiError } from '../core/api';

/** GET /api/cart (apps/api/src/cart/cart.controller.ts Cart): what the app's drawer and cart page draw */
export interface CartLine {
  id: number;
  item_type: string;
  /** Odoo's English description, as the app shows it (mf_lms_cart cart.py:894-981) */
  description: string;
  quantity: number;
  amount_total: number;
}

export interface Cart {
  id: number;
  state: string;
  locked: boolean;
  amount_untaxed: number;
  amount_tax: number;
  amount_total: number;
  currency: { symbol: string };
  lines: CartLine[];
}

/** GET /api/cart/checkout: a method the web can pay with (the BFF's D6 filter), in Odoo's order (MOB call_process.py:47-81) */
export interface Method {
  id: number;
  name: string;
  method_type: string;
  /** Odoo's sanitized HTML (MOB mf_mobile_app_payment_methods.py:56) */
  instructions: string;
  /** a data: URI, or '' */
  image: string;
}

/** GET /api/cart/checkout: no active cart is {cart: null, methods: []} */
export interface CheckoutView {
  cart: Cart | null;
  methods: Method[];
}

/** POST /api/cart/lines: the Moodle course and the row clicked (APP course-summary.ts:295-321, purchase-options.ts:122-141) */
export interface AddRequest {
  course: number;
  item_type: 'online_subscription' | 'fees_collection' | 'course_bundle';
  /** null: the row without a group */
  group_id?: number | null;
  bundle_id?: number;
}

export interface Added {
  cart: Cart;
  duplicate: boolean;
  quantity_changed: boolean;
  replaced: boolean;
}

/** APP cart-helper.ts addedToastKey (:178-190) */
export const addedToastKey = (r: Added): string =>
  r.replaced ? 'cart.group_replaced_toast' : !r.duplicate ? 'cart.added_toast' : r.quantity_changed ? 'cart.updated_toast' : 'cart.already_in_cart_toast';

/** APP resolveOdooErrorMessage(resp, 'core.cart.adderror_', 'core.cart.could_not_add_item') (odoo-error.ts:37-53): the app's words for Odoo's key */
const ADD_ERRORS: Record<string, string> = {
  cancel_failed: 'cart.adderror_cancel_failed',
  cart_locked: 'cart.adderror_cart_locked',
  invalid_item: 'cart.adderror_invalid_item',
  invalid_payload: 'cart.adderror_invalid_payload',
  invalid_quantity: 'cart.adderror_invalid_quantity',
  item_not_eligible: 'cart.adderror_item_not_eligible',
  mixed_currency: 'cart.adderror_mixed_currency',
};
/** the app says `network` for any call that did not answer (APP cart.ts:842-850) */
const NETWORK = new Set(['network', 'upstream_unavailable', 'upstream_in_doubt']);
export const addErrorKey = (e: ApiError): string =>
  NETWORK.has(e.code) ? 'cart.adderror_network' : (ADD_ERRORS[String(e.details['reason'])] ?? 'cart.could_not_add_item');

/** What the add does after a refused POST: ask to discard the locked cart, say it was paid, go to the login page, or alert. */
export function afterAddError(e: ApiError, discarding: number | undefined): 'confirm' | 'paid' | 'logout' | 'alert' {
  if (e.code === 'login_required') return 'logout';
  const reason = e.details['reason'];
  const cart = e.details['cart_id'];
  // a locked cart other than the one just confirmed (the BFF never names the same one twice): a new confirm
  if (reason === 'payment_in_progress' && typeof cart === 'number' && cart !== discarding) return 'confirm';
  return reason === 'cart_paid' ? 'paid' : 'alert';
}

/** APP result.ts isSuccess, isEnrolmentPending, isEnrolmentFailed (:159-189): [title, message], or null where the app shows no hero */
export function paidKeys(state: string, fulfilment: string): [string, string] | null {
  if (state !== 'paid') return null;
  if (!fulfilment || fulfilment === 'enrolled' || fulfilment === 'not_required') return ['cart.paid_title', 'cart.paid_message'];
  if (fulfilment === 'pending' || fulfilment === 'retrying' || fulfilment === 'partial') return ['cart.enrolment_pending_title', 'cart.enrolment_pending_message'];
  return fulfilment === 'failed' ? ['cart.enrolment_failed_title', 'cart.enrolment_failed_message'] : null;
}

/** APP cart-drawer.ts typeLabelKey and lineIcon (:84-119), with the Taiga icons the course page uses for these cards */
const TYPES: Record<string, [string, string]> = {
  online_subscription: ['cart.itemtype_subscription', '@tui.graduation-cap'],
  course_bundle: ['cart.itemtype_bundle', '@tui.layers'],
  fees_collection: ['cart.itemtype_fees', '@tui.receipt'],
};
/** [label key, icon] of a line's type */
export const typeOf = (t: string): [string, string] => TYPES[t] ?? ['cart.itemtype_unknown', '@tui.book'];

/** APP checkout.ts methodIconName (:136-154), in Taiga's icons; the web lists no other type (cart.controller.ts WEB_RAILS) */
const METHOD_ICONS: Record<string, string> = {
  creditcard: '@tui.credit-card',
  refcode: '@tui.receipt',
  fawry_mwallet: '@tui.smartphone',
  fawry_myfawry: '@tui.qr-code',
  mobilewallet: '@tui.wallet',
};
export const methodIcon = (t: string): string => METHOD_ICONS[t] ?? '@tui.banknote';

/**
 * What the checkout page draws for a refused GET /api/cart/checkout: an empty cart and a missing or finished one are
 * states with a link, as nothing can be retried (course.page.ts:40-45); only the other failures get Try again.
 */
export function checkoutFailure(e: ApiError): 'login' | 'empty' | 'gone' | 'retry' {
  if (e.code === 'login_required') return 'login';
  const reason = e.details['reason'];
  return reason === 'cart_empty' ? 'empty' : reason === 'invalid_cart' ? 'gone' : 'retry';
}

/** APP cart-helper.ts monthsLabel (:122-133): Arabic has a form for 1, 2, 3 to 10, and 11 or more */
export const monthsKey = (n: number): string => (n === 1 ? 'cart.months_one' : n === 2 ? 'cart.months_two' : n <= 10 ? 'cart.months_few' : 'cart.months_many');

/**
 * Runs `fn` once `el` has left the DOM, at most 2 s later. A Taiga overlay plays its leave animation first; until then
 * its focus trap pulls focus back into it, and a modal keeps the page inert (core portals-modal.mjs:69, :75-83).
 */
export function whenGone(el: Element | null, fn: () => void): void {
  const until = performance.now() + 2000;
  const tick = (): void => void (el?.isConnected && performance.now() < until ? requestAnimationFrame(tick) : fn());
  tick();
}

/** focus on the page's h1, where a new page starts */
export function focusPageHeading(): void {
  const h1 = document.querySelector<HTMLElement>('router-outlet + * h1');
  if (!h1) return;
  h1.tabIndex = -1;
  h1.focus();
}
