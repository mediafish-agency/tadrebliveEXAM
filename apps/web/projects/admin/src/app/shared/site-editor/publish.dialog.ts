// Copied from ECMS Pro apps/web/src/app/shared/site-editor/publish.dialog.ts (commit 22554e87), changed: «نشر الآن» only (exam has no scheduled publish).
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TID, type CmsPublishIssue, type SiteSection } from '@exam/shared';
import { Toast } from '../../core/feedback/toast.service';
import { NumPipe } from '../../core/i18n/pipes';
import { dialogContext } from '../../core/ui/dialogs';
import type { PublishOutcome } from './page-editor.state';
import { groupIssues, type ChangeSummary } from './publish-check';
import { LabelFor } from './label-for';

export interface PublishDialogData {
  /** what is being published (the page or post title) */
  title: string;
  /** the browser's own check (publish-check.ts); the server's answer is added when it refuses */
  issues: CmsPublishIssue[];
  /** null for content without sections (a post, a global) */
  summary: ChangeSummary | null;
  /** what the summary compares with: the live version, the draft as it was opened, or nothing (first publish) */
  baseline: 'published' | 'opened' | 'none';
  /** a section's name / a field's label trail for the issue list */
  sectionName: (id: string) => string;
  fieldName: (sectionId: string | null, path: string) => string;
  sections?: readonly SiteSection[];
  /** the «where» of an issue that is not in a section (default «إعدادات الصفحة»; a post says «المقال») */
  pageLevelLabel?: string;
  /** false for a field that is one value in every language (an image, a video): its row names no language */
  perLanguage?: (issue: CmsPublishIssue) => boolean;
  publish: (opts: { publishAt: string | null; note: string | null }) => Promise<PublishOutcome>;
}

export type PublishDialogResult = { done: 'published' } | { goto: string | null } | { stale: true };

/**
 * «نشر» (docs/SAAS-DESIGN.md §5.3): what changes compared with the live version, every problem that blocks publishing
 * (each one jumps to its section), then «نشر الآن» with an optional note kept with the version (exam has no scheduled
 * publish).
 */
