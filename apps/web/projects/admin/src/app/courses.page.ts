import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, Injector, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { TuiButton, TuiInput, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiSwitch, TuiTextarea } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { type ApiError, apiError } from '../../../../src/app/core/api';
import { I18nService } from '../../../../src/app/core/i18n';
import { ADMIN_ERRORS } from './admin';

interface Bilingual { ar: string; en: string }
interface From { amount: number; currency_symbol: string; currency_code: string }
interface Chosen { moodle_id: number; published: boolean; slug: string; title: Bilingual; summary: Bilingual; missing: boolean }
interface Available { moodle_id: number; name: string; category: string; from: From | null }
interface AdminList { chosen: Chosen[]; available: Available[]; truncated: boolean; stale: boolean }
interface Form { id: number; isNew: boolean; name: string; published: boolean; slug: string; title: Bilingual; summary: Bilingual }

/**
 * Which courses the website offers (03 D4): Odoo's sellable courses (`get_web_catalog`) on one side, the chosen ones
 * in the site's order on the other. Over /api/admin/courses and /api/admin/course-order.
 */
@Component({
  selector: 'exam-admin-courses',
  imports: [FormsModule, TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiInput, TuiLabel, TuiNotification, TuiSwitch, TuiTextarea, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="page">
      <h1>{{ 'courses.title' | transloco }}</h1>
      <p class="exam-muted">{{ 'courses.hint' | transloco }}</p>

      @if (error(); as e) {
        <div tuiNotification appearance="negative" role="alert">
          {{ e.key | transloco }}
          <button tuiButton type="button" size="s" appearance="flat" (click)="load()">{{ 'common.retry' | transloco }}</button>
        </div>
      }
      @if (data(); as d) {
        @if (d.stale) { <div tuiNotification appearance="warning">{{ 'courses.stale' | transloco }}</div> }
        @if (d.truncated) { <div tuiNotification appearance="warning">{{ 'courses.truncated' | transloco }}</div> }

        @if (form(); as f) {
          <form class="exam-card wide" (ngSubmit)="save(f)">
            <h2>{{ (f.isNew ? 'courses.add_title' : 'courses.edit_title') | transloco }}</h2>
            <p class="exam-muted">{{ f.name || '#' + f.id }}</p>
            <label class="switch"><input tuiSwitch type="checkbox" name="published" [(ngModel)]="f.published" /> {{ 'courses.published_label' | transloco }}</label>
            <tui-textfield>
              <label tuiLabel for="c-slug">{{ 'courses.slug' | transloco }}</label>
              <input tuiInput id="c-slug" name="slug" dir="ltr" required maxlength="80" pattern="[a-z0-9]+(-[a-z0-9]+)*" [(ngModel)]="f.slug" />
            </tui-textfield>
            <p class="exam-muted">{{ 'courses.slug_hint' | transloco }}</p>
            <div class="pair">
              <tui-textfield>
                <label tuiLabel for="c-title-ar">{{ 'courses.title_ar' | transloco }}</label>
                <input tuiInput id="c-title-ar" name="title_ar" dir="rtl" lang="ar" maxlength="200" [placeholder]="f.name" [(ngModel)]="f.title.ar" />
              </tui-textfield>
              <tui-textfield>
                <label tuiLabel for="c-title-en">{{ 'courses.title_en' | transloco }}</label>
                <input tuiInput id="c-title-en" name="title_en" dir="ltr" lang="en" maxlength="200" [placeholder]="f.name" [(ngModel)]="f.title.en" />
              </tui-textfield>
              <tui-textfield>
                <label tuiLabel for="c-summary-ar">{{ 'courses.summary_ar' | transloco }}</label>
                <textarea tuiTextarea id="c-summary-ar" name="summary_ar" dir="rtl" lang="ar" maxlength="2000" [(ngModel)]="f.summary.ar"></textarea>
              </tui-textfield>
              <tui-textfield>
                <label tuiLabel for="c-summary-en">{{ 'courses.summary_en' | transloco }}</label>
                <textarea tuiTextarea id="c-summary-en" name="summary_en" dir="ltr" lang="en" maxlength="2000" [(ngModel)]="f.summary.en"></textarea>
              </tui-textfield>
            </div>
            <p class="exam-muted">{{ 'courses.title_hint' | transloco }}</p>
            @if (formError(); as e) { <p class="exam-error" role="alert">{{ e.key | transloco }}</p> }
            <div class="exam-row">
              <button tuiButton type="submit" appearance="accent" [loading]="busy()">{{ 'common.save' | transloco }}</button>
              <button tuiButton type="button" appearance="flat" (click)="form.set(null)">{{ 'common.cancel' | transloco }}</button>
            </div>
          </form>
        }

        <section>
          <h2>{{ 'courses.chosen' | transloco }}</h2>
          @if (!d.chosen.length) { <p class="exam-muted">{{ 'courses.none_chosen' | transloco }}</p> }
          <ol class="list">
            @for (c of d.chosen; track c.moodle_id; let first = $first, last = $last, i = $index) {
              <li class="row">
                <div class="main">
                  <strong>{{ titleOf(c) }}</strong>
                  <span class="exam-muted exam-ltr">/courses/{{ c.slug }}</span>
                </div>
                @if (c.missing) {
                  <span tuiBadge appearance="negative">{{ 'courses.missing' | transloco }}</span>
                } @else if (c.published) {
                  <span tuiBadge appearance="positive">{{ 'courses.published' | transloco }}</span>
                } @else {
                  <span tuiBadge appearance="neutral">{{ 'courses.hidden' | transloco }}</span>
                }
                <span class="actions">
                  <button tuiButton type="button" size="s" appearance="flat" [disabled]="first || busy()" [attr.aria-label]="'courses.up' | transloco" (click)="move(i, -1)">↑</button>
                  <button tuiButton type="button" size="s" appearance="flat" [disabled]="last || busy()" [attr.aria-label]="'courses.down' | transloco" (click)="move(i, 1)">↓</button>
                  <button tuiButton type="button" size="s" appearance="secondary" [disabled]="busy()" (click)="edit(c)">{{ 'common.edit' | transloco }}</button>
                  <button tuiButton type="button" size="s" appearance="flat" [disabled]="busy()" (click)="remove(c)">{{ 'common.remove' | transloco }}</button>
                </span>
              </li>
            }
          </ol>
        </section>

        <section>
          <h2>{{ 'courses.available' | transloco }}</h2>
          <tui-textfield>
            <label tuiLabel for="c-search">{{ 'courses.search' | transloco }}</label>
            <input tuiInput id="c-search" type="search" [ngModel]="query()" (ngModelChange)="query.set($event)" />
          </tui-textfield>
          @if (!offer().length) { <p class="exam-muted">{{ 'courses.none_available' | transloco }}</p> }
          <ul class="list">
            @for (c of offer(); track c.moodle_id) {
              <li class="row">
                <div class="main">
                  <strong>{{ c.name }}</strong>
                  <span class="exam-muted">{{ c.category }} · {{ c.from ? money(c.from) : ('courses.no_price' | transloco) }}</span>
                </div>
                <button tuiButton type="button" size="s" appearance="secondary" [disabled]="busy()" (click)="add(c)">{{ 'courses.add' | transloco }}</button>
              </li>
            }
          </ul>
        </section>
      } @else if (!error()) {
        <p class="exam-muted" aria-busy="true">{{ 'common.loading' | transloco }}</p>
      }
    </main>
  `,
  styles: `
    .page { max-inline-size: 60rem; margin-inline: auto; padding: 1.5rem 1rem 3rem; display: grid; gap: 1rem; }
    h1 { margin: 0; font: 600 1.5rem/1.3 var(--tui-typography-family-display); }
    h2 { margin: 0 0 .5rem; font: 600 1.125rem/1.4 var(--tui-typography-family-display); }
    .wide { inline-size: 100%; }
    .pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); gap: .75rem; }
    .switch { display: flex; gap: .5rem; align-items: center; }
    .list { list-style: none; margin: 0; padding: 0; display: grid; gap: .5rem; }
    .row { display: flex; gap: .75rem; align-items: center; flex-wrap: wrap; padding: .75rem 1rem; border-radius: var(--tui-radius-m); border: 1px solid var(--tui-border-normal); background: var(--tui-background-base); }
    .main { display: grid; flex: 1 1 14rem; min-inline-size: 0; }
    .actions { display: flex; gap: .25rem; }
  `,
})
export class CoursesPage {
  private http = inject(HttpClient);
  protected readonly i18n = inject(I18nService);
  private transloco = inject(TranslocoService);
  private injector = inject(Injector);

  protected readonly data = signal<AdminList | null>(null);
  protected readonly error = signal<ApiError | null>(null);
  protected readonly form = signal<Form | null>(null);
  protected readonly formError = signal<ApiError | null>(null);
  protected readonly busy = signal(false);
  protected readonly query = signal('');

  /** Odoo's courses not chosen yet that match the search (name, category or id). */
  protected readonly offer = computed(() => {
    const d = this.data();
    if (!d) return [];
    const chosen = new Set(d.chosen.map((c) => c.moodle_id));
    const q = this.query().trim().toLowerCase();
    return d.available.filter((c) => !chosen.has(c.moodle_id) && (!q || `${c.name} ${c.category} ${c.moodle_id}`.toLowerCase().includes(q)));
  });

  private readonly names = computed(() => new Map((this.data()?.available ?? []).map((c) => [c.moodle_id, c.name])));

  constructor() {
    // Odoo's names come in the language asked for
    effect(() => {
      this.i18n.lang();
      untracked(() => void this.load());
    });
  }

  async load(): Promise<void> {
    this.error.set(null);
    try {
      this.data.set(await firstValueFrom(this.http.get<AdminList>('/api/admin/courses', { params: { lang: this.i18n.lang() } })));
    } catch (e) {
      this.error.set(apiError(e, ADMIN_ERRORS));
    }
  }

  protected titleOf(c: Chosen): string {
    return c.title[this.i18n.lang()] || this.names().get(c.moodle_id) || `#${c.moodle_id}`;
  }

  protected money(f: From): string {
    const locale = this.i18n.lang() === 'ar' ? 'ar-EG' : 'en';
    try {
      return new Intl.NumberFormat(locale, { style: 'currency', currency: f.currency_code, maximumFractionDigits: 2 }).format(f.amount);
    } catch {
      return `${new Intl.NumberFormat(locale).format(f.amount)} ${f.currency_symbol}`; // a code Intl does not know
    }
  }

  protected add(c: Available): void {
    this.formError.set(null);
    this.form.set({ id: c.moodle_id, isNew: true, name: c.name, published: true, slug: `course-${c.moodle_id}`, title: { ar: '', en: '' }, summary: { ar: '', en: '' } });
    this.focusForm();
  }

  protected edit(c: Chosen): void {
    this.formError.set(null);
    this.form.set({ id: c.moodle_id, isNew: false, name: this.names().get(c.moodle_id) ?? '', published: c.published, slug: c.slug, title: { ...c.title }, summary: { ...c.summary } });
    this.focusForm();
  }

  /** the form opens above the lists: take the keyboard (and a screen reader) there */
  private focusForm(): void {
    afterNextRender(() => document.getElementById('c-slug')?.focus(), { injector: this.injector });
  }

  protected async save(f: Form): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.formError.set(null);
    try {
      const body = { published: f.published, slug: f.slug.trim(), title: f.title, summary: f.summary };
      await firstValueFrom(this.http.put(`/api/admin/courses/${f.id}`, body));
      this.form.set(null);
      await this.load();
    } catch (e) {
      this.formError.set(apiError(e, ADMIN_ERRORS));
    } finally {
      this.busy.set(false);
    }
  }

  protected async remove(c: Chosen): Promise<void> {
    if (this.busy() || !confirm(this.transloco.translate('courses.remove_confirm', { title: this.titleOf(c) }))) return;
    await this.run(() => this.http.delete(`/api/admin/courses/${c.moodle_id}`));
  }

  protected async move(i: number, by: -1 | 1): Promise<void> {
    const ids = (this.data()?.chosen ?? []).map((c) => c.moodle_id);
    [ids[i], ids[i + by]] = [ids[i + by]!, ids[i]!];
    await this.run(() => this.http.put('/api/admin/course-order', { ids }));
  }

  private async run(call: () => ReturnType<HttpClient['put']>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    let failed: ApiError | null = null;
    try {
      await firstValueFrom(call());
    } catch (e) {
      failed = apiError(e, ADMIN_ERRORS);
    }
    await this.load(); // the list as it is now, also after a refusal (someone else may have changed it)
    if (failed) this.error.set(failed);
    this.busy.set(false);
  }
}
