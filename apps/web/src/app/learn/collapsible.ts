import { afterNextRender, booleanAttribute, ChangeDetectionStrategy, Component, Directive, ElementRef, inject, input, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';

/** APP core/directives/collapsible-item.ts defaultMaxHeight */
const MAX_HEIGHT = 80;
/** the app's sm breakpoint, as styles.scss `.exam-folded` */
const NARROW = '(max-width: 575.98px)';
let ids = 0;

/**
 * APP collapsible-item: on phones (under 576px, as the app's media-breakpoint-down(sm)) Moodle HTML as tall as the limit
 * or taller opens folded at it under a fade (moodle.config.json collapsibleItemsExpanded: false); 80px, an activity's
 * 64px (`foldAt`). Wider, it is shown whole and the toggle is hidden. The page puts
 * <exam-fold-toggle> after it; a click on the text toggles too, as the app's elementClicked, but not on a link inside or
 * when text is being selected. Measured once rendered, again when an image inside loads and when the window resizes (a
 * phone turned), as the app. The `.exam-folded` style is
 * global: it sits next to `.exam-rich` in styles.scss.
 */
@Directive({
  selector: '[examCollapsible]',
  exportAs: 'examCollapsible',
  host: {
    '[id]': 'id',
    '[class.exam-folded]': 'enabled() && folded()',
    '[style.--exam-fold.px]': 'foldAt()',
    '(click)': 'clicked($event)',
    '(window:resize)': 'measure()',
  },
})
export class Collapsible {
  /** false: never folds (a custom field that is not a textarea) */
  readonly examCollapsible = input(true, { transform: booleanAttribute });
  readonly foldAt = input(MAX_HEIGHT);
  readonly id = `exam-fold-${++ids}`;
  /** tall enough to fold: the page shows the toggle */
  readonly enabled = signal(false);
  readonly folded = signal(true);
  private readonly el: HTMLElement = inject(ElementRef).nativeElement;

  constructor() {
    afterNextRender(() => {
      this.measure();
      this.el.addEventListener('load', () => this.measure(), true);
    });
  }

  /** scrollHeight is the whole height even while folded */
  protected measure(): void {
    this.enabled.set(this.examCollapsible() && this.el.scrollHeight >= this.foldAt());
  }

  toggle(): void {
    this.folded.update((f) => !f);
  }

  protected clicked(e: MouseEvent): void {
    if (!this.enabled() || !matchMedia(NARROW).matches || (e.target as Element).closest('a') || getSelection()?.toString()) return;
    // an activity's text sits on its card: the tap folds the text, it does not open the activity (APP :278-293)
    e.stopPropagation();
    this.toggle();
  }
}

/** APP collapsible-item's toggle: the arrow, with "Show more..." / "Show less..." for screen readers */
@Component({
  selector: 'exam-fold-toggle',
  imports: [TranslocoPipe, TuiIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" [attr.aria-controls]="fold().id" [attr.aria-expanded]="!fold().folded()" (click)="fold().toggle(); $event.stopPropagation()">
      <tui-icon [icon]="fold().folded() ? '@tui.chevron-down' : '@tui.chevron-up'" aria-hidden="true" />
      <span class="sr-only">{{ (fold().folded() ? 'learn.show_more' : 'learn.show_less') | transloco }}</span>
    </button>
  `,
  styles: `
    :host { justify-self: end; }
    @media (min-width: 576px) { :host { display: none; } }
    button { display: grid; place-items: center; inline-size: 2rem; block-size: 2rem; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--tui-text-secondary); cursor: pointer; }
    button:focus-visible { outline: 2px solid var(--tui-border-focus); }
    .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  `,
})
export class FoldToggle {
  readonly fold = input.required<Collapsible>();
}
