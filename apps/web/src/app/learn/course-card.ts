import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiChip, TuiProgress } from '@taiga-ui/kit';
import { I18nService } from '../core/i18n';
import { colorOf, type LearnCourse, money, userDate } from './learn';

/** APP CoreEnrolInfoIcon per kind (enrol/self, enrol/guest getInfoIcons; enrol-helper getEnrolmentIcons), in Taiga's icons */
const ENROL_ICONS = {
  self: { icon: '@tui.log-in', label: 'learn.enrol_self' },
  self_key: { icon: '@tui.key', label: 'learn.enrol_self' },
  guest: { icon: '@tui.lock-open', label: 'learn.guest_access' },
  guest_key: { icon: '@tui.key', label: 'learn.guest_access_password' },
  browser: { icon: '@tui.external-link', label: 'learn.other_enrolments' },
  locked: { icon: '@tui.lock', label: 'learn.not_enrollable' },
} as const;

/**
 * A course card, the app's `cardwithenrol` layout (APP courses/components/course-list-item, core-courses-course-list-item
 * .html): cover image or colour, short name when the display name differs, full name, category chip, teachers, start
 * date, per-group price rows when not enrolled, the progress bar when enrolled, dimmed when the student hid the course.
 */
@Component({
  selector: 'exam-course-card',
  imports: [TranslocoPipe, TuiChip, TuiIcon, TuiProgress],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let c = course();
    <article class="card" [class.dimmed]="c.hidden">
      <div class="cover" [style.background]="color(c.id)">
        @if (c.image && !broken()) { <img [src]="c.image" alt="" loading="lazy" (error)="broken.set(true)" /> }
      </div>
      <div class="body">
        @if (c.displayname && c.shortname && c.fullname !== c.displayname) { <p class="short" [innerHTML]="c.shortname"></p> }
        <h3 class="name">
          @if (c.favourite) {
            <tui-icon icon="@tui.star" class="star" role="img" [attr.aria-label]="'learn.favourite' | transloco" />
            <span class="sr-only">{{ 'learn.aria_favourite' | transloco }}</span>
          }
          <span class="sr-only">{{ 'learn.course_name' | transloco }}</span><span [innerHTML]="c.fullname"></span>
          @if (!c.enrolled) {
            @for (k of c.enrol_icons; track k) {
              <tui-icon class="enrol" role="img" [icon]="enrolIcons[k].icon" [attr.title]="enrolIcons[k].label | transloco" [attr.aria-label]="enrolIcons[k].label | transloco" />
            }
          }
        </h3>
        @if (c.category_name) {
          <span tuiChip appearance="primary" size="xs" class="chip">
            <span class="sr-only">{{ 'learn.course_category' | transloco }}</span><span [innerHTML]="c.category_name"></span>
          </span>
        }
        @for (t of c.teachers; track $index) {
          <p class="info"><tui-icon icon="@tui.presentation" aria-hidden="true" /><span class="sr-only">{{ 'learn.teachers' | transloco }}</span>{{ t }}</p>
        }
        @if (c.startdate) {
          <p class="info"><tui-icon icon="@tui.calendar-days" aria-hidden="true" /><span class="sr-only">{{ 'learn.start_date' | transloco }}</span>{{ date(c.startdate) }}</p>
        }
        @if (!c.enrolled) {
          @for (p of c.prices; track $index) {
            <p class="info price">
              <tui-icon icon="@tui.banknote" aria-hidden="true" />
              @if (p.group_name) { <span class="group">{{ p.group_name }}</span> }
              <span class="amount">{{ amount(p.total_amount) }} {{ p.currency_symbol }}</span>
            </p>
          }
        }
        @if (c.progress !== null) {
          <label class="progress">
            <span class="sr-only">{{ 'learn.course_progress' | transloco }}</span>
            <progress tuiProgressBar size="s" max="100" [value]="c.progress"></progress>
            <span>{{ floor(c.progress) }}%</span>
          </label>
        }
      </div>
    </article>
  `,
  styles: `
    :host { display: block; }
    .card { block-size: 100%; overflow: hidden; border-radius: var(--tui-radius-l); background: var(--tui-background-base); box-shadow: 0 1px 2px rgb(0 0 0 / 6%), 0 8px 24px rgb(0 0 0 / 6%); }
    .card.dimmed { opacity: .6; }
    /* APP course-image.scss: a 5:2 cover */
    .cover { position: relative; aspect-ratio: 5 / 2; }
    .cover img { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; object-fit: cover; }
    .body { display: grid; gap: .25rem; justify-items: start; padding: .875rem 1rem 1rem; }
    .short { margin: 0; font-size: .75rem; color: var(--tui-text-secondary); }
    .name { margin: 0 0 .25rem; font: 600 1rem/1.4 var(--tui-typography-family-display); }
    .name tui-icon { font-size: 1rem; vertical-align: -.125em; }
    .star { color: var(--tui-status-warning); margin-inline-end: .25rem; }
    .enrol { color: var(--tui-text-secondary); margin-inline-start: .375rem; }
    .chip { margin-block-end: .25rem; }
    .info { display: flex; gap: .375rem; align-items: center; justify-self: stretch; margin: .125rem 0; font-size: .8125rem; color: var(--tui-text-secondary); }
    .info tui-icon { flex-shrink: 0; font-size: .875rem; }
    .price { color: var(--tui-text-primary); }
    .price .group { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tui-text-secondary); }
    .price .amount { margin-inline-start: auto; font-weight: 600; white-space: nowrap; }
    .progress { display: flex; gap: .5rem; align-items: center; justify-self: stretch; margin-block-start: .5rem; font-size: .8125rem; }
    .progress progress { flex: 1; color: var(--exam-red); }
    .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  `,
})
export class CourseCard {
  private readonly i18n = inject(I18nService);
  readonly course = input.required<LearnCourse>();
  /** the cover failed to load: the colour shows (APP course-image) */
  protected readonly broken = signal(false);
  protected readonly color = colorOf;
  /** APP core-progress-bar: Math.floor */
  protected readonly floor = Math.floor;
  protected readonly enrolIcons = ENROL_ICONS;

  protected date(seconds: number): string {
    return userDate(seconds, this.i18n.lang());
  }

  protected amount(n: number): string {
    return money(n);
  }
}
