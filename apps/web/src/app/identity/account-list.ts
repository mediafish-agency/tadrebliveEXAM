import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/** Odoo _summarise_account_for_selection, as the BFF passes it on (apps/api identity/auth.controller.ts ACCOUNT_KEYS) */
export interface AccountCard {
  id: number;
  account_number?: string;
  display_name?: string;
  initial?: string;
}

/** The account cards of a phone with several accounts (APP select-account / forgot-password-accounts). */
@Component({
  selector: 'exam-accounts',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (a of accounts(); track a.id) {
      <button type="button" class="acc" [disabled]="disabled()" (click)="picked.emit(a.id)">
        <span class="initial" aria-hidden="true">{{ a.initial || (a.display_name || '?').charAt(0) }}</span>
        <span class="text"><strong>{{ a.display_name }}</strong><small dir="ltr">{{ a.account_number }}</small></span>
      </button>
    }
  `,
  styles: `
    :host { display: grid; gap: .5rem; }
    .acc { display: flex; gap: .75rem; align-items: center; inline-size: 100%; padding: .75rem; text-align: start; cursor: pointer;
           border: 1px solid var(--tui-border-normal); border-radius: var(--tui-radius-m); background: var(--tui-background-base); font: inherit; color: inherit; }
    .acc:hover:not(:disabled) { border-color: var(--tui-border-hover); }
    .acc:focus-visible { outline: 2px solid var(--tui-border-focus); outline-offset: 2px; }
    .initial { display: grid; place-items: center; inline-size: 2.5rem; block-size: 2.5rem; border-radius: 50%; flex: none;
               background: var(--tui-background-neutral-1); font-weight: 600; }
    .text { display: grid; } small { color: var(--tui-text-secondary); justify-self: start; }
  `,
})
export class AccountList {
  readonly accounts = input.required<AccountCard[]>();
  readonly disabled = input(false);
  readonly picked = output<number>();
}
