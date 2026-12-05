import { Location, NgTemplateOutlet } from '@angular/common';
import { httpResource } from '@angular/common/http';
import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, Injector, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiProgress } from '@taiga-ui/kit';
import { CartStore } from '../cart/cart.store';
import { apiError } from '../core/api';
import { I18nService } from '../core/i18n';
import { Session } from '../core/session';
import { CoursePage } from './course.page';
import { colorOf, excerpt, type LearnContents, type LearnItem, type LearnQuiz, type LearnSection, quizDone, quizzesOf, sectionCard } from './learn';
import { PurchaseCard } from './purchase-card';
import { QuizCard } from './quiz-card';
import { SubscriptionCard } from './subscription-card';

/**
 * An enrolled course, the app's course index (APP course/pages/index, pages/contents) with its quizzes only (D5): the
 * header (back, the "i" that opens the summary at the side), the course image, name and progress, the subscription
 * status card, the purchase options, then the sections holding a quiz. A cardsections course shows them as cards; a
 * card opens its section alone (?section=<n>), with Back and the previous and next sections; any other format lists them
 * open. The course index button lists the sections and their quizzes. The page is shown in the course's forced
 * language (APP course-language-helper) until the student switches language or leaves. Not enrolled, or no longer:
 * the summary instead.
 */
