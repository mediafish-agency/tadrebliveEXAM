import { NgTemplateOutlet } from '@angular/common';
import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiAvatar, TuiButtonLoading, TuiChip, TuiInitialsPipe, TuiProgress } from '@taiga-ui/kit';
import type { AddRequest } from '../cart/cart';
import { CartStore } from '../cart/cart.store';
import { apiError } from '../core/api';
import { I18nService } from '../core/i18n';
import { Session } from '../core/session';
import { Collapsible, FoldToggle } from './collapsible';
import { colorOf, type LearnCourseInfo, userDate } from './learn';

/** the message keys the app translates (APP course/lang.json substatus_*); another key falls back to Odoo's English text in English */
const SUBSTATUS = new Set([
  'subscription_available', 'subscription_or_fees', 'choose_option', 'choose_option_or_fees', 'fees_paid_subscribe', 'must_pay_fees',
  'pay_fees_to_unlock', 'online_subs_disabled',
]);

/**
 * One course, the app's course summary (APP course/pages/course-summary course-summary.html): the cover, names and
 * category, progress and dates, the summary, the teachers (folded from five), the custom fields, then the tadreb pricing
 * cards (online subscription, fees collection, bundles, the status line) and the enrolment footer. "Add to cart" adds
 * the row it sits on (APP course-summary.ts:295-321); "Enrol me" is shown but disabled.
 */
