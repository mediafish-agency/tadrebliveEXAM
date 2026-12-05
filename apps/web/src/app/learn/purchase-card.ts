import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import type { AddRequest } from '../cart/cart';
import { CartStore } from '../cart/cart.store';
import { type LearnContents, money } from './learn';

/**
 * The app's purchase-options card (APP course/components/purchase-options): folded to "Pay course fees · From <the
 * cheapest>", it opens on the fees rows and the bundles still to buy, with the unlock note. Amounts as the app's
 * number:'1.2-2' (en-US in Arabic too). "Add to cart" adds the row it sits on (purchase-options.ts:122-141).
 */
@Component({
  selector: 'exam-purchase-card',
  imports: [NgTemplateOutlet, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let p = purchase();
    <div class="card">
      <button type="button" class="head" [attr.aria-expanded]="open()" [attr.aria-controls]="bodyId()" (click)="open.set(!open())">
        <tui-icon icon="@tui.receipt" class="accent" aria-hidden="true" />
        <span class="title">{{ 'learn.purchase_title' | transloco }}</span>
        @if (p.cheapest; as c) {
          <span class="from">{{ 'learn.purchase_from' | transloco }} <span class="amount">{{ money(c.amount) }} {{ c.currency }}</span></span>
        }
        <tui-icon icon="@tui.chevron-down" class="chevron" [class.up]="open()" aria-hidden="true" />
      </button>
      <!-- a region that takes focus: while an add runs its buttons are disabled, and the keyboard could not scroll it otherwise -->
      <div class="body" [id]="bodyId()" [hidden]="!open()" tabindex="0" role="region" [attr.aria-label]="'learn.purchase_title' | transloco">
        @if (p.message_key === 'pay_fees_to_unlock') {
          <p class="note"><tui-icon icon="@tui.info" class="accent" aria-hidden="true" />{{ 'learn.substatus_pay_fees_to_unlock' | transloco }}</p>
        }
        @if (p.fees.length) {
          <section>
            <h2><tui-icon icon="@tui.receipt" class="accent" aria-hidden="true" />{{ 'learn.fees_collection_amounts' | transloco }}</h2>
            @for (f of p.fees; track $index) {
              <div class="row">
                <div class="details">
                  <span class="name">{{ f.group_name || ('learn.course_summary' | transloco) }}</span>
                  <span class="price"><span class="amount">{{ money(f.total_amount) }}</span><span class="currency">{{ f.currency_symbol }}</span></span>
                </div>
                <ng-container *ngTemplateOutlet="cart; context: { $implicit: { item_type: 'fees_collection', group_id: f.group_id || null } }" />
              </div>
            }
          </section>
        }
        @if (p.bundles.length) {
          <section>
            <h2><tui-icon icon="@tui.layers" class="accent" aria-hidden="true" />{{ 'learn.full_courses_bundle' | transloco }}</h2>
            @for (b of p.bundles; track b.id) {
              <div class="row top">
                <div class="details">
                  <span class="name">{{ b.name }}</span>
                  @if (b.total_courses) { <span class="meta">{{ 'learn.bundle_courses_count' | transloco: { count: b.total_courses } }}</span> }
                  @if (b.course_names.length) { <span class="meta">{{ b.course_names.join(' • ') }}</span> }
                  <span class="price"><span class="amount">{{ money(b.discount_price_in_vat_amount) }}</span><span class="currency">{{ b.currency_symbol }}</span></span>
                  @if (b.discount_amount > 0) {
                    <span class="savings"><tui-icon icon="@tui.tag" aria-hidden="true" />{{ 'learn.bundle_savings' | transloco }}: {{ money(b.discount_amount) }} {{ b.currency_symbol }}</span>
                  }
                </div>
                <ng-container *ngTemplateOutlet="cart; context: { $implicit: { item_type: 'course_bundle', bundle_id: b.id } }" />
              </div>
            }
          </section>
        }
      </div>
    </div>

    <!-- one add at a time (APP purchase-options.ts:149-160); the clicked button only loads, so it keeps focus for the drawer to give back -->
    <ng-template #cart let-req>
      <button #b tuiButton type="button" size="xs" appearance="accent" iconStart="@tui.shopping-cart" class="add" [loading]="store.busy() && clicked() === b" [disabled]="store.busy() && clicked() !== b" (click)="clicked.set(b); add(req)">{{ 'learn.add_to_cart' | transloco }}</button>
    </ng-template>
  `,
  styles: `
    .card { border: 1px solid color-mix(in srgb, var(--exam-red) 20%, transparent); border-radius: 14px; overflow: hidden; }
    .accent { color: var(--exam-red); }
    .head { display: flex; gap: .5rem; align-items: center; inline-size: 100%; min-block-size: 3rem; padding: .5rem .75rem; border: 0; background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
    .head:focus-visible { outline: 2px solid var(--exam-red); outline-offset: -2px; }
    .head tui-icon { font-size: 1rem; }
    .title { flex: 1; font-weight: 500; }
    .from { white-space: nowrap; color: var(--tui-text-secondary); font-size: .8125rem; }
    .from .amount { color: var(--tui-text-primary); font-weight: 500; font-size: .875rem; }
    .chevron { font-size: .75rem; transition: transform .2s ease-out; }
    .chevron.up { transform: rotate(180deg); }
    @media (prefers-reduced-motion: reduce) { .chevron { transition: none; } }
    /* APP purchase-options.scss: the band above the tabs never scrolls, so the body does */
    .body { max-block-size: min(30vh, 240px); overflow-y: auto; overscroll-behavior: contain; padding: .25rem .75rem .5rem; border-block-start: 1px solid color-mix(in srgb, var(--exam-red) 20%, transparent); }
    .body:focus-visible { outline: 2px solid var(--exam-red); outline-offset: -2px; }
    .note { display: flex; gap: .375rem; align-items: center; margin: .5rem 0; font-size: .8125rem; }
    section + section { border-block-start: 1px solid color-mix(in srgb, var(--exam-red) 16%, transparent); }
    h2 { display: flex; gap: .375rem; align-items: center; margin: .5rem 0 .25rem; font-size: .875rem; font-weight: 600; }
    .row { display: flex; gap: .75rem; align-items: center; justify-content: space-between; padding-block: .5rem; }
    .row.top { align-items: flex-start; }
    .row + .row { border-block-start: 1px solid color-mix(in srgb, var(--exam-red) 12%, transparent); }
    .details { display: grid; gap: 2px; }
    .name { font-weight: 500; }
    .meta { color: var(--tui-text-secondary); font-size: .8125rem; }
    /* APP purchase-options.scss .purchase-price */
    .price { display: inline-flex; gap: 4px; align-items: baseline; }
    .amount { font-weight: 500; }
    .currency { color: var(--tui-text-secondary); font-size: .8125rem; }
    .savings { display: inline-flex; gap: .25rem; align-items: center; color: var(--tui-text-positive); font-size: .8125rem; }
    .savings tui-icon { font-size: .6875rem; }
    .add { border-radius: 999px; white-space: nowrap; }
  `,
})
export class PurchaseCard {
  protected readonly store = inject(CartStore);
  readonly purchase = input.required<NonNullable<LearnContents['purchase']>>();
  readonly courseId = input.required<number>();
  /** starts folded; a reload keeps it as it is (APP purchase-options.ts:60, 91-108) */
  protected readonly open = signal(false);
  protected readonly bodyId = () => `exam-purchase-body-${this.courseId()}`;
  protected readonly money = money;

  /** the Add button clicked last (`#b` is its TuiButtonLoading): only its identity is compared */
  protected readonly clicked = signal<object | null>(null);

  protected add(req: Omit<AddRequest, 'course'>): void {
    void this.store.add({ course: this.courseId(), ...req });
  }
}
