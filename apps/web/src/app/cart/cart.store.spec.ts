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

/** The store over fakes; its session effect never runs (no change detection here): reset() stands for the logout. */
function setup() {
  const posts: Subject<unknown>[] = [];
  const gets: Subject<unknown>[] = [];
  const user = signal<{ id: number } | null>({ id: 1 });
  const fakes = { toast: vi.fn(() => of()), dialog: vi.fn(), nav: vi.fn() };
  const store = Injector.create({
    providers: [
      { provide: INJECTOR_SCOPE, useValue: 'root' },
      { provide: ChangeDetectionScheduler, useValue: { notify: () => undefined } },
      { provide: HttpClient, useValue: { post: () => posts[posts.push(new Subject()) - 1], get: () => gets[gets.push(new Subject()) - 1] } },
      { provide: Router, useValue: { navigateByUrl: fakes.nav } },
      { provide: Session, useValue: { user } },
      { provide: I18nService, useValue: { t: (k: string) => k, lang: () => 'en' } },
      { provide: TuiDialogService, useValue: { open: fakes.dialog } },
      { provide: TuiToastService, useValue: { open: fakes.toast } },
    ],
  }).get(CartStore);
  const logout = () => (store as unknown as { reset(): void }).reset();
  return { store, posts, gets, user, fakes, logout };
}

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
