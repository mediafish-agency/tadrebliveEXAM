// Copied from ECMS Pro apps/web/src/app/core/feedback/confirm.dialog.ts (commit 22554e87), unchanged.
import { ChangeDetectionStrategy, Component, Injectable, computed, inject, signal } from '@angular/core';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { I18nService } from '../i18n/i18n.service';
import { EcmsDialogs, dialogContext } from '../ui/dialogs';

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  /** red confirm button + warning icon */
  danger?: boolean;
  /** Lucide icon name without the `@tui.` prefix (e.g. 'trash-2') */
  icon?: string;
  /** user must type this exact text to enable the confirm button (e.g. a center slug) */
  typeToConfirm?: string;
  /** data-testid of the confirm button (default `confirm-ok`) */
  confirmTestId?: string;
}

/** Generic yes/no dialog. Prefer ConfirmService.ask(). */
@Component({
  selector: 'ecms-confirm-dialog',
  imports: [TuiButton, TuiIcon, TuiTextfield, TuiInput, TuiLabel],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .head { display: flex; align-items: center; gap: 12px; margin-block-end: 12px; }
    .ico { inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m); display: grid; place-items: center; flex: none;
      background: var(--ecms-ink-soft); color: var(--ecms-text); font-size: 20px; }
    .ico.danger { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    h2 { font: var(--ecms-font-heading); font-size: 17px; margin: 0; }
    p { margin: 0 0 16px; color: var(--ecms-text-2); white-space: pre-line; overflow-wrap: anywhere; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; margin-block-start: 20px; }
  `,
  template: `
    <div class="head">
      <span class="ico" [class.danger]="o.danger"><tui-icon [icon]="'@tui.' + (o.icon ?? (o.danger ? 'triangle-alert' : 'circle-help'))" /></span>
      <h2>{{ o.title }}</h2>
    </div>
    @if (o.message) { <p>{{ o.message }}</p> }
    @if (o.typeToConfirm) {
      <tui-textfield>
        <label tuiLabel>{{ typeHint() }} <bdi dir="ltr">{{ o.typeToConfirm }}</bdi></label>
        <input tuiInput dir="ltr" class="ltr" [value]="typed()" (input)="typed.set($any($event.target).value)" autocomplete="off"
               spellcheck="false" data-testid="confirm-type" />
      </tui-textfield>
    }
    <div class="actions">
      <button tuiButton type="button" appearance="secondary" size="m" (click)="ctx.close(false)" data-testid="confirm-cancel">{{ o.cancelText ?? cancelLabel() }}</button>
      <button tuiButton type="button" size="m" [appearance]="o.danger ? 'primary-destructive' : 'accent'" [disabled]="!canConfirm()"
              (click)="ctx.close(true)" [attr.data-testid]="o.confirmTestId ?? 'confirm-ok'">{{ o.confirmText ?? confirmLabel() }}</button>
    </div>
  `,
})
export class ConfirmDialog {
  protected readonly ctx = dialogContext<ConfirmOptions, boolean>();
  private readonly i18n = inject(I18nService);
  protected readonly o = this.ctx.data;
  protected readonly typed = signal('');
  protected readonly canConfirm = computed(() => !this.o.typeToConfirm || this.typed().trim() === this.o.typeToConfirm);
  protected readonly confirmLabel = computed(() => this.i18n.t('common.confirm'));
  protected readonly cancelLabel = computed(() => this.i18n.t('common.cancel'));
  protected readonly typeHint = computed(() => this.i18n.t('shell.typeToConfirm'));
}

/** `if (await confirm.ask({title, message, danger: true})) …` */
@Injectable({ providedIn: 'root' })
export class ConfirmService {
  private dialogs = inject(EcmsDialogs);

  async ask(options: ConfirmOptions): Promise<boolean> {
    return (await this.dialogs.open<boolean, ConfirmOptions>(ConfirmDialog, { data: options, size: 's', closable: false })) === true;
  }
}
