// Copied from ECMS Pro apps/web/src/app/shared/ui/empty-state.ts (commit 22554e87), changed: the icon prefix inlined (no shared/ui/icons.ts).
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TuiIcon } from '@taiga-ui/core';
import { TuiBlockStatus } from '@taiga-ui/layout';

/**
 * Friendly empty / error / 404 state on Taiga's TuiBlockStatus: an icon tile in the top slot, title, message and
 * projected action buttons (stacked and centred by TuiBlockStatus).
 */
@Component({
  selector: 'ecms-empty-state',
  imports: [TuiBlockStatus, TuiIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; padding-block: var(--ecms-space-6); padding-inline: var(--ecms-space-4); }
    .icon {
      display: grid; place-items: center; inline-size: 64px; block-size: 64px; border-radius: 20px;
      background: var(--ecms-surface-2); color: var(--ecms-text-2);
    }
    .icon tui-icon { font-size: 28px; }
    tui-block-status { block-size: auto; }
    .message { display: block; max-inline-size: 46ch; margin-inline: auto; font: var(--ecms-font-body); color: var(--ecms-text-2); }
    .actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); justify-content: center; }
    .actions:empty { display: none; }
  `,
  template: `
    <tui-block-status size="m">
      <div tuiSlot="top" class="icon" aria-hidden="true"><tui-icon [icon]="glyph()" /></div>
      @if (title()) { <h2>{{ title() }}</h2> }
      @if (message()) { <span class="message">{{ message() }}</span> }
      <div tuiSlot="action" class="actions"><ng-content /></div>
    </tui-block-status>
  `,
})
export class EmptyState {
  /** Lucide icon name without the `@tui.` prefix, e.g. 'inbox' */
  readonly icon = input('inbox');
  readonly title = input('');
  readonly message = input('');
  protected readonly glyph = computed(() => `@tui.${this.icon() || 'inbox'}`);
}