@Component({
  selector: 'ecms-publish-dialog',
  imports: [
    FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiTextfield, NumPipe,
  ],
  template: `
    <div class="dialog-form">
      @if (d.summary; as s) {
        <section class="summary" aria-labelledby="pub-sum">
          <h3 id="pub-sum">{{ 'cms.publish.changes' | transloco }}</h3>
          @if (d.baseline === 'none') {
            <p class="muted">{{ 'cms.publish.firstPublish' | transloco: { n: (s.added.length | num) } }}</p>
          } @else if (s.none) {
            <p class="muted">{{ (d.baseline === 'opened' ? 'cms.publish.noChangesSinceOpened' : 'cms.publish.noChanges') | transloco }}</p>
          } @else {
            @if (d.baseline === 'opened') { <p class="note">{{ 'cms.publish.sinceOpened' | transloco }}</p> }
            <ul class="changes">
              @for (x of s.added; track x.id) { <li><tui-icon icon="@tui.plus" class="add" />{{ 'cms.publish.added' | transloco }}: {{ d.sectionName(x.id) }}</li> }
              @for (x of s.changed; track x.id) { <li><tui-icon icon="@tui.pencil" />{{ 'cms.publish.changed' | transloco }}: {{ d.sectionName(x.id) }}</li> }
              @for (x of s.removed; track x.id) { <li><tui-icon icon="@tui.minus" class="del" />{{ 'cms.publish.removed' | transloco }}: {{ d.sectionName(x.id) }}</li> }
              @if (s.reordered) { <li><tui-icon icon="@tui.arrow-up-down" />{{ 'cms.publish.reordered' | transloco }}</li> }
              @if (s.seo) { <li><tui-icon icon="@tui.search" />{{ 'cms.publish.seoChanged' | transloco }}</li> }
            </ul>
          }
        </section>
      }

      @if (issues().length) {
        <section class="issues" aria-labelledby="pub-iss" role="alert">
          <h3 id="pub-iss"><tui-icon icon="@tui.circle-alert" />{{ 'cms.publish.issuesTitle' | transloco: { n: (grouped().length | num) } }}</h3>
          <ul>
            @for (g of grouped(); track $index) {
              <li>
                <button type="button" class="issue" (click)="ctx.close({ goto: g.issue.sectionId })">
                  <span class="where">{{ g.issue.sectionId ? d.sectionName(g.issue.sectionId) : (d.pageLevelLabel ?? ('cms.publish.pageLevel' | transloco)) }}</span>
                  <span class="what">{{ d.fieldName(g.issue.sectionId, g.issue.path) }}@if (g.langs.length) { · {{ ('cms.inspector.in.' + (g.langs.length > 1 ? 'both' : g.langs[0])) | transloco }} }</span>
                  <span class="why">{{ ('cms.publish.issue.' + g.issue.code) | transloco }}</span>
                </button>
              </li>
            }
          </ul>
        </section>
      } @else {
        <p class="ok"><tui-icon icon="@tui.circle-check" />{{ 'cms.publish.noIssues' | transloco }}</p>
      }

      <tui-textfield>
        <label tuiLabel>{{ 'cms.publish.note' | transloco }}</label>
        <input tuiInput maxlength="200" autocomplete="off" [ngModel]="note()" (ngModelChange)="note.set($event)" />
      </tui-textfield>

      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" [disabled]="busy()" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" appearance="accent" iconStart="@tui.send" [loading]="busy()" [disabled]="!!issues().length"
                [attr.data-testid]="TID.cms.publishNow" (click)="go()">{{ 'cms.publish.now' | transloco }}</button>
      </div>
    </div>
  `,
  styles: `
    h3 { display: flex; align-items: center; gap: 6px; margin: 0 0 var(--ecms-space-2); font: var(--ecms-font-subheading); }
    .muted, .note { margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .note { margin-block-end: var(--ecms-space-2); }
    .changes { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; font: var(--ecms-font-body); }
    .changes li { display: flex; align-items: center; gap: 6px; }
    .changes tui-icon { font-size: 16px; color: var(--ecms-text-2); }
    .changes .add { color: var(--ecms-ok); }
    .changes .del { color: var(--ecms-bad); }
    .issues { padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m); background: var(--ecms-bad-bg); }
    .issues h3 { color: var(--ecms-bad); }
    .issues ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; max-block-size: 240px; overflow: auto; }
    .issue { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0; inline-size: 100%; padding: 6px 8px; border: 0; border-radius: var(--ecms-radius-s);
      background: var(--ecms-surface); color: var(--ecms-text); font: inherit; text-align: start; cursor: pointer; }
    .issue:hover { box-shadow: inset 0 0 0 1px var(--ecms-bad); }
    .where { font: var(--ecms-font-label); }
    .what { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .why { font: var(--ecms-font-caption); color: var(--ecms-bad); }
    .ok { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--ecms-ok); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PublishDialog {
  protected readonly TID = TID;
  protected readonly ctx = dialogContext<PublishDialogData, PublishDialogResult>();
  protected readonly d = this.ctx.data;
  private readonly toast = inject(Toast);
  protected readonly note = signal('');
  protected readonly busy = signal(false);
  protected readonly serverIssues = signal<CmsPublishIssue[] | null>(null);
  protected readonly issues = computed(() => this.serverIssues() ?? this.d.issues);
  /** one row per field and problem, naming the languages it affects («بالعربية والإنجليزية») */
  protected readonly grouped = computed(() => groupIssues(this.issues(), this.d.perLanguage));
  protected async go(): Promise<void> {
    if (this.busy() || this.issues().length) return;
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const out = await this.d.publish({ publishAt: null, note: this.note().trim() || null });
      if (out.ok) return this.ctx.close({ done: 'published' });
      if (out.reason === 'stale') return this.ctx.close({ stale: true });
      if (out.reason === 'issues') {
        this.serverIssues.set(out.issues.length ? out.issues : [{ sectionId: null, path: '', lang: null, code: 'required' }]);
        return;
      }
      this.toast.error(out.error, 'cms.publish.failed');
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
