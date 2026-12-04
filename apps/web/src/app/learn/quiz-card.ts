import { afterNextRender, ChangeDetectionStrategy, Component, computed, inject, Injector, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiDropdown, TuiIcon } from '@taiga-ui/core';
import { I18nService } from '../core/i18n';
import { Collapsible, FoldToggle } from './collapsible';
import { type LearnQuiz, quizDone, userDate } from './learn';

/**
 * One quiz on the course page, the app's activity card (APP course/components/module): the quiz icon in the
 * assessment colour, the name (a lock when restricted, the card dimmed), Moodle's dates when the course shows them, the
 * completion chip when the course shows its conditions (beside the name from 768px, under the dates on phones), and
 * the description and restriction, folded at 64px on phones. Not a link until the quiz page (X1).
 */
@Component({
  selector: 'exam-quiz-card',
  imports: [Collapsible, FoldToggle, TranslocoPipe, TuiDropdown, TuiIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.dimmed]': '!quiz().visible || !quiz().uservisible', '[id]': "'exam-module-' + quiz().id" },
  template: `
    @let q = quiz();
    <!-- APP mod-icon: Moodle's quiz icon in --activityassessment -->
    <span class="icon" aria-hidden="true"><tui-icon icon="@tui.clipboard-check" /></span>
    <!-- focusable: the course index moves focus here. Not the card: in Safari a click would focus the card around the chip,
         and Taiga's popup would no longer close on a click outside it -->
    <p class="name" tabindex="-1">
      <span [innerHTML]="q.name"></span><span class="sr-only">, {{ 'learn.mod_quiz' | transloco }}</span>
      @if (!q.visible || !q.uservisible) { <tui-icon icon="@tui.lock" class="lock" role="img" [attr.aria-label]="'learn.restricted' | transloco" /> }
    </p>

    @if (completion(); as c) {
      <div class="chip">
        @if (c.isautomatic) {
          <button type="button" class="pill" [class.done]="done()" tuiDropdownAuto [tuiDropdown]="rules" tuiDropdownRole="dialog" (tuiDropdownOpenChange)="opened($event)">
            @if (done()) { <tui-icon icon="@tui.check" aria-hidden="true" /> }
            {{ (done() ? 'learn.done' : 'learn.todo') | transloco }}<span class="caret" aria-hidden="true"></span>
          </button>
        } @else {
          <!-- manual completion: shown, not changed from the web yet -->
          <span class="pill" [class.done]="done()">
            @if (done()) { <tui-icon icon="@tui.check" aria-hidden="true" /> }
            {{ (done() ? 'learn.completion_manual_done' : 'learn.completion_manual_markdone') | transloco }}
          </span>
        }
      </div>
    }

    @if (showDates() && q.dates.length) {
      <div class="dates">
        @for (d of q.dates; track $index) { <span><strong>{{ d.label }}</strong> {{ date(d.timestamp) }}</span> }
      </div>
    }

    @if (q.description || q.availability) {
      <div class="more">
        <div examCollapsible [foldAt]="64" #more="examCollapsible">
          @if (q.description) { <div class="exam-rich" [innerHTML]="q.description"></div> }
          @if (q.availability) {
            <div class="availability"><tui-icon icon="@tui.lock" aria-hidden="true" /><div class="exam-rich" [innerHTML]="q.availability"></div></div>
          }
        </div>
        @if (more.enabled()) { <exam-fold-toggle [fold]="more" /> }
      </div>
    }

    <ng-template #rules>
      <div class="rules">
        <h2 [id]="'exam-rules-' + quiz().id" tabindex="-1">{{ 'learn.youmust' | transloco }}</h2>
        @for (r of completion()?.details ?? []; track r.rulename) {
          <p>
            @if (r.status === 1 || r.status === 2) {
              <tui-icon icon="@tui.check" class="ok" aria-hidden="true" /><span class="sr-only">{{ 'learn.completion_done' | transloco }}</span>
            } @else if (r.status === 3) {
              <tui-icon icon="@tui.x" class="bad" aria-hidden="true" /><span class="sr-only">{{ 'learn.completion_failed' | transloco }}</span>
            } @else {
              <span class="dot" aria-hidden="true"></span><span class="sr-only">{{ 'learn.completion_todo' | transloco }}</span>
            }
            {{ r.description }}
          </p>
        } @empty {
          <p>{{ 'learn.emptyconditionsinfo' | transloco }}</p>
        }
      </div>
    </ng-template>
  `,
  styles: `
    :host { display: grid; grid-template-columns: 2rem 1fr auto; grid-template-areas: 'icon name chip' 'dates dates dates' 'more more more'; gap: .25rem .5rem; padding: .5rem 0; border-block-end: 1px solid var(--tui-border-normal); }
    :host(:last-child) { border-block-end: 0; }
    :host(.dimmed) { opacity: .7; }
    /* APP: under 768px the completion goes below the dates */
    @media (max-width: 767.98px) { :host { grid-template-areas: 'icon name name' 'dates dates dates' 'chip chip chip' 'more more more'; } }
    .icon { grid-area: icon; display: grid; place-items: center; inline-size: 2rem; block-size: 2rem; border-radius: 6px; color: #f90086; font-size: 1.25rem; }
    .name { grid-area: name; align-self: center; margin: 0; font-weight: 500; }
    .lock { font-size: .875rem; margin-inline-start: .25rem; color: var(--tui-text-secondary); }
    .chip { grid-area: chip; align-self: center; }
    .pill { display: inline-flex; gap: .25rem; align-items: center; block-size: 2rem; padding-inline: .75rem; border: 1px solid var(--tui-border-normal); border-radius: 999px; background: none; color: inherit; font: inherit; font-size: .875rem; cursor: default; }
    button.pill { cursor: pointer; }
    /* the app's success green on its tint is 4.25:1; a darker one keeps the look at AA (6.5:1) */
    .pill.done { border-color: transparent; background: color-mix(in srgb, #2e7d32 14%, transparent); color: #1b5e20; }
    .caret { border-inline: 5px solid transparent; border-block-start: 5px solid currentColor; }
    .dates { grid-area: dates; display: flex; flex-wrap: wrap; gap: .5rem; font-size: .875rem; }
    .more { grid-area: more; display: grid; }
    .availability { display: flex; gap: .5rem; align-items: flex-start; margin-block-start: .5rem; padding: .5rem; border-radius: 8px; background: #e2e5e9; font-size: .875rem; }
    .rules { padding: .75rem 1rem; max-inline-size: 20rem; }
    .rules h2 { margin: 0 0 .5rem; font-size: 1rem; font-weight: 600; }
    .rules p { display: flex; gap: .5rem; align-items: center; margin: .25rem 0; font-size: .875rem; }
    .ok { color: #2e7d32; }
    .bad { color: #c62828; }
    .dot { inline-size: .375rem; block-size: .375rem; margin-inline: .3rem; border-radius: 50%; background: currentColor; }
    .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  `,
})
export class QuizCard {
  readonly quiz = input.required<LearnQuiz>();
  /** the course's "Show activity dates" */
  readonly showDates = input(false);
  /** the course's "Show activity completion conditions" */
  readonly showCompletion = input(false);

  private readonly i18n = inject(I18nService);
  /** APP module.ts:176-183: a tracked student, a quiz they may enter, the course showing conditions */
  protected readonly completion = computed(() => {
    const q = this.quiz();
    return this.showCompletion() && q.uservisible && q.completiondata?.istrackeduser ? q.completiondata : null;
  });
  protected readonly done = computed(() => quizDone(this.completion()));
  private readonly injector = inject(Injector);

  /** the popup is a dialog: named by its heading, and focus moves in, as the app's popover takes it (Escape gives it back) */
  protected opened(open: boolean): void {
    if (!open) return;
    afterNextRender(() => {
      const h = document.getElementById(`exam-rules-${this.quiz().id}`);
      h?.closest('tui-dropdown')?.setAttribute('aria-labelledby', h.id);
      h?.focus();
    }, { injector: this.injector });
  }

  /** APP reminders date: core.strftimedatetime, no weekday */
  protected date(seconds: number): string {
    return userDate(seconds, this.i18n.lang(), false);
  }
}
