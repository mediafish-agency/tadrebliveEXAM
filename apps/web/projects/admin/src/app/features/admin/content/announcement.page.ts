// Copied from ECMS Pro apps/web/src/app/features/admin/content/announcement.page.ts (commit 22554e87), unchanged.
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiError, TuiIcon } from '@taiga-ui/core';
import { TuiSegmented, TuiSwitch } from '@taiga-ui/kit';
import type { AnnouncementGlobal, Lang } from '@exam/shared';
import { I18nService } from '../../../core/i18n/i18n.service';
import { AppDatePipe } from '../../../core/i18n/pipes';
import { BilingualText } from '../../../shared/site-editor/bilingual-text';
import { CairoDateTime } from '../../../shared/site-editor/cairo-datetime';
import { LinkField } from '../../../shared/site-editor/link-picker';
import { missingMarks } from './global-editor.state';
import { GlobalFrame, injectCmsAccess, injectGlobalEditor } from './global-frame';

/** Whether the bar shows at `now`: switched on and inside its optional window. */
export function announcementLive(a: Pick<AnnouncementGlobal, 'enabled' | 'startsAt' | 'endsAt'>, now: number = Date.now()): 'off' | 'scheduled' | 'ended' | 'live' {
  if (!a.enabled) return 'off';
  if (a.startsAt && Date.parse(a.startsAt) > now) return 'scheduled';
  if (a.endsAt && Date.parse(a.endsAt) <= now) return 'ended';
  return 'live';
}

/**
 * /admin/content/announcement «شريط الإعلان»: the one-line bar above every page's header (the `announcement` global):
 * on / off, the text and an optional link in both languages, an optional window (start / end in Egypt's time) and
 * a preview of the bar as the site draws it.
 */
@Component({
  selector: 'ecms-cms-announcement-page',
  imports: [FormsModule, TranslocoPipe, TuiError, TuiIcon, TuiSegmented, TuiSwitch, AppDatePipe, BilingualText, CairoDateTime, GlobalFrame, LinkField],
  providers: [provideTranslocoScope('cms')],
  template: `
    <section class="page narrow">
      <ecms-global-frame [state]="$any(ann)" [readonly]="ro()" [title]="'cms.announcement.title' | transloco" [subtitle]="'cms.announcement.subtitle' | transloco">
        @if (ann.value(); as v) {
          <div class="card stack">
            <label class="switch">
              <input tuiSwitch type="checkbox" [disabled]="ro()" [ngModel]="v.enabled" (ngModelChange)="ann.set({ ...v, enabled: !!$event })" data-testid="cms-field-enabled" />
              <span class="sw-text">{{ 'cms.announcement.enabled' | transloco }}
                <small class="state" [attr.data-state]="live()">
                  @switch (live()) {
                    @case ('live') { {{ 'cms.announcement.live' | transloco }} }
                    @case ('scheduled') { {{ 'cms.announcement.scheduled' | transloco: { at: (v.startsAt | appDate: 'datetime') } }} }
                    @case ('ended') { {{ 'cms.announcement.ended' | transloco }} }
                    @default { {{ 'cms.announcement.off' | transloco }} }
                  }
                </small>
              </span>
            </label>
            <ecms-bilingual-text [label]="'cms.announcement.text' | transloco" [value]="v.text" [max]="160" [required]="v.enabled" [readonly]="ro()" path="text"
                                 [missing]="marks(ann.missing(), 'text')" (valueChange)="ann.set({ ...v, text: $event })" />
            <ecms-link-field [label]="'cms.announcement.link' | transloco" [value]="v.link" [readonly]="ro()" path="link"
                             [missing]="marks(ann.missing(), 'link.label')" (valueChange)="ann.set({ ...v, link: $event })" />
            <div class="window">
              <ecms-cairo-datetime [label]="'cms.announcement.startsAt' | transloco" [value]="v.startsAt" [readonly]="ro()" (valueChange)="ann.set({ ...v, startsAt: $event })" />
              <ecms-cairo-datetime [label]="'cms.announcement.endsAt' | transloco" [value]="v.endsAt" [readonly]="ro()" (valueChange)="ann.set({ ...v, endsAt: $event })" />
            </div>
            @if (ann.problems().includes('endsAt')) { <tui-error [error]="'cms.announcement.endBeforeStart' | transloco" /> }
            <small class="field-hint">{{ 'cms.announcement.windowHint' | transloco }}</small>
          </div>

          <div class="card preview">
            <div class="pv-head">
              <h2>{{ 'cms.announcement.preview' | transloco }}</h2>
              <tui-segmented size="s" [activeItemIndex]="pvLang() === 'ar' ? 0 : 1" (activeItemIndexChange)="pvLang.set($event === 0 ? 'ar' : 'en')">
                <button type="button">العربية</button><button type="button">English</button>
              </tui-segmented>
            </div>
            <div class="bar" [attr.dir]="pvLang() === 'ar' ? 'rtl' : 'ltr'" [attr.lang]="pvLang()" [class.off]="live() !== 'live'">
              <span class="msg">{{ v.text[pvLang()] || ('cms.announcement.emptyText' | transloco) }}</span>
              @if (v.link) { <span class="lnk">{{ v.link.label[pvLang()] || v.link.href }} <span class="chev" aria-hidden="true">›</span></span> }
            </div>
            @if (live() !== 'live') { <small class="field-hint"><tui-icon icon="@tui.eye-off" /> {{ 'cms.announcement.hiddenNow' | transloco }}</small> }
          </div>
        }
      </ecms-global-frame>
    </section>
  `,
  styles: `
    .stack { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .switch { display: flex; align-items: flex-start; gap: var(--ecms-space-2); cursor: pointer; }
    .sw-text { display: flex; flex-direction: column; gap: 2px; font: var(--ecms-font-subheading); }
    .state { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .state[data-state='live'] { color: var(--ecms-ok); }
    .state[data-state='scheduled'] { color: var(--ecms-info); }
    .window { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-4); }
    @media (max-width: 719.98px) { .window { grid-template-columns: minmax(0, 1fr); } }
    .field-hint { display: flex; align-items: center; gap: 4px; }
    .preview { display: flex; flex-direction: column; gap: var(--ecms-space-3); margin-block-start: var(--ecms-space-4); }
    .pv-head { display: flex; align-items: center; justify-content: space-between; gap: var(--ecms-space-2); }
    .pv-head h2 { margin: 0; font: var(--ecms-font-heading); }
    /* the site's ink bar (docs/DESIGN.md §9.3): ink background, light text, the link with a chevron */
    .bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 4px 12px; padding: 10px 16px; border-radius: var(--ecms-radius-m);
      background: var(--ecms-ink); color: var(--ecms-on-ink); font: 500 14px/1.5 var(--ecms-font); text-align: center; }
    .bar.off { opacity: .55; }
    .lnk { text-decoration: underline; text-underline-offset: 3px; }
    .chev { display: inline-block; color: var(--ecms-on-ink); font-weight: 700; }
    [dir='rtl'] .chev { transform: scaleX(-1); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CmsAnnouncementPage {
  private readonly i18n = inject(I18nService);
  private readonly access = injectCmsAccess();
  protected readonly ro = computed(() => !this.access.edit());
  protected readonly ann = injectGlobalEditor('announcement');
  protected readonly marks = missingMarks;
  protected readonly pvLang = signal<Lang>(this.i18n.lang());
  protected readonly live = computed(() => {
    const v = this.ann.value();
    return v ? announcementLive(v) : 'off';
  });
}
