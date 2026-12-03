import { ChangeDetectionStrategy, Component, type WritableSignal, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { type Opt, Pick } from './fields';
import { RegisterFlow } from './flow';

interface System {
  code: string;
  name: string;
  language_codes?: string[];
}
interface Item {
  code: string | number;
  name: string;
}
type Code = string | number | null;
const text = (v: Code): string => (v === null ? '' : String(v));
const opts = (items: readonly Item[] | undefined): Opt[] => (items ?? []).map((i) => ({ value: String(i.code), name: i.name }));

/**
 * «المعلومات الدراسية» (APP account-education-information): system → language (some systems) → stage → grade →
 * branch, each level loaded from its parent; a level with no options is skipped, the branch is never required. Odoo
 * answers the next step (the parent's when the system needs one).
 */
@Component({
  selector: 'exam-reg-education',
  imports: [FormsModule, Pick, TranslocoPipe, TuiButton, TuiButtonLoading],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="exam-form" (ngSubmit)="submit()">
      <h1>{{ 'register.education_title' | transloco }}</h1>
      @if (failed()) {
        <p class="exam-error" role="alert">{{ 'register.education_failed' | transloco }}</p>
        <button tuiButton type="button" appearance="secondary" size="s" (click)="load()">{{ 'register.try_again' | transloco }}</button>
      }
      <exam-pick [label]="'register.system' | transloco" [options]="systemOpts()" [value]="system()" (valueChange)="pickSystem($event)" [disabled]="busy()" />
      @if (languageOpts().length) {
        <exam-pick [label]="'register.language' | transloco" [options]="languageOpts()" [value]="language()" (valueChange)="pickLanguage($event)" [disabled]="busy()" />
      }
      @if (stages().length) {
        <exam-pick [label]="'register.stage' | transloco" [options]="stages()" [value]="stage()" (valueChange)="pickStage($event)" [disabled]="busy()" />
      }
      @if (grades().length) {
        <exam-pick [label]="'register.grade' | transloco" [options]="grades()" [value]="grade()" (valueChange)="pickGrade($event)" [disabled]="busy()" />
      }
      @if (branches().length) {
        <exam-pick [label]="'register.branch' | transloco" [options]="branches()" [(value)]="branch" [disabled]="busy()" />
      }
      @if (tried() && problem(); as p) { <p class="exam-error" role="alert">{{ p | transloco }}</p> }
      <button tuiButton type="submit" appearance="accent" [loading]="busy()">{{ 'register.continue' | transloco }}</button>
    </form>
  `,
})
export class EducationStep {
  protected readonly flow = inject(RegisterFlow);
  private readonly systems = signal<System[]>([]);
  private readonly languages = signal<Item[]>([]);
  protected readonly failed = signal(false);
  private readonly loading = signal(0);
  protected readonly busy = computed(() => this.flow.busy() || this.loading() > 0);
  protected readonly system = signal<Code>(null);
  protected readonly language = signal<Code>(null);
  protected readonly stage = signal<Code>(null);
  protected readonly grade = signal<Code>(null);
  protected readonly branch = signal<Code>(null);
  protected readonly stages = signal<Opt[]>([]);
  protected readonly grades = signal<Opt[]>([]);
  protected readonly branches = signal<Opt[]>([]);
  protected readonly systemOpts = computed(() => opts(this.systems()));
  /** a system's languages: only those it lists (APP hasLanguageDimension) */
  protected readonly languageOpts = computed(() => {
    const codes = this.systems().find((s) => s.code === this.system())?.language_codes ?? [];
    return opts(this.languages().filter((l) => codes.includes(String(l.code))));
  });
  protected readonly tried = signal(false);
  protected readonly problem = computed(() => {
    if (this.system() === null) return 'register.system_required';
    if (this.languageOpts().length && this.language() === null) return 'register.language_required';
    if (this.stages().length && this.stage() === null) return 'register.stage_required';
    if (this.grades().length && this.grade() === null) return 'register.grade_required';
    return null;
  });

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.failed.set(false);
    this.loading.update((n) => n + 1);
    try {
      const r = await this.flow.lookup<{ systems?: System[]; languages?: Item[] }>('education');
      this.systems.set((r.systems ?? []).map((s) => ({ ...s, code: String(s.code) })));
      this.languages.set(r.languages ?? []);
    } catch {
      this.failed.set(true);
      return;
    } finally {
      this.loading.update((n) => n - 1);
    }
    // the saved answers, one level after the other (APP restoreEducationFromResume)
    const s = (this.flow.sent.education_information ?? this.flow.saved().saved_education_info) as Partial<Record<string, string>> | undefined;
    if (!s?.['education_system_code']) return;
    await this.pickSystem(s['education_system_code']);
    if (s['education_language_code'] && this.languageOpts().length) await this.pickLanguage(s['education_language_code']);
    if (s['education_stage_code']) await this.pickStage(s['education_stage_code']);
    if (s['education_grade_code']) await this.pickGrade(s['education_grade_code']);
    if (s['education_branch_code']) this.branch.set(s['education_branch_code']);
  }

  protected async pickSystem(v: Code): Promise<void> {
    this.system.set(v === null ? null : String(v));
    this.language.set(null);
    this.clear(0);
    if (v !== null && !this.languageOpts().length) await this.children(this.stages, { type: 'stages', system_code: text(v), language_code: '' });
  }

  protected async pickLanguage(v: Code): Promise<void> {
    this.language.set(v);
    this.clear(0);
    if (v !== null) await this.children(this.stages, { type: 'stages', system_code: text(this.system()), language_code: text(v) });
  }

  protected async pickStage(v: Code): Promise<void> {
    this.stage.set(v);
    this.clear(1);
    if (v !== null) await this.children(this.grades, { type: 'grades', stage_code: text(v) });
  }

  protected async pickGrade(v: Code): Promise<void> {
    this.grade.set(v);
    this.clear(2);
    if (v !== null) await this.children(this.branches, { type: 'branches', grade_code: text(v) });
  }

  /** stage (0), grade (1) or branch (2), and every level under it */
  private clear(from: number): void {
    const levels = [[this.stage, this.stages], [this.grade, this.grades], [this.branch, this.branches]] as const;
    for (const [v, l] of levels.slice(from)) {
      v.set(null);
      l.set([]);
    }
  }

  /** A list that fails to load stays hidden and is not asked for (APP: only logged). */
  private async children(into: WritableSignal<Opt[]>, params: Record<string, string>): Promise<void> {
    this.loading.update((n) => n + 1);
    try {
      into.set(opts((await this.flow.lookup<{ items?: Item[] }>('education/children', params)).items));
    } catch {
      into.set([]);
    } finally {
      this.loading.update((n) => n - 1);
    }
  }

  protected submit(): Promise<boolean> | void {
    this.tried.set(true);
    if (this.problem() || this.busy()) return;
    return this.flow.save('education_information', {
      education_system_code: text(this.system()), education_language_code: text(this.language()), education_stage_code: text(this.stage()),
      education_grade_code: text(this.grade()), education_branch_code: text(this.branch()),
    });
  }
}
