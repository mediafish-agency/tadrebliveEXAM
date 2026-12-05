/**
 * The cart (P1), the app's cart badge, drawer and cart page (APP core/features/cart) over Odoo's mf_lms_cart calls,
 * for the session's student only: every call carries the session's moodle_user_id, and Odoo checks that a cart id or
 * line id from the browser belongs to that student (mf_lms_cart_call_handler.py _cart_lookup :762-781, :336-338). Nothing
 * is kept here: every answer is Odoo's of the moment.
 *
 * The add copies MfCartHelper.addToCart (APP cart-helper.ts:62-101) on the server, because the locked-cart check guards
 * money: add_cart_line without cart_id creates a draft, and that cancels a payment_pending cart without asking the
 * provider (mf_mobile_app_cart cart.py:274-293), so a live Fawry reference stays payable. Only the student's
 * confirmation is in the browser: the first POST on a locked cart answers payment_in_progress with its id, the second
 * names it in `discard`.
 * The browser names a Moodle course and the row it clicked; the Odoo ids come from a fresh get_course_subscription_info,
 * which also proves the row was offered to this student. Chosen courses only (03-architecture.md:218). Lines the app
 * added for other courses are shown and payable (D7).
 *
 * D6 is enforced here, not in the browser. Checkout lists only `onWeb` methods. Select refuses any other method and
 * any cart that is not a draft. Init re-reads `checkout_cart` the same way, always sends the method, and refuses a locked
 * cart whose stored method differs, as read just before init: Odoo's init falls back to the cart's stored method, which
 * the app may have set, and writes the requested method before it resumes (mf_lms_cart_payment_call_handler.py
 * :174-191). A payment the app starts after that read is not seen (one Odoo round trip; Odoo has no conditional init).
 * Init passes only `status: 'redirect'` with a checked URL. Start over and Cancel payment send `cancel_cart_payment` only.
 */