@Component({
  selector: 'exam-course',
  imports: [Collapsible, FoldToggle, NgTemplateOutlet, RouterLink, TranslocoPipe, TuiAvatar, TuiButton, TuiButtonLoading, TuiChip, TuiIcon, TuiInitialsPipe, TuiLoader, TuiProgress],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="learn" [class.modal]="modal()">
      <!-- isLoading() is true while reloading too (the paid reload): the course stays on screen, as in course-index.page.ts -->
      @if (!data() && page.isLoading()) {
        <div class="state" role="status"><tui-loader size="l" /><span class="sr-only">{{ 'account.loading' | transloco }}</span></div>
      } @else if (error(); as e) {
        @if (e.code !== 'login_required') {
          <div class="state" role="alert">
            <p class="exam-error">{{ 'learn.error_load_course' | transloco }}</p>
            @if (e.code === 'not_found' || e.code === 'validation') {
              <!-- not a course on offer, or no longer one: nothing to retry -->
              <a routerLink="/categories">{{ 'learn.categories' | transloco }}</a>
            } @else {
              <button tuiButton type="button" appearance="secondary" size="s" (click)="page.reload()">{{ 'account.try_again' | transloco }}</button>
            }
          </div>
        }
      } @else if (data(); as c) {
        @if (!modal()) {
          <!-- "Show only my courses" (?enrolled=1) goes back as it came, as the app's page stack keeps it -->
          <a class="back" [routerLink]="from() === 'my' ? ['/courses'] : ['/categories', c.category_id]" [queryParams]="{ from: null }" queryParamsHandling="merge">
            <tui-icon [icon]="i18n.isRtl() ? '@tui.arrow-right' : '@tui.arrow-left'" aria-hidden="true" />{{ 'common.back' | transloco }}
          </a>
        }
        <article class="course">
          <div class="cover" [style.background]="color(c.id)">
            @if (c.image && !broken()) { <img [src]="c.image" alt="" (error)="broken.set(true)" /> }
          </div>
          <div class="body">
            <div class="names">
              @if (c.displayname && c.shortname && c.fullname !== c.displayname) { <p class="short" [innerHTML]="c.shortname"></p> }
              <h1><span class="sr-only">{{ 'learn.course_name' | transloco }}</span><span [innerHTML]="c.fullname"></span></h1>
              @if (c.category_name) {
                <span tuiChip appearance="primary" size="xs">
                  <span class="sr-only">{{ 'learn.course_category' | transloco }}</span><span [innerHTML]="c.category_name"></span>
                </span>
              }
            </div>

            @if (c.progress !== null || c.startdate || c.enddate) {
              <section class="block">
                @if (c.progress !== null) {
                  <label class="progress">
                    <span class="sr-only">{{ 'learn.course_progress' | transloco }}</span>
                    <progress tuiProgressBar size="s" max="100" [value]="c.progress"></progress>
                    <span>{{ floor(c.progress) }}%</span>
                  </label>
                }
                @if (c.startdate) {
                  <p class="date"><tui-icon icon="@tui.calendar-days" aria-hidden="true" /><strong>{{ 'learn.start_date' | transloco }}</strong> {{ date(c.startdate) }}</p>
                }
                @if (c.enddate) {
                  <p class="date"><tui-icon icon="@tui.calendar-days" aria-hidden="true" /><strong>{{ 'learn.end_date' | transloco }}</strong> {{ date(c.enddate) }}</p>
                }
              </section>
            }

            @if (c.summary) {
              <section class="block">
                <h2>{{ 'learn.course_summary' | transloco }}</h2>
                <div class="foldable">
                  <div class="exam-rich" examCollapsible #sum="examCollapsible" [innerHTML]="c.summary"></div>
                  @if (sum.enabled()) { <exam-fold-toggle [fold]="sum" /> }
                </div>
              </section>
            }

            @if (c.teachers.length) {
              <section class="block">
                @if (c.teachers.length >= 5) {
                  <h2>
                    <button type="button" class="fold" [attr.aria-expanded]="open()" (click)="open.set(!open())">
                      <tui-icon icon="@tui.chevron-down" aria-hidden="true" [class.closed]="!open()" />{{ 'learn.teachers' | transloco }}
                    </button>
                  </h2>
                } @else {
                  <h2>{{ 'learn.teachers' | transloco }}</h2>
                }
                @if (open() || c.teachers.length < 5) {
                  <ul class="teachers">
                    @for (t of c.teachers; track t.id) {
                      <li>
                        <span size="s" aria-hidden="true" [round]="true" [tuiAvatar]="t.fullname | tuiInitials">
                          @if (t.picture) { <img [src]="t.picture" alt="" /> }
                        </span>
                        {{ t.fullname }}
                      </li>
                    }
                  </ul>
                }
              </section>
            }

            @if (c.customfields.length) {
              <section class="block">
                @for (f of c.customfields; track f.shortname) {
                  @if (f.type === 'textarea') {
                    <!-- APP course-summary.html:137: a textarea's value folds like the summary -->
                    <div class="field">
                      <span class="field-name" [innerHTML]="f.name"></span>:
                      <div class="foldable">
                        <div class="exam-rich" examCollapsible #fv="examCollapsible" [innerHTML]="f.value"></div>
                        @if (fv.enabled()) { <exam-fold-toggle [fold]="fv" /> }
                      </div>
                    </div>
                  } @else {
                    <p class="field"><span class="field-name" [innerHTML]="f.name"></span>: <span class="exam-rich" [innerHTML]="f.value"></span></p>
                  }
                }
              </section>
            }

            @if (c.subscription; as s) {
              @if (s.show_price && s.price) {
                <section class="price-card">
                  <h2><tui-icon icon="@tui.graduation-cap" aria-hidden="true" />{{ 'learn.online_subscription_price' | transloco }}</h2>
                  <div class="row">
                    <span class="amount">{{ s.price.total_amount }} <span class="currency">{{ s.price.currency_symbol }}</span></span>
                    <ng-container *ngTemplateOutlet="cart; context: { $implicit: { item_type: 'online_subscription', group_id: null } }" />
                  </div>
                </section>
              } @else if (s.available_prices.length) {
                <section class="price-card">
                  <h2><tui-icon icon="@tui.graduation-cap" aria-hidden="true" />{{ 'learn.online_subscription_price' | transloco }}</h2>
                  @for (o of s.available_prices; track $index) {
                    <div class="row">
                      <div class="details">
                        <!-- the app labels a group without a name "Course summary" (course-summary.html:176) -->
                        <span class="label">{{ o.group_name || ('learn.course_summary' | transloco) }}</span>
                        <span class="amount">{{ o.total_amount }} <span class="currency">{{ o.currency_symbol }}</span></span>
                      </div>
                      <ng-container *ngTemplateOutlet="cart; context: { $implicit: { item_type: 'online_subscription', group_id: o.group_id || null } }" />
                    </div>
                  }
                </section>
              }

              @if (s.show_fees_collection && s.fees_collection_prices.length) {
                <section class="price-card">
                  <h2><tui-icon icon="@tui.receipt" aria-hidden="true" />{{ 'learn.fees_collection_amounts' | transloco }}</h2>
                  @for (f of s.fees_collection_prices; track $index) {
                    <div class="row">
                      <div class="details">
                        <span class="label">{{ f.group_name || ('learn.course_summary' | transloco) }}</span>
                        <span class="amount">{{ f.total_amount }} <span class="currency">{{ f.currency_symbol }}</span></span>
                      </div>
                      <ng-container *ngTemplateOutlet="cart; context: { $implicit: { item_type: 'fees_collection', group_id: f.group_id || null } }" />
                    </div>
                  }
                </section>
              }

              @if (s.show_course_bundles && s.course_bundles.length) {
                <section class="price-card">
                  <h2><tui-icon icon="@tui.layers" aria-hidden="true" />{{ 'learn.full_courses_bundle' | transloco }}</h2>
                  @for (b of s.course_bundles; track b.id) {
                    <div class="row">
                      <div class="details">
                        <span class="label bundle">{{ b.name }}</span>
                        @if (b.total_courses) {
                          <span class="meta"><tui-icon icon="@tui.book" aria-hidden="true" />{{ 'learn.bundle_courses_count' | transloco: { count: b.total_courses } }}</span>
                        }
                        @if (b.course_names.length) { <span class="meta">{{ b.course_names.join(' • ') }}</span> }
                        <span class="amount">{{ b.discount_price_in_vat_amount }} <span class="currency">{{ b.currency_symbol }}</span></span>
                        @if (b.discount_amount > 0) {
                          <span class="savings"><tui-icon icon="@tui.tag" aria-hidden="true" />{{ 'learn.bundle_savings' | transloco }}: {{ b.discount_amount }} {{ b.currency_symbol }}</span>
                        }
                      </div>
                      <ng-container *ngTemplateOutlet="cart; context: { $implicit: { item_type: 'course_bundle', bundle_id: b.id } }" />
                    </div>
                  }
                </section>
              }

              @if (message()) {
                <p class="info" [class.inline]="forSale()"><tui-icon icon="@tui.info" aria-hidden="true" />{{ message() }}</p>
              }
            }

            @if (c.enrolled && !modal()) {
              <!-- APP course-summary.html:337-342: the page (not the modal) opens the course -->
              <a tuiButton appearance="outline" iconStart="@tui.eye" [routerLink]="['/courses', c.id, 'contents']" queryParamsHandling="preserve">{{ 'learn.viewcourse' | transloco }}</a>
            }
            @if (!c.enrolled) {
              <footer class="foot">
                @if (c.can_enrol) {
                  <button tuiButton type="button" appearance="accent" [disabled]="true">{{ 'learn.enrol_me' | transloco }}</button>
                } @else {
                  <p class="info"><tui-icon icon="@tui.info" aria-hidden="true" />{{ 'learn.not_enrollable' | transloco }}</p>
                }
              </footer>
            }
          </div>
        </article>
      }
    </main>

    <!-- one add at a time (APP purchase-options.ts:149-160); the clicked button only loads, so it keeps focus for the drawer to give back -->
    <ng-template #cart let-req>
      <button #b tuiButton type="button" size="s" appearance="accent" iconStart="@tui.shopping-cart" [loading]="store.busy() && clicked() === b" [disabled]="store.busy() && clicked() !== b" (click)="clicked.set(b); add(req, $event)">{{ 'learn.add_to_cart' | transloco }}</button>
    </ng-template>
  `,
  styles: `
    .learn { display: grid; gap: 1rem; inline-size: min(100%, 48rem); margin-inline: auto; padding: 4rem 1rem 2rem; }
    .learn.modal { padding: 0; inline-size: 100%; }
    .learn.modal .course { border-radius: 0; box-shadow: none; }
    .back { display: inline-flex; gap: .25rem; align-items: center; justify-self: start; color: var(--tui-text-secondary); text-decoration: none; font-size: .875rem; }
    .course { overflow: hidden; border-radius: var(--tui-radius-l); background: var(--tui-background-base); box-shadow: 0 1px 2px rgb(0 0 0 / 6%), 0 8px 24px rgb(0 0 0 / 6%); }
    /* APP course-image.scss: a 5:2 cover */
    .cover { position: relative; aspect-ratio: 5 / 2; }
    .cover img { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; object-fit: cover; }
    .body { display: grid; gap: 1.25rem; padding: 1.25rem 1.25rem 1.5rem; }
    .names { display: grid; gap: .375rem; justify-items: start; }
    .short { margin: 0; font-size: .8125rem; color: var(--tui-text-secondary); }
    h1 { margin: 0; font: 600 1.5rem/1.35 var(--tui-typography-family-display); }
    h2 { display: flex; gap: .5rem; align-items: center; margin: 0 0 .5rem; font: 600 1rem/1.4 var(--tui-typography-family-display); }
    .block { display: grid; gap: .375rem; }
    .progress { display: flex; gap: .5rem; align-items: center; font-size: .8125rem; }
    .progress progress { flex: 1; color: var(--exam-red); }
    .date { display: flex; gap: .375rem; align-items: center; margin: 0; font-size: .875rem; }
    .date tui-icon { color: var(--tui-text-secondary); font-size: 1rem; }
    .fold { display: inline-flex; gap: .375rem; align-items: center; padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
    .fold tui-icon { transition: transform .2s; }
    .fold tui-icon.closed { transform: rotate(-90deg); }
    :host-context([dir='rtl']) .fold tui-icon.closed { transform: rotate(90deg); }
    .teachers { display: grid; gap: .5rem; margin: 0; padding: 0; list-style: none; }
    .teachers li { display: flex; gap: .625rem; align-items: center; font-weight: 500; }
    .foldable { display: grid; }
    .field { margin: 0; font-size: .9375rem; }
    .field-name { font-weight: 600; }
    .price-card { padding: 1rem; border: 1px solid var(--tui-border-normal); border-radius: var(--tui-radius-m); }
    .price-card h2 tui-icon { color: var(--exam-red); }
    .row { display: flex; gap: 1rem; align-items: center; justify-content: space-between; padding-block: .625rem; }
    .row + .row { border-block-start: 1px solid var(--tui-border-normal); }
    .details { display: grid; gap: .125rem; }
    .label { color: var(--tui-text-secondary); font-size: .875rem; }
    .label.bundle { color: var(--tui-text-primary); font-weight: 600; font-size: .9375rem; }
    .meta { display: inline-flex; gap: .375rem; align-items: center; color: var(--tui-text-secondary); font-size: .8125rem; }
    .amount { font-weight: 700; font-size: 1.125rem; white-space: nowrap; }
    .currency { font-weight: 500; font-size: .875rem; }
    .savings { display: inline-flex; gap: .375rem; align-items: center; color: var(--tui-text-positive); font-size: .8125rem; }
    .info { display: flex; gap: .5rem; align-items: center; margin: 0; padding: .75rem 1rem; border-radius: var(--tui-radius-m); background: var(--tui-background-neutral-1); font-size: .875rem; }
    .info.inline { background: none; padding-inline: 0; color: var(--tui-text-secondary); }
    .foot { display: grid; gap: .5rem; }
    .state { display: grid; gap: .75rem; justify-items: center; padding-block: 3rem; text-align: center; }
    .state p { margin: 0; }
    .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  `,
})
export class CoursePage {
  protected readonly i18n = inject(I18nService);
  private readonly router = inject(Router);
  private readonly session = inject(Session);
  protected readonly store = inject(CartStore);

  /** route `courses/:id`, or the course index's "i" */
  readonly id = input.required<string>();
  /** shown at the side of the course index: no back link, no "View course" (APP course-summary isModal) */
  readonly modal = input(false);
  /** `?from=my`: opened from My courses, where Back returns (APP: the page stack) */
  readonly from = input<string>();

  protected readonly page = httpResource<LearnCourseInfo>(() => `/api/learn/courses/${encodeURIComponent(this.id())}?lang=${this.i18n.lang()}`);
  protected readonly data = computed(() => (this.page.hasValue() ? this.page.value() : undefined));
  protected readonly error = computed(() => { const e = this.page.error(); return e ? apiError(e) : null; });

  /** APP course-summary subscriptionMessage: the app's own words for message_key; Odoo's English text only in English */
  protected readonly message = computed(() => {
    const s = this.data()?.subscription;
    if (!s) return '';
    if (SUBSTATUS.has(s.message_key)) return this.i18n.t(`learn.substatus_${s.message_key}`);
    return this.i18n.lang() === 'en' ? s.message : '';
  });
  /** something to buy: the status line sits under it rather than alone (course-summary.html:273-298) */
  protected readonly forSale = computed(() => {
    const s = this.data()?.subscription;
    return !!s && (s.show_price || !!s.available_prices.length || !!s.fees_collection_prices.length || !!s.course_bundles.length);
  });

  /** the teachers' list, folded from five (APP course-summary toggleContacts) */
  protected readonly open = signal(false);
  protected readonly broken = signal(false);
  protected readonly color = colorOf;
  /** APP core-progress-bar: Math.floor */
  protected readonly floor = Math.floor;

  constructor() {
    effect(() => {
      if (this.error()?.code !== 'login_required') return;
      this.session.user.set(null);
      void this.router.navigateByUrl('/login');
    });
    // a cart found paid on discard: what it bought shows here (APP MF_CART_PAID_EVENT, purchase-options.ts:81)
    const paid = this.store.paid();
    effect(() => {
      if (this.store.paid() !== paid) untracked(() => this.page.reload());
    });
  }

  /** the Add button clicked last (`#b` is its TuiButtonLoading): only its identity is compared */
  protected readonly clicked = signal<object | null>(null);

  protected add(req: Omit<AddRequest, 'course'>, ev: Event): void {
    const course = this.data()!.id;
    // in the course index this summary is a native modal <dialog>, which makes Taiga's overlays inert: it closes first
    (ev.target as Element).closest('dialog')?.close();
    void this.store.add({ course, ...req });
  }

  protected date(seconds: number): string {
    return userDate(seconds, this.i18n.lang(), false);
  }
}
