import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injector, signal, ɵChangeDetectionScheduler as ChangeDetectionScheduler, ɵINJECTOR_SCOPE as INJECTOR_SCOPE } from '@angular/core';
import { Router } from '@angular/router';
import { TuiDialogService } from '@taiga-ui/core';
import { TuiToastService } from '@taiga-ui/kit';
import { Subject, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { I18nService } from '../core/i18n';
import { Session } from '../core/session';
import { CartStore } from './cart.store';

/**
 * The store over fakes; its session effect never runs (no change detection here): reset() stands for the logout.
 * `sent` records each request as [method, url, body]. A dialog answers yes; confirm() and alert() first wait for the
 * last tui-modal to leave, which reads `document` (absent in node): none is there.
 */
function setup() {
  vi.stubGlobal('document', { querySelector: () => null });
  const posts: Subject<unknown>[] = [];
  const gets: Subject<unknown>[] = [];
  const puts: Subject<unknown>[] = [];
  const sent: unknown[][] = [];
  const call = (m: string, list: Subject<unknown>[]) => (...a: unknown[]) => (sent.push([m, ...a]), list[list.push(new Subject()) - 1]);
  const user = signal<{ id: number } | null>({ id: 1 });
  const fakes = { toast: vi.fn(() => of()), dialog: vi.fn(() => of(true)), nav: vi.fn(), navigate: vi.fn() };
  const store = Injector.create({
    providers: [
      { provide: INJECTOR_SCOPE, useValue: 'root' },
      { provide: ChangeDetectionScheduler, useValue: { notify: () => undefined } },
      { provide: HttpClient, useValue: { post: call('POST', posts), get: call('GET', gets), put: call('PUT', puts) } },
      { provide: Router, useValue: { navigateByUrl: fakes.nav, navigate: fakes.navigate } },
      { provide: Session, useValue: { user } },
      { provide: I18nService, useValue: { t: (k: string) => k, lang: () => 'en' } },
      { provide: TuiDialogService, useValue: { open: fakes.dialog } },
      { provide: TuiToastService, useValue: { open: fakes.toast } },
    ],
  }).get(CartStore);
  const logout = () => (store as unknown as { reset(): void }).reset();
  return { store, posts, gets, puts, sent, user, fakes, logout };
}

/** a BFF error answer */
const refuse = (status: number, code: string, details: Record<string, unknown> = {}) => new HttpErrorResponse({ status, error: { code, details } });

const cart = { id: 50, state: 'draft', locked: false, amount_untaxed: 100, amount_tax: 14, amount_total: 114, currency: { symbol: 'ج.م' }, lines: [{ id: 8 }] };
const req = { course: 102, item_type: 'online_subscription' } as const;

describe('CartStore: an answer for the student before a logout', () => {
  it('reaches nothing: no lines, count, toast or drawer, and the next student can add at once', async () => {
    const { store, posts, fakes, logout } = setup();
    const a = store.add(req);
    expect(store.busy()).toBe(true);
    logout();
    expect(store.busy()).toBe(false);
    const b = store.add(req);
    posts[0]!.next({ cart, duplicate: false, quantity_changed: false, replaced: false });
    await a;
    expect([store.cart(), store.count(), store.open(), store.busy()]).toEqual([null, 0, false, true]);
    expect(fakes.toast).not.toHaveBeenCalled();
    posts[1]!.next({ cart, duplicate: false, quantity_changed: false, replaced: false });
    await b;
    expect([store.count(), store.open(), store.busy()]).toEqual([1, true, false]);
  });

  it('a lost session does not log out the next student, and no dialog opens', async () => {
    const { store, posts, user, fakes, logout } = setup();
    const a = store.add(req);
    logout();
    posts[0]!.error(new HttpErrorResponse({ status: 401, error: { code: 'login_required' } }));
    await a;
    expect(user()).toEqual({ id: 1 });
    expect(fakes.nav).not.toHaveBeenCalled();
    expect(fakes.dialog).not.toHaveBeenCalled();
  });

  it("a cancel, a select or a recreate refused after it does not log out the next student: nothing opens or navigates", async () => {
    const runs: [string, (s: CartStore) => Promise<unknown>, unknown][] = [
      ['cancel', (s) => s.cancel(50), null], ['choose', (s) => s.choose(50, 1, '/cart/pay/card'), true], ['recreate', (s) => s.recreate(42), null],
    ];
    for (const [name, run, want] of runs) {
      const { store, posts, puts, user, fakes, logout } = setup();
      const v = run(store);
      logout();
      (posts[0] ?? puts[0])!.error(refuse(401, 'login_required'));
      expect(await v, name).toBe(want);
      expect(user(), name).toEqual({ id: 1 });
      expect([fakes.nav, fakes.dialog, fakes.navigate].map((f) => f.mock.calls.length), name).toEqual([0, 0, 0]);
    }
  });
});

describe('CartStore: checkout', () => {
  const methods = [{ id: 1, name: 'Card', method_type: 'creditcard', instructions: '', image: '' }];

  it('returns the methods and draws the cart and its count from the answer', async () => {
    const { store, gets } = setup();
    const v = store.checkout();
    gets[0]!.next({ cart, methods });
    expect(await v).toEqual({ cart, methods });
    expect([store.cart(), store.count()]).toEqual([cart, 1]);
  });

  it('no active cart: no cart and a count of 0', async () => {
    const { store, gets } = setup();
    store.count.set(3);
    store.cart.set(cart as never);
    const v = store.checkout();
    gets[0]!.next({ cart: null, methods: [] });
    expect(await v).toEqual({ cart: null, methods: [] });
    expect([store.cart(), store.count()]).toEqual([null, 0]);
  });

  it('an answer after a logout touches nothing and returns null', async () => {
    const { store, gets, logout } = setup();
    const v = store.checkout();
    logout();
    gets[0]!.next({ cart, methods });
    expect(await v).toBeNull();
    expect([store.cart(), store.count()]).toEqual([null, 0]);
  });

  it("throws a refusal as the ApiError, with Odoo's reason", async () => {
    const { store, gets, fakes } = setup();
    const v = store.checkout();
    gets[0]!.error(new HttpErrorResponse({ status: 409, error: { code: 'conflict', details: { reason: 'cart_empty' } } }));
    await expect(v).rejects.toEqual({ key: 'errors.conflict', code: 'conflict', details: { reason: 'cart_empty' } });
    expect(fakes.nav).not.toHaveBeenCalled();
  });
});

describe('CartStore: choose', () => {
  it('does nothing while busy', async () => {
    const { store, sent, fakes } = setup();
    store.busy.set(true);
    expect(await store.choose(50, 1, '/cart/pay/card')).toBe(true);
    expect(sent).toEqual([]);
    expect(fakes.navigate).not.toHaveBeenCalled();
  });

  it('selects the method, sets the cart and opens the pay page with ?methodId=', async () => {
    const { store, puts, sent, fakes } = setup();
    const v = store.choose(50, 1, '/cart/pay/card');
    expect(store.busy()).toBe(true);
    const picked = { ...cart, payment_method_id: 1 };
    puts[0]!.next({ cart: picked });
    expect(await v).toBe(true);
    expect(sent).toEqual([['PUT', '/api/cart/50/method?lang=en', { method: 1 }]]);
    expect([store.cart(), store.busy()]).toEqual([picked, false]);
    expect(fakes.navigate).toHaveBeenCalledWith(['/cart/pay/card'], { queryParams: { methodId: 1 } });
  });

  it('a lost session goes to the login page with no dialog', async () => {
    const { store, puts, fakes } = setup();
    const v = store.choose(50, 1, '/cart/pay/card');
    puts[0]!.error(refuse(401, 'login_required'));
    expect(await v).toBe(true);
    expect(fakes.nav).toHaveBeenCalledWith('/login');
    expect(fakes.dialog).not.toHaveBeenCalled();
  });

  it("a refusal says selectErrorKey's words and returns false", async () => {
    const { store, puts, fakes } = setup();
    const v = store.choose(50, 1, '/cart/pay/card');
    puts[0]!.error(refuse(409, 'conflict', { reason: 'cart_locked', state: 'payment_pending' }));
    expect(await v).toBe(false);
    expect(fakes.dialog).toHaveBeenCalledTimes(1);
    expect(fakes.dialog).toHaveBeenCalledWith('', expect.objectContaining({ label: 'cart.locked_pending_message' }));
    expect([store.busy(), fakes.navigate.mock.calls.length]).toEqual([false, 0]);
  });
});

describe('CartStore: pay', () => {
  const locked = { ...cart, state: 'payment_pending', locked: true, payment_method_id: 1 };

  it("sends the method and the page's rail, and sets the locked cart", async () => {
    const { store, posts, sent } = setup();
    const v = store.pay(50, 1, 'creditcard');
    const r = { status: 'redirect', redirect_url: 'https://pay.test/x', cart: locked };
    posts[0]!.next(r);
    expect(await v).toEqual(r);
    expect(sent).toEqual([['POST', '/api/cart/50/pay?lang=en', { method: 1, rail: 'creditcard' }]]);
    expect([store.cart(), store.count()]).toEqual([locked, 1]);
  });

  it("sends the Fawry wallet's fields with its rail", async () => {
    const { store, posts, sent } = setup();
    const v = store.pay(50, 4, 'fawry_mwallet', { wallet_subtype: 'r2p', wallet_phone: '01012345678' });
    const r = { status: 'awaiting_wallet_approval', cart: { ...locked, payment_method_id: 4 } };
    posts[0]!.next(r);
    expect(await v).toEqual(r);
    expect(sent).toEqual([['POST', '/api/cart/50/pay?lang=en', { method: 4, rail: 'fawry_mwallet', wallet_subtype: 'r2p', wallet_phone: '01012345678' }]]);
  });

  it('a paid answer (the wallet) leaves the badge: no cart, a count of 0', async () => {
    const { store, posts } = setup();
    store.cart.set(cart as never);
    store.count.set(1);
    const v = store.pay(50, 7, 'mobilewallet');
    posts[0]!.next({ status: 'paid', cart: { ...cart, state: 'paid', locked: true } });
    await v;
    expect([store.cart(), store.count()]).toEqual([null, 0]);
  });

  it('throws a refusal as the ApiError, with no dialog', async () => {
    const { store, posts, fakes } = setup();
    const v = store.pay(50, 1, 'creditcard');
    posts[0]!.error(refuse(409, 'conflict', { reason: 'already_subscribed' }));
    await expect(v).rejects.toEqual({ key: 'errors.conflict', code: 'conflict', details: { reason: 'already_subscribed' } });
    expect(fakes.dialog).not.toHaveBeenCalled();
  });

  it('an answer after a logout returns null and touches nothing', async () => {
    const { store, posts, logout } = setup();
    const v = store.pay(50, 1, 'creditcard');
    logout();
    posts[0]!.next({ status: 'redirect', redirect_url: 'https://pay.test/x', cart: locked });
    expect(await v).toBeNull();
    expect([store.cart(), store.count()]).toEqual([null, 0]);
  });
});

describe('CartStore: poll', () => {
  it('a pending cart stays the active one', async () => {
    const { store, posts, sent } = setup();
    store.cart.set(cart as never); // the pay page polls the store's cart
    const pending = { ...cart, state: 'payment_pending', locked: true };
    const v = store.poll(50);
    posts[0]!.next({ cart: pending });
    expect(await v).toEqual(pending);
    expect(sent).toEqual([['POST', '/api/cart/50/poll?lang=en', {}]]);
    expect([store.cart(), store.count()]).toEqual([pending, 1]);
  });

  it('a paid cart is returned and leaves the badge: no cart, a count of 0', async () => {
    const { store, posts } = setup();
    store.cart.set(cart as never);
    store.count.set(1);
    const paid = { ...cart, state: 'paid', locked: true };
    const v = store.poll(50);
    posts[0]!.next({ cart: paid });
    expect(await v).toEqual(paid);
    expect([store.cart(), store.count()]).toEqual([null, 0]);
  });

  it('a failure is null, silently, and keeps the cart', async () => {
    const { store, posts, fakes } = setup();
    store.cart.set(cart as never);
    store.count.set(1);
    const v = store.poll(50);
    posts[0]!.error(refuse(503, 'upstream_in_doubt'));
    expect(await v).toBeNull();
    expect([store.cart(), store.count(), fakes.dialog.mock.calls.length]).toEqual([cart, 1, 0]);
  });

  it('a lost session is null and goes to the login page, which ends the pay page and its poll (walk step 16)', async () => {
    const { store, posts, user, fakes } = setup();
    const v = store.poll(50);
    posts[0]!.error(refuse(401, 'login_required'));
    expect(await v).toBeNull();
    expect(user()).toBeNull();
    expect(fakes.nav).toHaveBeenCalledWith('/login');
    expect(fakes.dialog).not.toHaveBeenCalled();
  });

  it('an answer after a cancel does not bring the cancelled cart back', async () => {
    const { store, posts } = setup();
    const pending = { ...cart, state: 'payment_pending', locked: true };
    store.cart.set(pending as never);
    store.count.set(1);
    const p = store.poll(50);
    const c = store.cancel(50);
    posts[1]!.next({ outcome: 'go' });
    expect(await c).toBe('go');
    posts[0]!.next({ cart: pending });
    expect(await p).toEqual(pending);
    expect([store.cart(), store.count()]).toEqual([null, 0]);
  });
});

describe('CartStore: cancel', () => {
  const run = async (answer: (s: Subject<unknown>) => void) => {
    const t = setup();
    t.store.cart.set(cart as never);
    t.store.count.set(1);
    const v = t.store.cancel(50);
    expect(t.store.busy()).toBe(true);
    answer(t.posts[0]!);
    return { ...t, out: await v };
  };

  it("'go' and 'paid' clear the cart and the count", async () => {
    for (const outcome of ['go', 'paid'] as const) {
      const { store, sent, out } = await run((s) => s.next({ outcome }));
      expect(out).toBe(outcome);
      expect(sent).toEqual([['POST', '/api/cart/50/cancel?lang=en', {}]]);
      expect([store.cart(), store.count(), store.busy()]).toEqual([null, 0, false]);
    }
  });

  it("'pending', and any failure as 'pending', keep the cart and the count", async () => {
    for (const answer of [(s: Subject<unknown>) => s.next({ outcome: 'pending' }), (s: Subject<unknown>) => s.error(refuse(503, 'upstream_in_doubt'))]) {
      const { store, out, fakes } = await run(answer);
      expect(out).toBe('pending');
      expect([store.cart(), store.count(), store.busy(), fakes.dialog.mock.calls.length]).toEqual([cart, 1, false, 0]);
    }
  });

  it('a lost session is null', async () => {
    const { out, fakes } = await run((s) => s.error(refuse(401, 'login_required')));
    expect(out).toBeNull();
    expect(fakes.nav).toHaveBeenCalledWith('/login');
  });
});

describe('CartStore: recreate', () => {
  it("sets the new draft with the failed cart's lines", async () => {
    const { store, posts, sent } = setup();
    const v = store.recreate(42);
    expect(store.busy()).toBe(true);
    posts[0]!.next({ cart });
    expect(await v).toBe(true);
    expect(sent).toEqual([['POST', '/api/cart/42/recreate?lang=en', {}]]);
    expect([store.cart(), store.count(), store.busy()]).toEqual([cart, 1, false]);
  });

  it("a refusal says the app's words, never Odoo's", async () => {
    const { store, posts, fakes } = setup();
    const v = store.recreate(42);
    posts[0]!.error(refuse(409, 'conflict', { reason: 'payment_in_progress', cart_id: 50 }));
    expect(await v).toBe(false);
    expect(fakes.dialog).toHaveBeenCalledWith('', expect.objectContaining({ label: 'cart.could_not_start_new_cart' }));
    expect(store.cart()).toBeNull();
  });
});

describe('CartStore: wallet', () => {
  it('reads the balance, throws a refusal as the ApiError, and returns null after a logout', async () => {
    const { store, gets, sent, logout } = setup();
    const w = { balance: 57, currency_symbol: 'ج.م' };
    const a = store.wallet();
    gets[0]!.next(w);
    expect(await a).toEqual(w);
    expect(sent).toEqual([['GET', '/api/cart/wallet?lang=en']]);
    const b = store.wallet();
    gets[1]!.error(refuse(409, 'conflict', { reason: 'no_wallet' }));
    await expect(b).rejects.toEqual({ key: 'errors.conflict', code: 'conflict', details: { reason: 'no_wallet' } });
    const c = store.wallet();
    logout();
    gets[2]!.next(w);
    expect(await c).toBeNull();
  });
});

describe('CartStore: startOver', () => {
  /** the cancel's answer, then (once it is sent) the recreate's */
  const run = async (cancel: (s: Subject<unknown>) => void, recreate?: (s: Subject<unknown>) => void) => {
    const t = setup();
    const v = t.store.startOver(42);
    cancel(t.posts[0]!);
    if (recreate) {
      await vi.waitFor(() => expect(t.posts).toHaveLength(2));
      recreate(t.posts[1]!);
    }
    return { ...t, out: await v };
  };

  it("cancels, then starts a new draft with the cart's lines: 'fresh'", async () => {
    const { store, sent, out, fakes } = await run((s) => s.next({ outcome: 'go' }), (s) => s.next({ cart }));
    expect(out).toBe('fresh');
    expect(sent).toEqual([['POST', '/api/cart/42/cancel?lang=en', {}], ['POST', '/api/cart/42/recreate?lang=en', {}]]);
    expect([store.cart(), store.count(), store.busy(), fakes.dialog.mock.calls.length]).toEqual([cart, 1, false, 0]);
  });

  it("a cart paid meanwhile is 'paid', with no recreate", async () => {
    const { sent, out } = await run((s) => s.next({ outcome: 'paid' }));
    expect([out, sent.length]).toEqual(['paid', 1]);
  });

  it("a failed cancel says start_over_failed and is 'pending', with no recreate", async () => {
    const { sent, out, fakes } = await run((s) => s.next({ outcome: 'pending' }));
    expect([out, sent.length]).toEqual(['pending', 1]);
    expect(fakes.dialog).toHaveBeenCalledTimes(1);
    expect(fakes.dialog).toHaveBeenCalledWith('', expect.objectContaining({ label: 'cart.start_over_failed' }));
  });

  it("a refused recreate (G4: another cart is locked) says could_not_start_new_cart and is 'cancelled'", async () => {
    const { out, fakes } = await run((s) => s.next({ outcome: 'go' }), (s) => s.error(refuse(409, 'conflict', { reason: 'payment_in_progress', cart_id: 50 })));
    expect(out).toBe('cancelled');
    expect(fakes.dialog).toHaveBeenCalledTimes(1);
    expect(fakes.dialog).toHaveBeenCalledWith('', expect.objectContaining({ label: 'cart.could_not_start_new_cart' }));
  });

  it('a lost session is null, with no dialog', async () => {
    const { out, fakes } = await run((s) => s.next({ outcome: 'go' }), (s) => s.error(refuse(401, 'login_required')));
    expect(out).toBeNull();
    expect([fakes.nav.mock.calls, fakes.dialog.mock.calls.length]).toEqual([[['/login']], 0]);
  });
});

describe('CartStore: copy', () => {
  it('says Reference copied only once the clipboard took it', async () => {
    const { store, fakes } = setup();
    let wrote!: () => void;
    const writeText = vi.fn(() => new Promise<void>((done) => (wrote = done)));
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const v = store.copy('9661674707');
    expect(writeText).toHaveBeenCalledWith('9661674707');
    await Promise.resolve();
    expect(fakes.toast).not.toHaveBeenCalled();
    wrote();
    await v;
    expect(fakes.toast).toHaveBeenCalledWith('cart.reference_copied', { autoClose: 1800 });
    writeText.mockRejectedValueOnce(new Error('denied'));
    await store.copy('9661674707');
    expect(fakes.toast).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

describe('CartStore: cartById', () => {
  it('reads any cart of the student without making it the active one', async () => {
    const { store, gets, sent } = setup();
    const paid = { ...cart, id: 42, state: 'paid', locked: true };
    const v = store.cartById(42);
    gets[0]!.next({ cart: paid });
    expect(await v).toEqual(paid);
    expect(sent).toEqual([['GET', '/api/cart/42?lang=en']]);
    expect(store.cart()).toBeNull();
  });
});

describe('CartStore: an add that finds the locked cart paid', () => {
  it("opens that cart's result page, with the confirm as the only dialog", async () => {
    const { store, posts, sent, fakes } = setup();
    const a = store.add(req);
    posts[0]!.error(refuse(409, 'conflict', { reason: 'payment_in_progress', cart_id: 42 }));
    await vi.waitFor(() => expect(posts).toHaveLength(2));
    expect(sent[1]).toEqual(['POST', '/api/cart/lines?lang=en', { ...req, discard: 42 }]);
    posts[1]!.error(refuse(409, 'conflict', { reason: 'cart_paid', state: 'paid', fulfilment_state: '' }));
    await a;
    expect(fakes.navigate).toHaveBeenCalledWith(['/cart/result', 42]);
    expect(store.paid()).toBe(1);
    expect(fakes.dialog).toHaveBeenCalledTimes(1);
  });
});
