import type { ApiError } from '../core/api';
import { toLatinDigits } from '../core/digits';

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
  /** the stored pick; false: none yet */
  payment_method_id: number | false;
  payment_method_type: string;
  card_entry_mode: string;
  fulfilment_state: string;
  /** '' until Fawry gives one */
  fawry_reference: string;
  /** the BFF's onWeb on the stored method: Continue checkout only when true (p2-plan.md, P3 item 2) */
  web_resumable: boolean;
}

/** POST /api/cart/:cart/pay: the BFF's INIT answer for the picked method's type (any other answer is a 502) */
export type PayStart =
  | { status: 'redirect'; redirect_url: string; cart: Cart }
  | { status: 'awaiting_offline_payment'; reference_number: string; expiry_ms: number | null; cart: Cart }
  | { status: 'awaiting_wallet_approval'; cart: Cart }
  | { status: 'awaiting_wallet_scan'; wallet_qr: string; cart: Cart }
  | { status: 'awaiting_myfawry'; deep_link: string; qr: string; cart: Cart }
  | { status: 'paid'; cart: Cart };
/** the Fawry wallet's fields (APP cart.ts initPayment :636-668) */
export interface PayExtra { wallet_subtype?: 'r2p' | 'qr'; wallet_phone?: string }

/** GET /api/cart/wallet: get_wallet_summary's balance (the BFF's Wallet drops the account number) */
export interface Wallet { balance: number; currency_symbol: string }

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

/** the result page's hero: `paid` shows the amount and Go to my courses, `retry` shows Try again */
export interface ResultHero {
  title: string;
  message: string;
  icon: string;
  tone: 'positive' | 'warning' | 'negative';
  paid: boolean;
  retry: boolean;
}

/** the medallion of each paid title (APP result.html :13-104) */
const PAID_ICONS: Record<string, [string, ResultHero['tone']]> = {
  'cart.paid_title': ['@tui.circle-check', 'positive'],
  'cart.enrolment_pending_title': ['@tui.clock', 'warning'],
  'cart.enrolment_failed_title': ['@tui.circle-x', 'warning'],
};
/** APP result.ts getters (:111-207) and result.html (:13-104); null where the app shows no hero. Never Odoo's
 *  last_status_message (F2): a failure always says failed_message. */
export function resultOf(state: string, fulfilment: string): ResultHero | null {
  const k = paidKeys(state, fulfilment);
  if (k) {
    const [icon, tone] = PAID_ICONS[k[0]]!;
    return { title: k[0], message: k[1], icon, tone, paid: true, retry: false };
  }
  if (state === 'cancelled' || state === 'failed') {
    const title = state === 'cancelled' ? 'cart.cancelled_title' : 'cart.failed_title';
    return { title, message: 'cart.failed_message', icon: '@tui.circle-x', tone: 'negative', paid: false, retry: true };
  }
  if (state === 'payment_pending' || state === 'ready_for_payment') {
    return { title: 'cart.pending_title', message: 'cart.pending_message', icon: '@tui.clock', tone: 'warning', paid: false, retry: false };
  }
  return null;
}

/** APP payment-source.ts payRouteForMethodType (:621-642), with the rails that have a web pay page (F5(ii): no tadrebwallet) */
const PAY_ROUTES: Record<string, string> = {
  creditcard: '/cart/pay/card',
  refcode: '/cart/pay/refcode',
  fawry_mwallet: '/cart/pay/mwallet',
  fawry_myfawry: '/cart/pay/myfawry',
  mobilewallet: '/cart/pay/wallet',
};
export const payRoute = (t: string): string | null => PAY_ROUTES[t] ?? null;

/** the summary's states (cart handler :488): a cart in any other state is no longer the student's active one */
export const active = (state: string): boolean => state === 'draft' || state === 'ready_for_payment' || state === 'payment_pending';
/** the poll's end (APP payment-source.ts pollSourceOutcome :345-350); cancel_confirmed and refunded are neither this nor active */
export const settled = (state: string): boolean => state === 'paid' || state === 'failed' || state === 'cancelled';

/** the pay page's branch after a successful read (APP pay-card.ts ngOnInit :125-152): no cart or no valid methodId:
 *  none (P2 item 3); a locked cart with another method: other (gate d's web side) */
export function payView(c: Cart | null, methodId: string | undefined): 'none' | 'other' | 'wait' | 'ready' {
  const id = Number(methodId ?? 0);
  if (!c || !Number.isInteger(id) || id <= 0) return 'none';
  const locked = c.state === 'payment_pending' || c.state === 'ready_for_payment';
  if (locked && c.payment_method_id !== id) return 'other';
  return c.state === 'payment_pending' ? 'wait' : 'ready';
}

/** a refused PUT /api/cart/:cart/method (p2-plan.md, P3 item 4): a cart_locked without a state is Odoo's own refusal
 *  when the cart left draft after the re-read; the list's reload then shows the banner */
