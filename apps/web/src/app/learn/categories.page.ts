import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiBadge, TuiSwitch } from '@taiga-ui/kit';
import { apiError } from '../core/api';
import { I18nService } from '../core/i18n';
import { Session } from '../core/session';
import { CourseCard } from './course-card';
import { colorOf, type LearnPage } from './learn';

/**
 * The course categories, the app's page (APP core/features/courses/pages/categories categories.html/.ts): the category's
 * name and description, its sub-category tiles, its course cards, and "Show only my courses" (kept in `?enrolled=1` and
 * carried into sub-categories, as the app's `enrolled` route param). The server keeps only the chosen courses' branches.
 */
@Component({
  selector: 'exam-categories',
  imports: [CourseCard, FormsModule, RouterLink, TranslocoPipe, TuiBadge, TuiButton, TuiIcon, TuiLoader, TuiSwitch],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let p = data();
    <main class="learn">
      <div class="head">
        @if (id()) {
          <a class="back" [routerLink]="up()" [queryParams]="mine()">
            <tui-icon [icon]="i18n.isRtl() ? '@tui.arrow-right' : '@tui.arrow-left'" aria-hidden="true" />{{ 'common.back' | transloco }}
          </a>
        }
        <div class="title">
          @if (p?.category; as c) { <h1 [innerHTML]="c.name"></h1> } @else { <h1>{{ 'learn.categories' | transloco }}</h1> }
          <label class="only">
            <input tuiSwitch type="checkbox" size="s" [ngModel]="onlyMine()" (ngModelChange)="filter($event)" />
            {{ 'learn.show_only_enrolled' | transloco }}
          </label>
        </div>
        @if (p?.category?.description; as d) { <div class="description exam-rich" [innerHTML]="d"></div> }
      </div>

      @if (page.isLoading()) {
        <div class="state" role="status"><tui-loader size="l" /><span class="sr-only">{{ 'account.loading' | transloco }}</span></div>
      } @else if (failed()) {
        <div class="state" role="alert">
          <p class="exam-error">{{ 'learn.error_load' | transloco }}</p>
          <button tuiButton type="button" appearance="secondary" size="s" (click)="page.reload()">{{ 'account.try_again' | transloco }}</button>
        </div>
      } @else if (!tiles().length && !courses().length) {
        <div class="state empty">
          <tui-icon icon="@tui.graduation-cap" aria-hidden="true" />
          <p>{{ 'learn.no_courses' | transloco }}</p>
        </div>
      } @else {
        @if (tiles().length) {
          <section>
            <h2>{{ 'learn.categories' | transloco }}</h2>
            <div class="tiles">
              @for (t of tiles(); track t.id) {
                <a class="tile" [routerLink]="['/categories', t.id]" [queryParams]="mine()">
                  <div class="thumb" [style.background]="color(t.id)">
                    @if (t.image && !broken().has(t.id)) {
                      <img [src]="t.image" alt="" loading="lazy" (error)="hide(t.id)" />
                    } @else {
                      <tui-icon icon="@tui.folder" aria-hidden="true" />
                    }
                  </div>
                  <div class="tile-name">
                    <span [innerHTML]="t.name"></span>
                    @if (!onlyMine() && t.course_count > 0) {
                      <span tuiBadge appearance="neutral" size="s">
                        <span aria-hidden="true">{{ t.course_count }}</span>
                        <span class="sr-only">{{ 'learn.there_are_courses' | transloco: { count: t.course_count } }}</span>
                      </span>
                    }
                  </div>
                </a>
              }
            </div>
          </section>
        }
        @if (courses().length) {
          <section>
            <h2>{{ (onlyMine() ? 'learn.my_courses' : 'learn.courses') | transloco }}</h2>
            <div class="courses">
              @for (c of courses(); track c.id) {
                <!-- APP course-list-item: enrolled opens the course, otherwise its summary -->
                <a class="course-link" [routerLink]="c.enrolled ? ['/courses', c.id, 'contents'] : ['/courses', c.id]" [queryParams]="mine()"><exam-course-card [course]="c" /></a>
              }
            </div>
          </section>
        }
      }
    </main>
  `,
  styles: `
    .learn { display: grid; gap: 1.5rem; inline-size: min(100%, 72rem); margin-inline: auto; padding: 4rem 1rem 2rem; }
    .head { display: grid; gap: .75rem; }
    .back { display: inline-flex; gap: .25rem; align-items: center; justify-self: start; color: var(--tui-text-secondary); text-decoration: none; font-size: .875rem; }
    .title { display: flex; flex-wrap: wrap; gap: .75rem 1.5rem; align-items: center; justify-content: space-between; }
    h1 { margin: 0; font: 600 1.5rem/1.35 var(--tui-typography-family-display); }
    .only { display: inline-flex; gap: .5rem; align-items: center; font-size: .875rem; cursor: pointer; }
    .description { color: var(--tui-text-secondary); font-size: .9375rem; }
    h2 { margin: 0 0 .75rem; font: 600 1.125rem/1.4 var(--tui-typography-family-display); }
    .tiles { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); }
    .courses { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr)); }
    .tile { overflow: hidden; border-radius: var(--tui-radius-l); background: var(--tui-background-base); color: inherit; text-decoration: none; box-shadow: 0 1px 2px rgb(0 0 0 / 6%), 0 8px 24px rgb(0 0 0 / 6%); }
    .tile:focus-visible, .course-link:focus-visible { outline: 2px solid var(--tui-border-focus); outline-offset: 2px; }
    /* grid: the card stretches to the row's height, as before it was a link */
    .course-link { display: grid; border-radius: var(--tui-radius-l); color: inherit; text-decoration: none; }
    /* APP categories.scss .core-category-thumb: 16:9, the image or the colour with a folder */
    .thumb { position: relative; display: grid; place-items: center; aspect-ratio: 16 / 9; color: #fff; font-size: 2.5rem; }
    .thumb img { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; object-fit: cover; }
    .tile-name { display: flex; gap: .5rem; align-items: center; justify-content: space-between; padding: .75rem 1rem; font-weight: 500; }
    .state { display: grid; gap: .75rem; justify-items: center; padding-block: 3rem; text-align: center; }
    .state p { margin: 0; }
    .empty { color: var(--tui-text-secondary); }
    .empty tui-icon { font-size: 3rem; }
    .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  `,
})
export class CategoriesPage {
  protected readonly i18n = inject(I18nService);
  private readonly router = inject(Router);
  private readonly session = inject(Session);

  /** route `categories/:id`; none on the root */
  readonly id = input<string>();
  /** `?enrolled=1`: "Show only my courses" */
  readonly enrolled = input<string>();

  /** the page in the chosen language (the session's language is the one at login); a new id or language refetches */
  protected readonly page = httpResource<LearnPage>(
    () => `/api/learn/categories${this.id() ? `/${encodeURIComponent(this.id()!)}` : ''}?lang=${this.i18n.lang()}`,
  );
  protected readonly data = computed(() => (this.page.hasValue() ? this.page.value() : undefined));
  private readonly error = computed(() => { const e = this.page.error(); return e ? apiError(e) : null; });
  /** not_found (no chosen course in that branch) and a malformed id show the empty box, as an empty category in the app */
  protected readonly failed = computed(() => !['not_found', 'validation', 'login_required', undefined].includes(this.error()?.code));

  protected readonly onlyMine = computed(() => this.enrolled() === '1');
  protected readonly mine = computed(() => (this.onlyMine() ? { enrolled: 1 } : {}));
  protected readonly tiles = computed(() => this.data()?.categories ?? []);
  /** APP categories.ts filterEnrolled: the courses the student is enrolled in */
  protected readonly courses = computed(() => {
    const all = this.data()?.courses ?? [];
    return this.onlyMine() ? all.filter((c) => c.enrolled) : all;
  });
  protected readonly up = computed(() => { const parent = this.data()?.category?.parent; return parent ? ['/categories', parent] : ['/categories']; });

  /** tiles whose image failed: the folder shows (APP categories.ts onImageError) */
  protected readonly broken = signal(new Set<number>());
  protected readonly color = colorOf;

  constructor() {
    effect(() => {
      if (this.error()?.code !== 'login_required') return;
      this.session.user.set(null);
      void this.router.navigateByUrl('/login');
    });
  }

  protected filter(on: boolean): void {
    void this.router.navigate([], { queryParams: { enrolled: on ? 1 : null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  protected hide(id: number): void {
    this.broken.update((s) => new Set(s).add(id));
  }
}
