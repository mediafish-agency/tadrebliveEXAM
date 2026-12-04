import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiChevron, TuiSelect } from '@taiga-ui/kit';
import { apiError } from '../core/api';
import { I18nService } from '../core/i18n';
import { Session } from '../core/session';
import { CourseCard } from './course-card';
import { type LearnMyCourse, MY_FILTERS, MY_SORTS, type MyFilter, myCourses, type MySort, shortnameSort } from './learn';

const FILTER_KEY = 'exam.my.filter';
const SORT_KEY = 'exam.my.sort';

/**
 * the choice kept in this browser, as the app keeps it on the device (APP myoverview.ts saveFilters, saveSort): `none` when
 * nothing is kept, `unknown` when the kept value is not offered (APP myoverview.ts:581-586, getFirstActiveFilter)
 */
function stored<T extends string>(key: string, allowed: readonly T[], none: T, unknown: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? none : allowed.includes(v as T) ? (v as T) : unknown;
  } catch {
    return none;
  }
}
/** the search, kept while the site stays open, as the app's tab keeps its page (APP myoverview.ts:466-476); per student */
let kept = { user: 0, text: '' };

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // private mode: the choice lasts this visit
  }
}

/**
 * My courses (S5), the app's My courses tab: the myoverview block (APP addons/block/myoverview, upstream) with the
 * chosen courses the student is enrolled in, as `card` items. Its filter (In progress by default), its search in the
 * course names and its sort run here, as on the device; filter and sort are kept in this browser. A card opens the
 * course (S4). Every visit asks the server again, so a course bought a moment ago shows once Moodle enrols the student.
 */