export function selectErrorKey(e: ApiError): string {
  const reason = e.details['reason'];
  const state = e.details['state'];
  if (reason === 'cart_locked' && state === 'payment_pending') return 'cart.locked_pending_message';
  if (reason === 'cart_locked' && state === 'ready_for_payment') return 'cart.locked_ready_message';
  return reason === 'invalid_cart' ? 'cart.no_active_cart' : 'cart.could_not_save_method';
}

/** APP payment-source.ts messageFor (:580-605) without Odoo's text: the app's device words, then its payerror_* words.
 *  device_emulator_blocked is left out: Odoo never flags a browser. */
const PAY_ERRORS: Record<string, string> = {
  device_mismatch: 'common.deviceerror_device_mismatch',
  device_binding_required: 'common.deviceerror_device_binding_required',
  already_subscribed: 'cart.payerror_already_subscribed',
  invalid_quantity: 'cart.payerror_invalid_quantity',
  open_ended_subscription: 'cart.payerror_open_ended_subscription',
  price_changed: 'cart.payerror_price_changed',
  subscription_suspended: 'cart.payerror_subscription_suspended',
  // R4: the wallet page's banner (APP pay-wallet-confirm.html :45-54); no_wallet is a zero balance
  insufficient_balance: 'cart.insufficient_balance',
  no_wallet: 'cart.insufficient_balance',
  // a refcode provider in express mode answered a hosted page (APP pay-refcode.ts :154-157)
  refcode_redirect: 'cart.refcode_not_supported_here',
};
/**
 * a refused init; null: the re-read cart tells it (another payment, or this one). `unexpected`: the BFF's wrong-shape
 * answer, the app's unknown status; `failed`: any other refusal, as the app's messageFor fallback (a reasonless 502 too)
 */
export function payErrorKey(e: ApiError, failed = 'cart.pay_card_failed', unexpected = failed): string | null {
  const r = String(e.details['reason'] ?? '');
  if (r === 'payment_in_progress' || r === 'cannot_resume') return null;
  // R3 always sends its wait, and the page passes errorParams(e); the per-IP throttler's 429 has none: `failed`, as P3
  if (e.code === 'too_many_attempts' && e.details['retry_after'] !== undefined) return e.key;
  return PAY_ERRORS[r] ?? (r === 'unexpected_answer' ? unexpected : failed);
}

/** APP pay-refcode.ts groupReference (:173-191), joined: threes from the right, a 1-2 character lead folded into the next */
export function groupReference(ref: string): string {
  const clean = ref.replace(/[^a-zA-Z0-9]/g, '');
  if (clean.length <= 6) return clean;
  const groups: string[] = [];
  for (let end = clean.length; end > 0; end -= 3) groups.unshift(clean.slice(Math.max(0, end - 3), end));
  if (groups[0]!.length < 3) groups.splice(0, 2, groups[0]! + groups[1]!);
  return groups.join(' ');
}

/** APP pay-mwallet.ts onPhoneInput (:169-171), with Arabic-Indic digits read as Latin; the slice is the only length cap */
export const walletPhone = (raw: string): string => toLatinDigits(raw).replace(/\D/g, '').slice(0, 11);
/** APP pay-mwallet.ts validPhone (:173-175) */
export const WALLET_PHONE = /^01\d{9}$/;

/** APP pay-refcode.ts updateExpiryCountdown (:240-251): the chip's tone, `soon` from 6 hours (EXPIRY_SOON_SECONDS :88) */
export const expiryTone = (secondsLeft: number): 'expired' | 'soon' | 'ok' =>
  secondsLeft <= 0 ? 'expired' : secondsLeft <= 6 * 3600 ? 'soon' : 'ok';

/**
 * The app's 5 s and 360 polls (APP pay-card.ts :55-56, startPolling :605-622), on clock time. start() polls 5 s later,
 * as the app's first setInterval tick, then 5 s after each answer, never two at once, until poll() says done. The
 * 30 minutes are clock time: hidden tabs slow timers to once a minute or less. The deadline is checked before each new
 * timer, so a wait has at most 360 timed polls, from 5 s to 1800 s (`>`: with `>=` it would be 359). now() polls at once
 * (focus, visibility, Refresh); those are extra, as the app's IAB_LOAD_STOP and IAB_EXIT polls (:579, :586). After
 * late(), now() still polls once without rescheduling. stop() is final: no start() after a page has gone polls again.
 */
export function poller(poll: () => Promise<boolean>, late: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let until = 0;
  let busy = false;
  let gone = false;
  let state: 'off' | 'on' | 'late' = 'off';
  const run = async (): Promise<void> => {
    if (busy || state === 'off') return;
    clearTimeout(timer);
    busy = true;
    const done = await poll().catch(() => false);
    busy = false;
    if (done) state = 'off';
    else if (state !== 'on') return;
    else if (Date.now() + 5000 > until) { state = 'late'; late(); }
    else timer = setTimeout(() => void run(), 5000);
  };
  return {
    start: (): void => {
      if (gone) return;
      state = 'on';
      until = Date.now() + 30 * 60_000;
      clearTimeout(timer);
      timer = setTimeout(() => void run(), 5000);
    },
    now: (): void => void run(),
    stop: (): void => { gone = true; state = 'off'; clearTimeout(timer); },
  };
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
