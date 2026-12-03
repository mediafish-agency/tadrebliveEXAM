import { ChangeDetectionStrategy, Component, type ElementRef, computed, input, model, output, signal, viewChild } from '@angular/core';
import { toLatinDigits } from './digits';

/** Odoo's OTPs are 6 digits (REG _generate_otp). */
export const OTP_LENGTH = 6;

/** Digits of a typed / pasted / autofilled code: Arabic-Indic and Persian digits read as 0–9, anything else dropped. */
export function otpDigits(raw: string): string {
  return toLatinDigits(raw).replace(/\D/g, '').slice(0, OTP_LENGTH);
}

/**
 * Six boxes over ONE native input (`autocomplete="one-time-code"`), so the phone's keyboard offers the code from the
 * SMS, a paste fills every box and screen readers hear one field. Always left to right. `completed` fires once the last
 * digit is in. From ECMS Pro shared/ui/otp-input.ts (22554e87), with Taiga's variables for ECMS's.
 */
@Component({
  selector: 'exam-otp-input',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="otp" [class.disabled]="disabled()" (click)="focus()">
      <input #field class="field" name="otp" type="text" inputmode="numeric" autocomplete="one-time-code" dir="ltr" [attr.maxlength]="length"
             [attr.aria-label]="label()" [readOnly]="disabled()" [value]="value()" spellcheck="false"
             (input)="onInput($event)" (focus)="focused.set(true)" (blur)="focused.set(false)" />
      <div class="boxes" dir="ltr" aria-hidden="true">
        @for (i of slots; track i) {
          <span class="box" [class.filled]="i < value().length" [class.caret]="focused() && i === caretSlot()">{{ value()[i] ?? '' }}</span>
        }
      </div>
    </div>
  `,
  styles: `
    :host { display: block; }
    .otp { position: relative; inline-size: min(100%, 360px); margin-inline: auto; }
    .field { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; margin: 0; padding: 0; border: 0; opacity: 0;
             font-size: 16px; caret-color: transparent; cursor: text; z-index: 1; }
    .boxes { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; }
    .box { display: grid; place-items: center; block-size: 52px; border-radius: var(--tui-radius-m);
           border: 1px solid var(--tui-border-normal); background: var(--tui-background-base);
           font: 600 22px/1 var(--tui-typography-family-text); font-variant-numeric: tabular-nums; }
    .box.filled { border-color: var(--tui-border-hover); }
    .box.caret { border-color: var(--tui-border-focus); box-shadow: 0 0 0 1px var(--tui-border-focus); }
    .otp:has(.field:focus-visible) .boxes { outline: 2px solid var(--tui-border-focus); outline-offset: 4px; border-radius: var(--tui-radius-m); }
    .disabled .box { opacity: .6; }
  `,
})
export class OtpInput {
  readonly value = model('');
  readonly label = input('');
  /** locks the field while a code is checked: readonly, not disabled, so a wrong code leaves the cursor in it */
  readonly disabled = input(false);
  readonly completed = output<string>();

  protected readonly length = OTP_LENGTH;
  protected readonly slots = Array.from({ length: OTP_LENGTH }, (_, i) => i);
  protected readonly focused = signal(false);
  protected readonly caretSlot = computed(() => Math.min(this.value().length, OTP_LENGTH - 1));
  private field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  focus(): void {
    this.field().nativeElement.focus();
  }

  protected onInput(e: Event): void {
    const el = e.target as HTMLInputElement;
    const digits = otpDigits(el.value);
    if (el.value !== digits) el.value = digits;
    const before = this.value();
    this.value.set(digits);
    if (digits.length === OTP_LENGTH && digits !== before) this.completed.emit(digits);
  }
}