@Component({
  selector: 'exam-course-index',
  imports: [CoursePage, NgTemplateOutlet, PurchaseCard, QuizCard, RouterLink, SubscriptionCard, TranslocoPipe, TuiButton, TuiIcon, TuiLoader, TuiProgress],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="learn">
      @if (data(); as c) {
        <nav class="bar">
          <a class="back" [routerLink]="from() === 'my' ? ['/courses'] : c.category_id ? ['/categories', c.category_id] : ['/categories']" [queryParams]="{ section: null, from: null }" queryParamsHandling="merge">
            <tui-icon [icon]="i18n.isRtl() ? '@tui.arrow-right' : '@tui.arrow-left'" aria-hidden="true" />{{ 'common.back' | transloco }}
          </a>
          <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.info" (click)="openSummary(summary)">{{ 'learn.course_summary' | transloco }}</button>
        </nav>

        <header class="hero">
          <span class="image" [style.background]="color(c.id)">
            @if (c.image && !broken()) { <img [src]="c.image" alt="" (error)="broken.set(true)" /> } @else { <tui-icon icon="@tui.graduation-cap" aria-hidden="true" /> }
          </span>
          <div class="names">
            <h1 [innerHTML]="c.fullname"></h1>
            @if (c.progress !== null) {
              <label class="progress">
                <span class="sr-only">{{ 'learn.section_progress' | transloco }}</span>
                <progress tuiProgressBar size="s" max="100" [value]="c.progress"></progress>
                <span>{{ floor(c.progress) }}%</span>
              </label>
            }
          </div>
        </header>

        @if (c.status; as st) { <exam-subscription-card [status]="st" (ended)="statusEnded()" /> }
        @if (c.purchase; as p) { <exam-purchase-card [purchase]="p" [courseId]="c.id" /> }

        @if (!c.sections.length) {
          <ng-container *ngTemplateOutlet="empty" />
        } @else if (cards()) {
          @if (selected(); as s) {
            <section class="single" [attr.aria-labelledby]="'exam-section-' + s.id">
              <header class="single-head">
                <h2 [id]="'exam-section-' + s.id" tabindex="-1" [innerHTML]="s.name"></h2>
                <button tuiButton type="button" appearance="flat" size="xs" [iconStart]="i18n.isRtl() ? '@tui.arrow-right' : '@tui.arrow-left'" (click)="allSections()">{{ 'learn.back' | transloco }}</button>
              </header>
              <ng-container *ngTemplateOutlet="sectionBody; context: { $implicit: s, c: c }" />
              @if (neighbours(); as n) {
                @if (n.prev || n.next) {
                  <nav class="prevnext">
                    @if (n.prev; as p) {
                      <a tuiButton appearance="secondary" size="s" [routerLink]="[]" [queryParams]="{ section: p.section }" queryParamsHandling="merge" [replaceUrl]="true" [state]="{ fromGrid: fromGrid() }"
                         [attr.aria-label]="('learn.previous' | transloco) + ': ' + text(p.name)">
                        <tui-icon [icon]="i18n.isRtl() ? '@tui.arrow-right' : '@tui.arrow-left'" aria-hidden="true" /><span [innerHTML]="p.name"></span>
                      </a>
                    } @else { <span></span> }
                    @if (n.next; as x) {
                      <a tuiButton appearance="secondary" size="s" [routerLink]="[]" [queryParams]="{ section: x.section }" queryParamsHandling="merge" [replaceUrl]="true" [state]="{ fromGrid: fromGrid() }"
                         [attr.aria-label]="('learn.next' | transloco) + ': ' + text(x.name)">
                        <span [innerHTML]="x.name"></span><tui-icon [icon]="i18n.isRtl() ? '@tui.arrow-left' : '@tui.arrow-right'" aria-hidden="true" />
                      </a>
                    }
                  </nav>
                }
              }
            </section>
          } @else {
            <ul class="cards">
              @for (s of c.sections; track s.id) {
                @let k = card(s);
                <li>
                  <a class="card" [routerLink]="[]" [queryParams]="{ section: s.section }" queryParamsHandling="merge" [state]="{ fromGrid: true }">
                    <span class="media">
                      @if (s.image) { <img [src]="s.image" alt="" /> } @else { <span class="placeholder"><tui-icon icon="@tui.layers" aria-hidden="true" /></span> }
                    </span>
                    <span class="card-body">
                      <span class="card-name" [innerHTML]="s.name"></span>
                      <span class="excerpt">{{ excerpt(s.summary) || ' ' }}</span>
                      <span class="meta">
                        <span><tui-icon icon="@tui.network" aria-hidden="true" />{{ k.activities }} {{ 'learn.activities' | transloco }}</span>
                        @if (k.tracked) { <span><tui-icon icon="@tui.chart-line" aria-hidden="true" />{{ k.done }}/{{ k.tracked }}</span> }
                      </span>
                      @if (k.tracked) { <progress tuiProgressBar size="xs" max="100" [value]="k.percent" aria-hidden="true"></progress> }
                    </span>
                  </a>
                </li>
              }
            </ul>
          }
        } @else {
          @for (s of c.sections; track s.id) {
            <details class="accordion" open [id]="'exam-section-' + s.id">
              <summary>
                <tui-icon icon="@tui.chevron-down" class="toggle" aria-hidden="true" />
                <h2 [innerHTML]="s.name"></h2>
                @if (highlighted(c, s)) { <span class="badge">{{ 'learn.highlighted' | transloco }}</span> }
              </summary>
              <ng-container *ngTemplateOutlet="sectionBody; context: { $implicit: s, c: c }" />
            </details>
          }
        }

        <button tuiIconButton type="button" appearance="secondary" class="fab" iconStart="@tui.list" (click)="openIndex(index)">{{ 'learn.courseindex' | transloco }}</button>
        <dialog #index class="sheet" [attr.aria-label]="'learn.courseindex' | transloco" (click)="$event.target === index && index.close()">
          <div class="sheet-body">
            <header class="sheet-head">
              <h2>{{ 'learn.courseindex' | transloco }}</h2>
              <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.x" (click)="index.close()">{{ 'learn.close' | transloco }}</button>
            </header>
            <ul class="toc">
              @if (cards()) {
                <li>
                  <button type="button" class="toc-row all" [class.on]="tocCurrent() === null" [attr.aria-current]="tocCurrent() === null || null" (click)="jump(null); index.close()">
                    {{ 'learn.allsections' | transloco }}
                  </button>
                </li>
              }
              @for (s of c.sections; track s.id) {
                <li><ng-container *ngTemplateOutlet="tocSection; context: { $implicit: s, root: s, c: c }" /></li>
              }
            </ul>

            <!-- APP course-index sectionTemplate: a section or subsection row, its quizzes once expanded -->
            <ng-template #tocSection let-x let-root="root" let-c="c">
              @let kids = tocItems(x);
              @let open = tocOpen().has(x.id);
              <div class="toc-head" [class.on]="tocCurrent() === x.id" [class.hl]="highlighted(c, x)">
                @if (kids.length) {
                  <button type="button" class="chevron" [class.open]="open" [attr.aria-expanded]="open" [attr.aria-controls]="'exam-toc-' + x.id"
                          [attr.aria-label]="(open ? 'learn.collapse' : 'learn.expand') | transloco" (click)="toggleToc(x.id)">
                    <tui-icon icon="@tui.chevron-right" aria-hidden="true" />
                  </button>
                } @else {
                  <span class="chevron" aria-hidden="true"></span>
                }
                <button type="button" class="toc-row" [attr.aria-current]="tocCurrent() === x.id || null" (click)="jump(root, root === x ? undefined : 'exam-section-' + x.id); index.close()">
                  <span [innerHTML]="x.name"></span>
                </button>
                @if (highlighted(c, x)) { <span class="badge">{{ 'learn.highlighted' | transloco }}</span> }
              </div>
              <ul [id]="'exam-toc-' + x.id">
                @if (open) {
                  @for (i of kids; track $index) {
                    @if (subOf(i); as sub) {
                      <li class="toc-sub"><ng-container *ngTemplateOutlet="tocSection; context: { $implicit: sub, root: root, c: c }" /></li>
                    } @else if (quizOf(i); as q) {
                      <li>
                        <button type="button" class="toc-row quiz" [class.hl]="highlighted(c, x)" (click)="jump(root, 'exam-module-' + q.id); index.close()">
                          <!-- APP: an icon only where completion shows, a blank of its size elsewhere -->
                          @if (c.showcompletionconditions && q.completiondata?.istrackeduser) {
                            @if (quizDone(q.completiondata)) {
                              <tui-icon icon="@tui.circle-check" class="ok" role="img" [attr.aria-label]="'learn.done' | transloco" />
                            } @else if (q.completiondata.state === 3) {
                              <tui-icon icon="@tui.circle-x" class="bad" role="img" [attr.aria-label]="'learn.failed' | transloco" />
                            } @else {
                              <tui-icon icon="@tui.circle" role="img" [attr.aria-label]="'learn.todo' | transloco" />
                            }
                          } @else {
                            <span class="blank" aria-hidden="true"></span>
                          }
                          <span [innerHTML]="q.name"></span>
                          @if (!q.uservisible) { <tui-icon icon="@tui.lock" class="lock" role="img" [attr.aria-label]="'learn.restricted' | transloco" /> }
                        </button>
                      </li>
                    }
                  }
                }
              </ul>
            </ng-template>
          </div>
        </dialog>
      } @else if (page.isLoading()) {
        <div class="state" role="status"><tui-loader size="l" /><span class="sr-only">{{ 'account.loading' | transloco }}</span></div>
      } @else if (error(); as e) {
        @if (e.code !== 'login_required' && e.code !== 'not_enrolled') {
          <div class="state" role="alert">
            <p class="exam-error">{{ 'learn.error_load_contents' | transloco }}</p>
            @if (e.code === 'not_found' || e.code === 'validation') {
              <a routerLink="/categories">{{ 'learn.categories' | transloco }}</a>
            } @else {
              <button tuiButton type="button" appearance="secondary" size="s" (click)="page.reload()">{{ 'account.try_again' | transloco }}</button>
            }
          </div>
        }
      }
    </main>

    <!-- APP course-summary as a side modal: closes on the backdrop, the X or Escape -->
    <dialog #summary class="side" [attr.aria-label]="'learn.course_summary' | transloco" (close)="summaryOpen.set(false)" (click)="$event.target === summary && summary.close()">
      <div class="side-body">
        <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.x" class="side-close" (click)="summary.close()">{{ 'learn.close' | transloco }}</button>
        @if (summaryOpen()) { <exam-course [id]="id()" [modal]="true" /> }
      </div>
    </dialog>

    <!-- APP course-section in single-section mode: the summary, then the quizzes it draws -->
    <ng-template #sectionBody let-s let-c="c">
      @if (s.summary) { <div class="exam-rich summary" [innerHTML]="s.summary"></div> }
      @for (i of s.items; track $index) {
        @if (i.sub; as sub) {
          <div class="sub">
            <h3 [id]="'exam-section-' + sub.id" tabindex="-1" [innerHTML]="sub.name"></h3>
            @for (q of sub.quizzes; track q.id) {
              @if (q.oncoursepage) { <exam-quiz-card [quiz]="q" [showDates]="c.showactivitydates" [showCompletion]="c.showcompletionconditions" /> }
            }
          </div>
        } @else if (i.oncoursepage) {
          <exam-quiz-card [quiz]="i" [showDates]="c.showactivitydates" [showCompletion]="c.showcompletionconditions" />
        }
      }
      @if (!s.summary && !drawn(s).length) { <ng-container *ngTemplateOutlet="empty" /> }
    </ng-template>

    <ng-template #empty>
      <div class="state empty"><tui-icon icon="@tui.layout-grid" aria-hidden="true" /><p>{{ 'learn.nocontentavailable' | transloco }}</p></div>
    </ng-template>
  `,
  styles: `
    .learn { display: grid; gap: 1rem; inline-size: min(100%, 48rem); margin-inline: auto; padding: 4rem 1rem 5rem; }
    .bar { display: flex; align-items: center; justify-content: space-between; }
    .back { display: inline-flex; gap: .25rem; align-items: center; color: var(--tui-text-secondary); text-decoration: none; font-size: .875rem; }
    /* APP index.scss: the course image 72px beside the name */
    .hero { display: flex; gap: 1rem; align-items: center; }
    .image { position: relative; flex: none; display: grid; place-items: center; inline-size: 72px; block-size: 72px; border-radius: 10px; overflow: hidden; color: #fff; font-size: 2rem; }
    .image img { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; object-fit: cover; }
    .names { display: grid; gap: .5rem; flex: 1; }
    h1 { margin: 0; font: 600 1.375rem/1.35 var(--tui-typography-family-display); }
    .progress { display: flex; gap: .5rem; align-items: center; font-size: .8125rem; }
    .progress progress { flex: 1; color: var(--exam-red); }
    /* APP all-sections.scss: the card grid */
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; margin: 0; padding: 20px 0 0; list-style: none; }
    @media (max-width: 640px) { .cards { grid-template-columns: 1fr; } }
    .card { display: grid; block-size: 100%; border: 1px solid var(--tui-border-normal); border-radius: var(--tui-radius-m); overflow: hidden; background: var(--tui-background-base); color: inherit; text-decoration: none; }
    .card:hover { border-color: var(--tui-border-hover); }
    .card:focus-visible { outline: 2px solid var(--tui-border-focus); }
    .media { display: block; aspect-ratio: 16 / 9; background: #f1f3f5; }
    .media img { inline-size: 100%; block-size: 100%; object-fit: cover; }
    .placeholder { display: grid; place-items: center; block-size: 100%; background: linear-gradient(135deg, color-mix(in srgb, var(--exam-red) 12%, transparent), color-mix(in srgb, var(--exam-red) 4%, transparent)); color: var(--exam-red); font-size: 2rem; }
    .card-body { display: grid; gap: .5rem; padding: .75rem; }
    .card-name { font-size: 1rem; font-weight: 600; line-height: 1.35; }
    .excerpt { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; min-block-size: 2.7em; color: var(--tui-text-secondary); font-size: .875rem; }
    .meta { display: flex; flex-wrap: wrap; gap: 8px 14px; color: var(--tui-text-secondary); font-size: .82rem; }
    .meta span { display: inline-flex; gap: .25rem; align-items: center; }
    .card progress { color: var(--exam-red); }
    .single { display: grid; gap: .75rem; }
    .single-head { display: flex; gap: .5rem; align-items: center; justify-content: space-between; }
    h2 { margin: 0; font: 600 1.125rem/1.4 var(--tui-typography-family-display); }
    h3 { margin: .5rem 0 0; font-size: 1rem; font-weight: 600; }
    .summary { font-size: .9375rem; }
    .sub { display: grid; padding-inline-start: .75rem; border-inline-start: 2px solid var(--tui-border-normal); }
    .prevnext { position: sticky; inset-block-end: 0; display: grid; grid-template-columns: 1fr 1fr; gap: .5rem; padding-block: .5rem; background: var(--tui-background-base); }
    .prevnext a { justify-content: center; }
    .accordion { border-block-end: 1px solid var(--tui-border-normal); padding-block: .5rem; }
    .accordion summary { display: flex; gap: .5rem; align-items: center; list-style: none; cursor: pointer; }
    .accordion summary::-webkit-details-marker { display: none; }
    .accordion:not([open]) .toggle { transform: rotate(-90deg); }
    :host-context([dir='rtl']) .accordion:not([open]) .toggle { transform: rotate(90deg); }
    .badge { padding: .125rem .5rem; border-radius: 999px; background: var(--exam-red); color: #fff; font-size: .6875rem; font-weight: 600; }
    .fab { position: fixed; inset-block-end: 1rem; inset-inline-end: 1rem; z-index: 1; box-shadow: 0 2px 8px rgb(0 0 0 / 20%); }
    dialog { padding: 0; border: 0; background: var(--tui-background-base); color: inherit; }
    dialog::backdrop { background: rgb(0 0 0 / 40%); }
    /* APP course-index: a bottom sheet */
    .sheet { margin: auto 0 0; inline-size: 100%; max-inline-size: 100%; max-block-size: 80dvh; border-start-start-radius: 16px; border-start-end-radius: 16px; }
    .sheet-body { padding: .5rem 1rem 1rem; }
    .sheet-head { display: flex; align-items: center; justify-content: space-between; }
    .toc, .toc ul { margin: 0; padding: 0; list-style: none; }
    .toc .toc-sub { padding-inline-start: 1.25rem; }
    .toc-head { display: flex; gap: .25rem; align-items: center; border-radius: 8px; }
    .toc-row { display: flex; flex: 1; gap: .5rem; align-items: center; inline-size: 100%; min-block-size: 2.75rem; padding: .5rem; border: 0; border-radius: 8px; background: none; color: inherit; font: inherit; font-weight: 500; text-align: start; cursor: pointer; }
    .toc-row.quiz { padding-inline-start: 2.75rem; font-weight: 400; font-size: .9375rem; }
    .toc-row:hover { background: var(--tui-background-neutral-1-hover); }
    /* APP course-index.scss: the current row tinted and bold; the highlighted section edged */
    .toc-head.on, .toc-row.all.on { background: color-mix(in srgb, var(--exam-red) 12%, transparent); }
    .toc-head.on .toc-row, .toc-row.all.on { font-weight: 700; }
    .hl { border-inline-start: 3px solid var(--exam-red); }
    .chevron { flex: none; display: grid; place-items: center; inline-size: 2.25rem; block-size: 2.25rem; border: 0; border-radius: 50%; background: none; color: inherit; cursor: pointer; }
    button.chevron:hover { background: var(--tui-background-neutral-1-hover); }
    .chevron tui-icon { font-size: 1rem; transition: transform .2s ease-out; }
    :host-context([dir='rtl']) .chevron tui-icon { transform: scaleX(-1); }
    .chevron.open tui-icon, :host-context([dir='rtl']) .chevron.open tui-icon { transform: rotate(90deg); }
    @media (prefers-reduced-motion: reduce) { .chevron tui-icon { transition: none; } }
    .blank { inline-size: 1rem; }
    .ok { color: #2e7d32; }
    .bad { color: #c62828; }
    .lock { font-size: .875rem; color: var(--tui-text-secondary); }
    /* APP ion-modal side: the end edge, 320px at most */
    .side { margin-block: 0; margin-inline: auto 0; block-size: 100dvh; max-block-size: 100dvh; inline-size: min(calc(100% - 56px), 320px); }
    /* fills the panel: only the backdrop is the dialog itself */
    .side-body { position: relative; min-block-size: 100%; }
    .side-close { position: absolute; inset-block-start: .5rem; inset-inline-end: .5rem; z-index: 1; background: var(--tui-background-base); }
    .state { display: grid; gap: .75rem; justify-items: center; padding-block: 3rem; text-align: center; }
    .state p { margin: 0; }
    .empty tui-icon { font-size: 3rem; color: var(--tui-text-tertiary); }
    .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  `,
})
export class CourseIndexPage {
  protected readonly i18n = inject(I18nService);
  private readonly router = inject(Router);
  private readonly session = inject(Session);
  private readonly injector = inject(Injector);
  private readonly location = inject(Location);
  private readonly store = inject(CartStore);

  /** route `courses/:id/contents` */
  readonly id = input.required<string>();
  /** `?section=<n>`: a cardsections section opened alone */
  readonly section = input<string>();
  /** `?from=my`: opened from My courses, where Back returns (APP: the page stack) */
  readonly from = input<string>();

  /** in the student's own language: Moodle answers in the course's forced one anyway (MDL moodlelib current_language) */
  private readonly url = computed(() => `/api/learn/courses/${encodeURIComponent(this.id())}/contents?lang=${this.i18n.chosen()}`);
  protected readonly page = httpResource<LearnContents>(() => this.url());
  private shown?: { url: string; c: LearnContents };
  protected readonly data = computed(() => {
    if (this.page.hasValue()) return (this.shown = { url: this.url(), c: this.page.value() }).c;
    // the reload of the same request at the end of the line failing keeps the course on screen (the app re-asks for
    // that card alone); any other failed request, such as a language switch, shows the error and Try again
    return this.page.error() && this.shown?.url === this.url() ? this.shown.c : undefined;
  });
  protected readonly error = computed(() => { const e = this.page.error(); return e ? apiError(e) : null; });
  protected readonly cards = computed(() => this.data()?.format === 'cardsections');
  protected readonly selected = computed(() => {
    const n = this.section();
    return this.cards() && n !== undefined ? this.data()?.sections.find((s) => String(s.section) === n) : undefined;
  });
  /** APP course-format.ts:595-610: the nearest sections either side (every kept section can be opened) */
  protected readonly neighbours = computed(() => {
    const all = this.data()?.sections ?? [];
    const i = all.indexOf(this.selected()!);
    return i < 0 ? null : { prev: all[i - 1], next: all[i + 1] };
  });

  private readonly selectedNo = computed(() => this.selected()?.section);

  protected readonly summaryOpen = signal(false);
  /** the course index: the row marked current, and the rows expanded (APP course-index selectedId, expanded) */
  protected readonly tocCurrent = signal<number | null>(null);
  protected readonly tocOpen = signal<ReadonlySet<number>>(new Set());
  protected readonly broken = signal(false);
  protected readonly color = colorOf;
  protected readonly floor = Math.floor;
  protected readonly excerpt = excerpt;
  protected readonly card = sectionCard;
  protected readonly quizDone = quizDone;
  private reloadedAfterEnd = false;
  private forcedFor: number | null = null;

  constructor() {
    effect(() => {
      const code = this.error()?.code;
      if (code === 'login_required') {
        this.session.user.set(null);
        void this.router.navigateByUrl('/login');
      } else if (code === 'not_enrolled') {
        // as the app's course list: a student not enrolled gets the summary
        void this.router.navigate(['/courses', this.id()], { replaceUrl: true, queryParams: { section: null }, queryParamsHandling: 'merge' });
      }
    });
    // APP course-language-helper: once per visit, so a language the student picks here stays
    effect(() => {
      const c = this.data();
      if (!c || this.forcedFor === c.id) return;
      this.forcedFor = c.id;
      untracked(() => this.i18n.force(c.lang));
    });
    inject(DestroyRef).onDestroy(() => this.i18n.force(null));
    // a cart found paid on discard: the status and purchase cards again (APP MF_CART_PAID_EVENT, purchase-options.ts:81)
    const paid = this.store.paid();
    effect(() => {
      if (this.store.paid() !== paid) untracked(() => this.page.reload());
    });
    // a section opened, or back to them all: from the top, as the app's sectionChanged
    effect(() => {
      this.selectedNo();
      untracked(() => window.scrollTo({ top: 0 }));
    });
  }

  /** the line ended: Odoo once more, as the app (a queued renewal may be active now) */
  protected statusEnded(): void {
    if (this.reloadedAfterEnd) return;
    this.reloadedAfterEnd = true;
    this.page.reload();
  }

  protected openSummary(d: HTMLDialogElement): void {
    this.summaryOpen.set(true);
    d.showModal();
  }

  /** the quizzes a section draws: not the stealth ones (APP course-section.html:85) */
  protected drawn(s: LearnSection) {
    return quizzesOf(s).filter((q) => q.oncoursepage);
  }

  /** plain text of Moodle's formatted name, for an aria-label */
  protected text(html: string): string {
    return excerpt(html);
  }

  /** this entry was pushed from the card grid (a card, or the index on the grid): Back returns to it (APP backButtonClicked) */
  protected fromGrid(): boolean {
    return !!(this.location.getState() as { fromGrid?: boolean } | null)?.fromGrid;
  }

  /** back to the card grid: through history when the grid is the entry before, else in place */
  protected allSections(): void {
    if (this.fromGrid()) this.location.back();
    else void this.router.navigate([], { queryParams: { section: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  /** APP course-highlighted: the marked section, not in weeks (its "This week" is left out) nor cardsections (its sheet
   * highlights only All sections, cardsections-format.ts:63-73) */
  protected highlighted(c: LearnContents, s: { section?: number }): boolean {
    return c.format !== 'weeks' && c.format !== 'cardsections' && c.marker > 0 && c.marker === s.section;
  }

  protected openIndex(d: HTMLDialogElement): void {
    // APP course-format getSelectedSectionId: the open section; in a list, the first one still on screen; on the grid none
    const id = this.selected()?.id ?? (this.cards() ? null : this.inView());
    this.tocCurrent.set(id);
    this.tocOpen.set(new Set(id === null ? [] : [id]));
    d.showModal();
    afterNextRender(() => d.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }), { injector: this.injector });
  }

  private inView(): number | null {
    return this.data()?.sections.find((s) => (document.getElementById(`exam-section-${s.id}`)?.getBoundingClientRect().bottom ?? -1) >= 0)?.id ?? null;
  }

  protected toggleToc(id: number): void {
    this.tocOpen.update((open) => {
      const next = new Set(open);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  /** a row's content in the index: its subsections and the quizzes it draws (not the stealth ones) */
  protected tocItems(x: LearnSection | { quizzes: LearnQuiz[] }): LearnItem[] {
    return ('items' in x ? x.items : x.quizzes).filter((i) => 'sub' in i || i.oncoursepage);
  }

  protected subOf(i: LearnItem) {
    return 'sub' in i ? i.sub : null;
  }

  protected quizOf(i: LearnItem): LearnQuiz | null {
    return 'sub' in i ? null : i;
  }

  /**
   * The course index: a section (a card opens it alone; a list shows it), then the subsection or quiz picked, opened if
   * the student closed it (APP setSectionExpanded), scrolled to and focused.
   */
  protected async jump(s: LearnSection | null, target?: string): Promise<void> {
    if (this.cards()) {
      if (!s) return this.allSections();
      // from the grid a new entry, as a card; between sections the same one
      const push = !this.selected();
      await this.router.navigate([], { queryParams: { section: s.section }, queryParamsHandling: 'merge', replaceUrl: !push, state: { fromGrid: push || this.fromGrid() } });
    }
    if (!s) return;
    const id = target ?? `exam-section-${s.id}`;
    // after the render the section change brings, so after its scroll to the top and the dialog giving focus back
    afterNextRender(() => {
      const el = document.getElementById(id);
      const details = el?.closest('details');
      if (details) details.open = true;
      el?.scrollIntoView({ block: 'start' });
      (el?.querySelector<HTMLElement>(':scope > .name') ?? (el instanceof HTMLDetailsElement ? el.querySelector('summary') : el))?.focus({ preventScroll: true });
    }, { injector: this.injector });
  }
}