@Component({
  selector: 'exam-my-courses',
  imports: [CourseCard, FormsModule, RouterLink, TranslocoPipe, TuiButton, TuiChevron, TuiDataList, TuiDropdown, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiSelect, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="learn">
      <h1>{{ 'learn.my_courses' | transloco }}</h1>

      @if (page.isLoading()) {
        <div class="state" role="status"><tui-loader size="l" /><span class="sr-only">{{ 'account.loading' | transloco }}</span></div>
      } @else if (failed()) {
        <div class="state" role="alert">
          <p class="exam-error">{{ 'learn.error_load_course' | transloco }}</p>
          <button tuiButton type="button" appearance="secondary" size="s" (click)="page.reload()">{{ 'account.try_again' | transloco }}</button>
        </div>
      } @else {
        <h2 class="sr-only">{{ 'learn.courses' | transloco }}</h2>
        @if (all().length) {
          <!-- APP addon-block-myoverview.html:29-129: the filter, the search, the sort; under md the search has a row of its own above them (:30-36) -->
          <div class="tools">
            <tui-textfield iconStart="@tui.search" class="search narrow">
              <input tuiInput type="search" [placeholder]="'learn.filter_my_courses' | transloco" [attr.aria-label]="'learn.filter_my_courses' | transloco" [ngModel]="text()" (ngModelChange)="search($event)" />
            </tui-textfield>
            <tui-textfield tuiChevron class="filter" [stringify]="optionName()">
              <label tuiLabel for="my-filter">{{ 'learn.filter_my_courses' | transloco }}</label>
              <input tuiSelect id="my-filter" [ngModel]="filter()" (ngModelChange)="pick(FILTER_KEY, filter, $event)" />
              <tui-data-list *tuiDropdown>
                @for (f of filters; track f) { <button tuiOption type="button" [value]="f">{{ names[f] | transloco }}</button> }
              </tui-data-list>
            </tui-textfield>
            <tui-textfield iconStart="@tui.search" class="search wide">
              <input tuiInput type="search" [placeholder]="'learn.filter_my_courses' | transloco" [attr.aria-label]="'learn.filter_my_courses' | transloco" [ngModel]="text()" (ngModelChange)="search($event)" />
            </tui-textfield>
            <tui-textfield tuiChevron iconStart="@tui.arrow-down-wide-narrow" class="sort" [stringify]="optionName()">
              <label tuiLabel for="my-sort">{{ 'learn.sort_by' | transloco }}</label>
              <input tuiSelect id="my-sort" [ngModel]="sort()" (ngModelChange)="pick(SORT_KEY, chosenSort, $event)" />
              <tui-data-list *tuiDropdown>
                @for (k of sorts(); track k) { <button tuiOption type="button" [value]="k">{{ names[k] | transloco }}</button> }
              </tui-data-list>
            </tui-textfield>
          </div>
          <!-- a filter or a search changes the list: say what it shows now -->
          <p class="sr-only" role="status">{{ shown().length ? ('learn.there_are_courses' | transloco: { count: shown().length }) : ('learn.no_result' | transloco) }}</p>
        }

        @if (shown().length) {
          <div class="courses">
            @for (c of shown(); track c.id) {
              <!-- APP course-list-item openCourse: an enrolled course opens its index -->
              <a class="course-link" [routerLink]="['/courses', c.id, 'contents']" [queryParams]="{ from: 'my' }"><exam-course-card [course]="c" /></a>
            }
          </div>
        } @else {
          <!-- APP addon-block-myoverview.html:132-159; the app's buttons open its course search, the web browses the categories -->
          <div class="state empty">
            <tui-icon icon="@tui.graduation-cap" aria-hidden="true" />
            @if (all().length) {
              <h3 class="lead">{{ 'learn.no_result' | transloco }}</h3>
              <p>{{ 'learn.no_result_description' | transloco }}</p>
              <a tuiButton appearance="outline" size="s" routerLink="/categories">{{ 'learn.search_available_courses' | transloco }}</a>
            } @else {
              <h3 class="lead">{{ 'learn.no_courses_enrolled' | transloco }}</h3>
              <p>{{ 'learn.no_courses_enrolled_description' | transloco }}</p>
              <a tuiButton appearance="outline" size="s" routerLink="/categories">{{ 'learn.browse_all_courses' | transloco }}</a>
            }
          </div>
        }
      }
    </main>
  `,
  styles: `
    .learn { display: grid; gap: 1.5rem; inline-size: min(100%, 72rem); margin-inline: auto; padding: 4rem 1rem 2rem; }
    h1 { margin: 0; font: 600 1.5rem/1.35 var(--tui-typography-family-display); }
    .tools { display: flex; flex-wrap: wrap; gap: .75rem; align-items: center; }
    /* wide enough for the longest option, the Arabic "last accessed" */
    .filter, .sort { flex: 0 1 17rem; }
    .search { flex: 1 1 10rem; }
    @media (min-width: 768px) { .narrow { display: none; } }
    @media (max-width: 767.98px) { .wide { display: none; } .filter, .sort, .search { flex: 1 1 100%; } }
    .courses { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr)); }
    .course-link { display: grid; border-radius: var(--tui-radius-l); color: inherit; text-decoration: none; }
    .course-link:focus-visible { outline: 2px solid var(--tui-border-focus); outline-offset: 2px; }
    .state { display: grid; gap: .75rem; justify-items: center; padding-block: 3rem; text-align: center; }
    .state p { margin: 0; }
    .empty { color: var(--tui-text-secondary); }
    .empty tui-icon { font-size: 3rem; }
    .empty .lead { margin: 0; color: var(--tui-text-primary); font: 600 1rem/1.5 var(--tui-typography-family-text); }
    .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  `,
})
export class MyCoursesPage {
  protected readonly i18n = inject(I18nService);
  private readonly router = inject(Router);
  private readonly session = inject(Session);

  protected readonly FILTER_KEY = FILTER_KEY;
  protected readonly SORT_KEY = SORT_KEY;
  protected readonly names: Record<string, string> = { ...MY_FILTERS, ...MY_SORTS };
  protected readonly filters = Object.keys(MY_FILTERS) as MyFilter[];

  protected readonly page = httpResource<{ courses: LearnMyCourse[] }>(() => `/api/learn/courses?lang=${this.i18n.lang()}`);
  private readonly error = computed(() => { const e = this.page.error(); return e ? apiError(e) : null; });
  protected readonly failed = computed(() => !!this.error() && this.error()?.code !== 'login_required');
  protected readonly all = computed(() => (this.page.hasValue() ? this.page.value().courses : []));

  /** APP myoverview.ts:89, 98: In progress and Course name unless this browser keeps another choice */
  protected readonly filter = signal<MyFilter>(stored(FILTER_KEY, this.filters, 'inprogress', 'all'));
  protected readonly chosenSort = signal<MySort>(stored(SORT_KEY, Object.keys(MY_SORTS) as MySort[], 'fullname', 'fullname'));
  /** a full reload clears it, as the app's loadFilters does (APP myoverview.ts:362) */
  protected readonly text = signal(kept.user === this.session.user()?.id ? kept.text : '');

  protected readonly sorts = computed<MySort[]>(() => (shortnameSort(this.all()) ? ['fullname', 'shortname', 'lastaccess'] : ['fullname', 'lastaccess']));
  /** a kept short-name sort falls back to the course name once Moodle stops showing short names (APP myoverview.ts:339-342) */
  protected readonly sort = computed<MySort>(() => (this.sorts().includes(this.chosenSort()) ? this.chosenSort() : 'fullname'));
  protected readonly shown = computed(() => myCourses(this.all(), this.filter(), this.text(), this.sort(), Date.now()));

  /** the selects show the chosen option's words in the current language */
  protected readonly optionName = computed(() => {
    const words = Object.fromEntries(Object.entries(this.names).map(([k, key]) => [k, this.i18n.t(key)]));
    return (k: string) => words[k] ?? '';
  });

  constructor() {
    effect(() => {
      if (this.error()?.code !== 'login_required') return;
      this.session.user.set(null);
      void this.router.navigateByUrl('/login');
    });
  }

  protected search(text: string): void {
    this.text.set(text);
    kept = { user: this.session.user()?.id ?? 0, text };
  }

  protected pick<T extends string>(key: string, target: { set(v: T): void }, value: T | null): void {
    if (value === null) return;
    target.set(value);
    store(key, value);
  }
}
