// Copied from ECMS Pro apps/web/src/app/core/ui/copy-button.ts (commit 22554e87), unchanged.
import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { Clipboard } from '@angular/cdk/clipboard';
import { TuiButton, TuiHint } from '@taiga-ui/core';
import { I18nService } from '../i18n/i18n.service';

/** Icon button that copies `value` and flashes a check mark. */
@Component({
  selector: 'ecms-copy-button',
  imports: [TuiButton, TuiHint],
  template: `
    <button tuiIconButton type="button" appearance="flat" size="xs" [iconStart]="copied() ? '@tui.check' : '@tui.copy'"
            [class.done]="copied()" (click)="copy()" [tuiHint]="copied() ? i18n.t('common.copied') : i18n.t('common.copy')"
            [attr.data-testid]="testId()">{{ i18n.t('common.copy') }}</button>
  `,
  styles: `
    :host { display: inline-flex; flex: none; }
    .done { color: var(--ecms-ok); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CopyButton {
  readonly value = input.required<string>();
  readonly testId = input<string | null>(null);
  protected readonly i18n = inject(I18nService);
  private clipboard = inject(Clipboard);
  readonly copied = signal(false);

  copy() {
    if (this.clipboard.copy(this.value())) {
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 1500);
    }
  }
}
