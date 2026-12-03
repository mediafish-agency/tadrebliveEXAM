// Copied from ECMS Pro apps/web/src/app/shared/site-editor/editor-ui.ts (commit 22554e87), unchanged.
/**
 * Small pieces the site editor repeats: the completeness dots per language, the publish-state chip, the save state
 * line and the character counter. Texts come from the `cms` translation scope (the host page provides it).
 */
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiStatus } from '@taiga-ui/kit';
import { TID, type CmsPublishState, type Lang } from '@exam/shared';
import { I18nService } from '../../core/i18n/i18n.service';
import { AppDatePipe, NumPipe } from '../../core/i18n/pipes';
import type { SaveState } from './draft-saver';
import type { Completeness } from './inspector-model';

/** «ع ●  EN ●»: one dot per offered language — filled = complete, hollow amber = something required is empty. */
@Component({
  selector: 'ecms-lang-dots',
  imports: [TranslocoPipe],
  template: `
    @for (d of dots(); track d.lang) {
      @if (d.state !== 'off') {
        <span class="dot" [attr.data-state]="d.state" [attr.data-lang]="d.lang"
              [attr.title]="('cms.dots.' + d.lang + '.' + d.state) | transloco">
          <span class="code" aria-hidden="true">{{ d.lang === 'ar' ? 'ع' : 'EN' }}</span><span class="mark" aria-hidden="true"></span>
          <span class="sr">{{ ('cms.dots.' + d.lang + '.' + d.state) | transloco }}</span>
        </span>
      }
    }
  `,
  styles: `
    :host { display: inline-flex; gap: 6px; align-items: center; flex: none; }
    .dot { display: inline-flex; align-items: center; gap: 3px; font: 500 11px/1 var(--ecms-font); color: var(--ecms-text-3); }
    .code { min-inline-size: 1.4em; text-align: center; }
    .mark { inline-size: 8px; block-size: 8px; border-radius: 50%; background: var(--ecms-ok); }
    .dot[data-state='missing'] .mark { background: transparent; box-shadow: inset 0 0 0 2px var(--ecms-warn); }
    .dot[data-state='missing'] { color: var(--ecms-warn); }
    .sr { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LangDots {
  readonly ar = input<Completeness>('off');
  readonly en = input<Completeness>('off');
  protected readonly dots = computed(() => [{ lang: 'ar' as Lang, state: this.ar() }, { lang: 'en' as Lang, state: this.en() }]);
}

const CHIP: Record<CmsPublishState, { appearance: string; icon: string }> = {
  draft: { appearance: 'neutral', icon: '@tui.file-pen-line' },
  published: { appearance: 'positive', icon: '@tui.circle-check' },
  changed: { appearance: 'warning', icon: '@tui.pencil-line' },
  scheduled: { appearance: 'info', icon: '@tui.calendar-clock' },
};

/** «مسودة» / «منشورة» / «تعديلات غير منشورة» / «مجدولة · 10/10/2026 9:00 ص». */
@Component({
  selector: 'ecms-publish-chip',
  imports: [TranslocoPipe, TuiBadge, TuiStatus, AppDatePipe],
  template: `
    <span tuiBadge tuiStatus size="m" [appearance]="look().appearance" [attr.data-testid]="testId() ? TID.cms.status : null" [attr.data-state]="state()">
      {{ ('cms.status.' + state()) | transloco }}@if (state() === 'scheduled' && at()) { · {{ at() | appDate: 'datetime' }} }
    </span>
  `,
  styles: `:host { display: inline-flex; flex: none; } [tuiBadge] { font-weight: 500; }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PublishChip {
  protected readonly TID = TID;
  readonly state = input<CmsPublishState>('draft');
  /** the editor's own chip carries TID.cms.status (lists show many) */
  readonly testId = input(false);
  /** when a scheduled publish happens (ISO) */
  readonly at = input<string | null>(null);
  protected readonly look = computed(() => CHIP[this.state()]);
}

const SAVE_ICON: Record<SaveState, string> = {
  idle: '@tui.cloud', dirty: '@tui.pencil', saving: '@tui.refresh-cw', saved: '@tui.cloud-check', error: '@tui.cloud-off',
  stale: '@tui.triangle-alert', invalid: '@tui.circle-alert',
};

/** «تم الحفظ» / «جارٍ الحفظ…» / «تعذّر الحفظ…» next to the chip (aria-live). */
@Component({
  selector: 'ecms-save-state',
  imports: [TranslocoPipe, TuiIcon],
  template: `
    <span class="line" role="status" aria-live="polite" [attr.data-state]="state()" [attr.data-testid]="state() === 'saved' ? TID.cms.saved : null">
      <tui-icon [icon]="icon()" [class.spin]="state() === 'saving'" />
      <span class="text">{{ ('cms.save.' + state()) | transloco }}</span>
    </span>
  `,
  styles: `
    :host { display: inline-flex; min-inline-size: 0; }
    .line { display: inline-flex; align-items: center; gap: 6px; font: var(--ecms-font-caption); color: var(--ecms-text-2); white-space: nowrap; }
    tui-icon { font-size: 16px; }
    [data-state='error'], [data-state='invalid'] { color: var(--ecms-bad); }
    [data-state='stale'] { color: var(--ecms-warn); }
    [data-state='saved'] tui-icon { color: var(--ecms-ok); }
    .spin { animation: spin 1s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
    @media (max-width: 599.98px) { .text { display: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SaveStateLine {
  protected readonly TID = TID;
  readonly state = input<SaveState>('idle');
  protected readonly icon = computed(() => SAVE_ICON[this.state()]);
}

/** «12 / 60» under a field, red past the limit (numbers left to right in both languages). */
@Component({
  selector: 'ecms-char-count',
  imports: [NumPipe],
  template: `<bdi dir="ltr" class="count" [class.over]="over()">{{ length() | num }} / {{ max() | num }}</bdi>`,
  styles: `
    :host { display: inline-flex; }
    .count { font: var(--ecms-font-caption); color: var(--ecms-text-3); font-variant-numeric: tabular-nums; }
    .over { color: var(--ecms-bad); font-weight: 500; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CharCount {
  readonly text = input('');
  readonly max = input(0);
  /** characters (code points), the way the publish check counts them */
  protected readonly length = computed(() => [...this.text()].length);
  protected readonly over = computed(() => this.max() > 0 && this.length() > this.max());
  protected readonly i18n = inject(I18nService);
}
