// Copied from ECMS Pro apps/web/src/app/shared/site-editor/cairo-datetime.ts (commit 22554e87), changed: the time is a native time input (ECMS's TimeInput and its forms chain are not copied); the date control holds a TuiDay (exam has no IsoDateTransformer).
import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, output, untracked } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiDay } from '@taiga-ui/cdk';
import { TuiButton, TuiCalendar, TuiDropdown, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiInputDate } from '@taiga-ui/kit';
import { merge } from 'rxjs';
import { cairoToIso, isoToCairo } from './schedule';
import { LabelFor } from './label-for';

/**
 * A moment typed as a date and a 12-hour time in Egypt's clock (schedule.ts), whatever the browser's time zone:
 * `value` / `valueChange` are ISO instants, null when empty. Used by the announcement bar's start / end.
 */
@Component({
  selector: 'ecms-cairo-datetime',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiCalendar, TuiDropdown, TuiInputDate, TuiInput, TuiLabel, LabelFor, TuiTextfield],
  template: `
    <span class="label">{{ label() }}</span>
    <div class="row">
      <tui-textfield class="date">
        <label tuiLabel>{{ 'cms.publish.date' | transloco }}</label>
        <input tuiInputDate [formControl]="date" />
        <tui-calendar *tuiDropdown />
      </tui-textfield>
      <tui-textfield class="time">
        <label tuiLabel>{{ 'cms.publish.time' | transloco }}</label>
        <input tuiInput type="time" dir="ltr" [formControl]="time" />
      </tui-textfield>
      @if (!readonly() && (date.value || time.value)) {
        <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.x" (click)="clear()">{{ 'common.remove' | transloco }}</button>
      }
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-1); min-inline-size: 0; }
    .label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .row { display: flex; align-items: flex-start; gap: var(--ecms-space-2); }
    .date { flex: 3 1 0; min-inline-size: 0; }
    .time { flex: 2 1 0; min-inline-size: 0; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CairoDateTime {
  readonly label = input('');
  readonly value = input<string | null>(null);
  readonly readonly = input(false);
  readonly valueChange = output<string | null>();

  protected readonly date = new FormControl<TuiDay | null>(null);
  protected readonly time = new FormControl<string | null>(null);
  private last: string | null = null;

  constructor() {
    // value → the two fields (only when it differs from what they already mean)
    effect(() => {
      const v = this.value();
      untracked(() => {
        if (v === this.last) return;
        this.last = v;
        const parts = v ? isoToCairo(v) : null;
        this.date.setValue(parts ? TuiDay.jsonParse(parts.date) : null, { emitEvent: false });
        this.time.setValue(parts?.time ?? null, { emitEvent: false });
      });
    });
    effect(() => {
      const ro = this.readonly();
      untracked(() => (ro ? this.date.disable({ emitEvent: false }) : this.date.enable({ emitEvent: false })));
      untracked(() => (ro ? this.time.disable({ emitEvent: false }) : this.time.enable({ emitEvent: false })));
    });
    const sub = merge(this.date.valueChanges, this.time.valueChanges).subscribe(() => {
      const d = this.date.value?.toJSON() ?? null;
      // a date alone means the start of that day; a time alone waits for its date
      const iso = d ? cairoToIso(d, this.time.value || '00:00') : null;
      if (!d && this.time.value) return;
      if (iso === this.last) return;
      this.last = iso;
      this.valueChange.emit(iso);
    });
    inject(DestroyRef).onDestroy(() => sub.unsubscribe());
  }

  protected clear(): void {
    this.date.setValue(null, { emitEvent: false });
    this.time.setValue(null, { emitEvent: false });
    this.last = null;
    this.valueChange.emit(null);
  }
}