import { randomUUID } from 'node:crypto';
import { Body, Controller, Delete, Get, HttpCode, HttpException, Logger, Module, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { env, isProd } from '../config/env.js';
import { apiError } from '../core/http/errors.js';
import { ZodPipe } from '../core/http/zod.pipe.js';
import type { Lang } from '../identity/identity.service.js';
import { CategoryId, LearnQuery, Subscription } from '../learn/learn.controller.js';
import { type OdooCallName, OdooClient, OdooTransportError } from '../odoo/odoo-client.js';
import { CurrentSession, LoggedInGuard } from '../session/session.guard.js';
import type { ExamSession } from '../session/session.service.js';

const Id = z.number().int().positive().max(2 ** 31 - 1);
/** strict: a browser-sent moodle_user_id, course_id, cart_id or quantity is a 422 */
const AddBody = z.strictObject({
  /** the MOODLE course id */
  course: Id,
  item_type: z.enum(['online_subscription', 'fees_collection', 'course_bundle']),
  /** null or absent: the row without a group */
  group_id: Id.nullable().optional(),
  bundle_id: Id.optional(),
  /** the locked cart the student confirmed discarding (the cart_id of payment_in_progress) */
  discard: Id.optional(),
});
type AddBody = z.infer<typeof AddBody>;

/** get_cart_summary (mf_lms_cart_call_handler.py:490-540): no cart, no `locked` */
const Summary = z.object({ has_active_cart: z.boolean(), cart_id: z.union([z.number(), z.literal(false)]), item_count: z.number(), locked: z.boolean().optional() });
/** _cart_serialize (mf_lms_cart_call_handler.py:786-849), what the app's drawer, cart page and result page draw (APP
 *  cart-drawer.html, cart-summary.html, result.html). The payment fields default when an older Odoo lacks them: a cart
 *  never 502s for them, and web_resumable is then false (fail closed). */
const Cart = z.object({
  id: z.number(),
  state: z.string(),
  locked: z.boolean(),
  amount_untaxed: z.number(),
  amount_tax: z.number(),
  amount_total: z.number(),
  currency: z.object({ symbol: z.string() }),
  lines: z.array(z.object({ id: z.number(), item_type: z.string(), description: z.string(), quantity: z.number(), amount_total: z.number() })),
  payment_method_id: z.union([z.number(), z.literal(false)]).catch(false),
  payment_method_type: z.string().catch(''),
  card_entry_mode: z.string().catch(''),
  fulfilment_state: z.string().catch(''),
  fawry_reference: z.string().catch(''),
}).transform((c) => ({ ...c, web_resumable: onWeb({ method_type: c.payment_method_type, card_entry_mode: c.card_entry_mode }) }));
const CartReply = z.object({ cart: Cart });
/** the browser opens it: http(s) only, https in production (Odoo checks only that it starts with http, mf_payment_fawry
 *  payment_transaction.py:585-591); with PAY_HOSTS set, only those exact hosts. Exported for guards.spec.ts. */
export const payUrlOk = (u: string, prod = isProd(), hosts = env().PAY_HOSTS?.split(',').map((h) => h.trim()).filter(Boolean)): boolean =>
  URL.canParse(u) && (prod ? /^https:\/\//i : /^https?:\/\//i).test(u) && (!hosts?.length || hosts.includes(new URL(u).host));
/** init_cart_payment for a hosted card: {status:'redirect', redirect_url, transaction_id, cart} (payable_rail.py:340-345).
 *  Any other status, such as the redirect_3ds of the app's native card resumed in a race (mf_lms_cart_payment_call_handler.py
 *  :675-687), is a 502: no URL reaches the browser. P4 widens it rail by rail. */
const Init = z.object({ status: z.literal('redirect'), redirect_url: z.string().refine((u) => payUrlOk(u)), cart: Cart });
/** add_cart_line (mf_lms_cart_call_handler.py:240-250); the app reads replaced and quantity_changed as absent on older backends (APP cart.ts:185-196) */
const Added = z.object({ cart: Cart, duplicate: z.boolean(), quantity_changed: z.boolean().catch(false), replaced: z.boolean().catch(false) });
/** get_cart and cancel_cart_payment (mf_lms_cart_payment_call_handler.py:410-545): what decides a discard */
const Settled = z.object({ cart: z.object({ state: z.string(), fulfilment_state: z.string().catch('') }) });
type Settled = z.infer<typeof Settled>['cart'];
/** get_course_subscription_info with the Odoo course id (mf_course_subscription_call_handler.py:119-123, 542, 553) */
const Info = Subscription.extend({ enable_online_subscriptions: z.boolean(), course: z.object({ id: z.number().int().positive() }) });
/** _mf_serialize_payment_method (MOB call_process.py:61-81); its code and sequence are not needed (Odoo already sorts, :47-59) */
const Method = z.object({
  id: z.number(), name: z.string(), method_type: z.string(), card_entry_mode: z.string(), instructions: z.string(),
  // Odoo sends image_data_uri(...) or '' (:77); anything else (a URL one day) is dropped, not fetched
  image: z.string().transform((v) => (/^data:image\/[\w+.-]+;base64,/.test(v) ? v : '')),
});
/** checkout_cart (mf_lms_cart_call_handler.py:351-397) */
const Checkout = z.object({ cart: Cart, available_payment_methods: z.array(Method) });
/** strict: a browser-sent cart_id, moodle_user_id or payment_method_id key is a 422 */
const MethodBody = z.strictObject({ method: Id });

/** D6: never a card number (native = a Fawry server_side card, call_process.py:116-134). A rail is listed only once its web
 *  pay page exists (F5(ii)): the card in P3; refcode, fawry_mwallet, fawry_myfawry and mobilewallet in P4; Apple Pay in P7 */
const WEB_RAILS = new Set(['creditcard']);
const onWeb = (m: { method_type: string; card_entry_mode: string }) =>
  WEB_RAILS.has(m.method_type) && (m.method_type !== 'creditcard' || m.card_entry_mode === 'hosted');

/**
 * The add_cart_line fields of a row get_course_subscription_info offers this student (APP course-summary.ts:295-321,
 * purchase-options.ts:122-141), refused here when Odoo is certain to refuse it, so no payment is cancelled for it.
 */
function lineOf(i: z.infer<typeof Info>, b: AddBody) {
  const g = b.group_id ?? null;
  const has = (rows: { group_id: number | false }[]) => rows.some((r) => (r.group_id || null) === g);
  const ok = b.item_type === 'course_bundle'
    // a bundle without a published price is refused (mf_lms_cart cart.py:930-931); purchaseOf hides it too
    ? i.show_course_bundles && i.course_bundles.some((x) => x.id === b.bundle_id && x.discount_amount_total > 0)
    : b.item_type === 'fees_collection'
      ? i.show_fees_collection && has(i.fees_collection_prices)
      // mf_lms_cart cart.py:878-881
      : i.enable_online_subscriptions && ((g === null && i.show_price && !!i.price) || has(i.available_prices));
  if (!ok) throw apiError(409, 'conflict', { reason: 'invalid_item' });
  // the app sends group_id only when truthy, and a bundle as collection_id alone (APP cart-helper.ts:78-84)
  return b.item_type === 'course_bundle'
    ? { item_type: b.item_type, collection_id: b.bundle_id }
    : { item_type: b.item_type, course_id: i.course.id, ...(g ? { group_id: g } : {}) };
}

/** APP cartStateToPaymentState (payment-source.ts:409-422): the cart's state decides; an unknown one is pending */
const discarded = (st: string) =>
  st === 'paid' || st === 'refunded' ? 'paid' : st === 'cancelled' || st === 'cancel_confirmed' || st === 'failed' ? 'go' : 'pending';

const inProgress = (cartId: number) => apiError(409, 'conflict', { reason: 'payment_in_progress', cart_id: cartId });

/** carts with an init in flight, `${moodleUserId}:${cartId}`, so another student naming this cart cannot block it. Odoo
 *  takes no row lock at init. shortcut: in memory, one BFF process (03-architecture.md:321, D9); move it to a Postgres
 *  advisory lock if the BFF ever runs more than one process. */
const paying = new Set<string>();
/** the cart of this student's init in flight, or 0 */
const payingFor = (user: number | null) => Number([...paying].find((k) => k.startsWith(`${user}:`))?.split(':')[1] ?? 0);

@Controller('api/cart')
@UseGuards(LoggedInGuard)
export class CartController {
  private readonly log = new Logger('cart');

  constructor(
    private readonly catalog: CatalogService,
    private readonly odoo: OdooClient,
  ) {}

  /** the badge (APP cart-badge.html:2 shows it for item_count > 0; no cart is 0) */
  @Get('summary')
  async summary(@CurrentSession() s: ExamSession, @Query(new ZodPipe(LearnQuery)) q: z.infer<typeof LearnQuery>) {
    return { item_count: (await this.call('get_cart_summary', {}, Summary, s, q.lang ?? s.lang)).item_count };
  }

  /** the drawer and the cart page (APP cart-drawer.ts:54-70): the summary's cart, if any */
  @Get()
  async cart(@CurrentSession() s: ExamSession, @Query(new ZodPipe(LearnQuery)) q: z.infer<typeof LearnQuery>) {
    const lang = q.lang ?? s.lang;
    const sum = await this.call('get_cart_summary', {}, Summary, s, lang);
    return sum.has_active_cart && sum.cart_id ? this.call('get_cart', { cart_id: sum.cart_id }, CartReply, s, lang) : { cart: null };
  }

  @Post('lines')
  @HttpCode(200)
  async add(@CurrentSession() s: ExamSession, @Query(new ZodPipe(LearnQuery)) q: z.infer<typeof LearnQuery>, @Body(new ZodPipe(AddBody)) b: AddBody) {
    const lang = q.lang ?? s.lang;
    if (!(await this.catalog.offeredIds()).includes(b.course)) throw apiError(404, 'not_found');
    const [info, sum] = await Promise.all([
      this.call('get_course_subscription_info', { moodle_course_id: b.course }, Info, s, lang),
      this.call('get_cart_summary', {}, Summary, s, lang),
    ]);
    // before any discard: never cancel a payment for a row Odoo would refuse
    const line = lineOf(info, b);
    const cartId = sum.has_active_cart && sum.cart_id ? sum.cart_id : null;
    const locked = cartId && sum.locked ? cartId : null;
    if (b.discard === undefined) {
      if (locked) throw inProgress(locked);
    } else {
      // the confirmed cart is still the locked one: cancel it; else it changed since the confirm: its state decides
      const st = b.discard === locked ? await this.cancel(locked, s, lang) : await this.stateOf(b.discard, s, lang);
      const d = discarded(st.state);
      if (d === 'paid') throw apiError(409, 'conflict', { reason: 'cart_paid', state: st.state, fulfilment_state: st.fulfilment_state });
      // a newer locked cart than the one confirmed: a new confirm
      if (locked && b.discard !== locked) throw inProgress(locked);
      if (d === 'pending') throw apiError(409, 'conflict', { reason: 'cancel_failed' });
    }
    // E2: the draft the summary just saw, so a payment started in between answers cart_locked instead of being cancelled
    const draft = cartId && !sum.locked ? cartId : null;
    return this.call('add_cart_line', { ...line, ...(draft ? { cart_id: draft } : {}) }, Added, s, lang);
  }

  @Delete(':cart/lines/:line')
  remove(
    @CurrentSession() s: ExamSession, @Param('cart', new ZodPipe(CategoryId)) cart: number, @Param('line', new ZodPipe(CategoryId)) line: number,
    @Query(new ZodPipe(LearnQuery)) q: z.infer<typeof LearnQuery>,
  ) {
    return this.call('remove_cart_line', { cart_id: cart, line_id: line }, CartReply, s, q.lang ?? s.lang);
  }

  @Delete(':cart/lines')
  clear(@CurrentSession() s: ExamSession, @Param('cart', new ZodPipe(CategoryId)) cart: number, @Query(new ZodPipe(LearnQuery)) q: z.infer<typeof LearnQuery>) {
    return this.call('clear_cart', { cart_id: cart }, CartReply, s, q.lang ?? s.lang);
  }

  /** the checkout page (APP checkout.ts:60-76), from the summary's cart rather than a snapshot; no cart, no checkout_cart */
  @Get('checkout')
  async checkout(@CurrentSession() s: ExamSession, @Query(new ZodPipe(LearnQuery)) q: z.infer<typeof LearnQuery>) {
    const lang = q.lang ?? s.lang;
    const sum = await this.call('get_cart_summary', {}, Summary, s, lang);
    return sum.has_active_cart && sum.cart_id ? this.methods(sum.cart_id, s, lang) : { cart: null, methods: [] };
  }

  /** APP checkout.ts pick (:95-106): re-read first, so no select is sent for a cart that is not a draft or a method D6 drops */
  @Put(':cart/method')
  async method(
    @CurrentSession() s: ExamSession, @Param('cart', new ZodPipe(CategoryId)) cart: number,
    @Query(new ZodPipe(LearnQuery)) q: z.infer<typeof LearnQuery>, @Body(new ZodPipe(MethodBody)) b: z.infer<typeof MethodBody>,
  ) {
    const lang = q.lang ?? s.lang;
    const c = await this.methods(cart, s, lang);
    // Odoo refuses it too (mf_lms_cart_call_handler.py:424-428), but without the state the web's message needs
    if (c.cart.state !== 'draft') throw apiError(409, 'conflict', { reason: 'cart_locked', state: c.cart.state });
    if (!c.methods.some((m) => m.id === b.method)) throw apiError(409, 'conflict', { reason: 'invalid_payment_method' });
    return this.call('select_payment_method', { cart_id: cart, payment_method_id: b.method }, CartReply, s, lang);
  }

  /** APP pay-card.ts startHostedPayment (:515-550) behind the init gate (p2-plan.md, P3 item 1) */
  @Post(':cart/pay')
  @HttpCode(200)
  async pay(
    @CurrentSession() s: ExamSession, @Param('cart', new ZodPipe(CategoryId)) cart: number,
    @Query(new ZodPipe(LearnQuery)) q: z.infer<typeof LearnQuery>, @Body(new ZodPipe(MethodBody)) b: z.infer<typeof MethodBody>,
  ) {
    const lang = q.lang ?? s.lang;
    const key = `${s.moodleUserId}:${cart}`;
    if (paying.has(key)) throw inProgress(cart);
    paying.add(key);
    try {
      const c = await this.methods(cart, s, lang);
      if (!c.methods.some((m) => m.id === b.method)) throw apiError(409, 'conflict', { reason: 'invalid_payment_method' });
      const locked = c.cart.state === 'payment_pending' || c.cart.state === 'ready_for_payment';
      // the app's payment (a native card, or another rail) stays the app's, except in a race: a payment the app starts
      // after this read is resumed under this method, because init writes it first (handler :190-191, :664)
      if (locked && c.cart.payment_method_id !== b.method) throw inProgress(cart);
      // a new key per init: Odoo's fingerprint is {cart, method, device} (handler :213-235), and a key is never reused after a success
      const r = await this.call('init_cart_payment', { cart_id: cart, payment_method_id: b.method, idempotency_key: randomUUID() }, Init, s, lang);
      // shortcut: logs the host only (the URL is signed) while PAY_HOSTS is unset; set PAY_HOSTS from it after the first live payment
      if (!env().PAY_HOSTS) this.log.log({ msg: 'pay: payment host', host: new URL(r.redirect_url).host });
      return r;
    } finally {
      paying.delete(key);
    }
  }

  /** APP pay-card.ts pollOnce (:625-651). A write now (odoo-client.ts): a lost answer is 503 in doubt, which the web reads as pending */
  @Post(':cart/poll')
  @HttpCode(200)
  poll(@CurrentSession() s: ExamSession, @Param('cart', new ZodPipe(CategoryId)) cart: number, @Query(new ZodPipe(LearnQuery)) q: z.infer<typeof LearnQuery>) {
    return this.call('poll_cart_payment', { cart_id: cart }, CartReply, s, q.lang ?? s.lang);
  }

  /** Cancel payment and Start over: cancel_cart_payment only, never create_cart (p2-plan.md, P3 item 6); its state decides */
  @Post(':cart/cancel')
  @HttpCode(200)
  async cancelPayment(@CurrentSession() s: ExamSession, @Param('cart', new ZodPipe(CategoryId)) cart: number, @Query(new ZodPipe(LearnQuery)) q: z.infer<typeof LearnQuery>) {
    return { outcome: discarded((await this.cancel(cart, s, q.lang ?? s.lang)).state) };
  }

  /** APP result.ts retry (:209-231). recreate_cart's new draft cancels every other active cart without asking the provider
   *  (mf_mobile_app_cart cart.py:274-293), so it is refused while one is locked, and while this BFF has an init in flight:
   *  Odoo commits an init only after Fawry's /init answers (Fawry tx :561, up to 20 s), and until then the summary reads a
   *  draft. Checked before the summary (an init that commits during it) and after it (a Pay pressed during it). A payment
   *  the app starts is still cancelled if its init commits between the summary and recreate_cart: recreate_cart takes no
   *  cart id to pin. */
  @Post(':cart/recreate')
  @HttpCode(200)
  async recreate(@CurrentSession() s: ExamSession, @Param('cart', new ZodPipe(CategoryId)) cart: number, @Query(new ZodPipe(LearnQuery)) q: z.infer<typeof LearnQuery>) {
    const lang = q.lang ?? s.lang;
    let busy = payingFor(s.moodleUserId);
    if (busy) throw inProgress(busy);
    const sum = await this.call('get_cart_summary', {}, Summary, s, lang);
    if (sum.has_active_cart && sum.cart_id && sum.locked) throw inProgress(sum.cart_id);
    busy = payingFor(s.moodleUserId);
    if (busy) throw inProgress(busy);
    return this.call('recreate_cart', { failed_cart_id: cart, idempotency_key: randomUUID() }, CartReply, s, lang);
  }

  /** the result page (APP result.ts loadCart :82-93): a cart that may no longer be the active one. Declared last, so
   *  `summary` and `checkout` keep their routes */
  @Get(':cart')
  byId(@CurrentSession() s: ExamSession, @Param('cart', new ZodPipe(CategoryId)) cart: number, @Query(new ZodPipe(LearnQuery)) q: z.infer<typeof LearnQuery>) {
    return this.call('get_cart', { cart_id: cart }, CartReply, s, q.lang ?? s.lang);
  }

  /** checkout_cart, D6-filtered and projected. Its cart_locked means a finished cart (handler :383-387): that cart is no
   *  longer active, so the web is told invalid_cart, and a cart_locked reaching the web always means "not a draft". */
  private async methods(cartId: number, s: ExamSession, lang: Lang) {
    let r;
    try {
      r = await this.call('checkout_cart', { cart_id: cartId }, Checkout, s, lang);
    } catch (e) {
      if (e instanceof HttpException && (e.getResponse() as { details?: { reason?: unknown } }).details?.reason === 'cart_locked') {
        throw apiError(409, 'conflict', { reason: 'invalid_cart' });
      }
      throw e;
    }
    return { cart: r.cart, methods: r.available_payment_methods.filter(onWeb).map(({ card_entry_mode: _, ...m }) => m) };
  }

  /** APP cancelSourcePayment (payment-source.ts:385-396); a refused or timed-out cancel may have settled: its cart's state decides */
  private async cancel(cartId: number, s: ExamSession, lang: Lang): Promise<Settled> {
    try {
      return (await this.call('cancel_cart_payment', { cart_id: cartId }, Settled, s, lang)).cart;
    } catch (e) {
      if (!(e instanceof HttpException)) throw e;
      return this.stateOf(cartId, s, lang);
    }
  }

  /** the cart's state by id; any failure is '' (pending: the old reference may still be payable) */
  private async stateOf(cartId: number, s: ExamSession, lang: Lang): Promise<Settled> {
    try {
      return (await this.call('get_cart', { cart_id: cartId }, Settled, s, lang)).cart;
    } catch (e) {
      if (!(e instanceof HttpException)) throw e;
      return { state: '', fulfilment_state: '' };
    }
  }

  /**
   * One Odoo call: an error envelope is 409 conflict (a refusal) or 502 upstream_error, with Odoo's machine key as
   * details.reason, never its prose (errors.ts:4-5); a transport failure is 502, or 503 in doubt on a write.
   */
  private async call<S extends z.ZodType>(name: OdooCallName, data: Record<string, unknown>, schema: S, s: ExamSession, lang: Lang): Promise<z.infer<S>> {
    let r;
    try {
      // the session's student last: nothing a route passes can stand in for it (the app spreads it first, APP cart.ts:780)
      r = await this.odoo.call(name, { ...data, moodle_user_id: s.moodleUserId }, { lang, deviceToken: s.deviceToken() });
    } catch (e) {
      if (e instanceof OdooTransportError) throw apiError(e.inDoubt ? 503 : 502, e.inDoubt ? 'upstream_in_doubt' : 'upstream_unavailable');
      throw e;
    }
    if (!r.ok) {
      const reason = r.errorKey ? { reason: r.errorKey } : undefined;
      throw r.code !== null && r.code < 500 ? apiError(409, 'conflict', reason) : apiError(502, 'upstream_error', reason);
    }
    const p = schema.safeParse(r.data);
    if (!p.success) {
      this.log.warn({ msg: `${name}: unexpected answer`, issues: p.error.issues.slice(0, 3).map((i) => i.path.join('.')) });
      throw apiError(502, 'upstream_error');
    }
    return p.data;
  }
}

@Module({ imports: [CatalogModule], controllers: [CartController] })
export class CartModule {}
