// Copied from ECMS Pro apps/web/src/app/core/ui/page-header.ts (commit 22554e87), changed: no favorites pin or breadcrumb title (the admin site has neither).
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TuiTitle } from '@taiga-ui/core';
import { TuiHeader } from '@taiga-ui/layout';

/**
 * Page title row (TuiHeader): signal title (red chevron, mirrored in RTL) + subtitle in a TuiTitle group, projected
 * actions in the accessories slot on the end side.
 *   <ecms-page-header [title]="…" [subtitle]="…"><button …>…</button></ecms-page-header>
 */
@Component({
  selector: 'ecms-page-header',
  imports: [TuiHeader, TuiTitle],
  template: `
    <header tuiHeader class="head">
      <hgroup tuiTitle>
        <h1 class="signal-title">{{ title() }}</h1>
        @if (subtitle()) { <p tuiSubtitle class="subtitle">{{ subtitle() }}</p> }
      </hgroup>
      <div tuiAccessories class="actions">
        <ng-content />
      </div>
    </header>
  `,
  styles: `
    :host { display: block; }
    .head { flex-wrap: wrap; align-items: center; min-block-size: 44px; }
    h1 { overflow-wrap: anywhere; }
    .subtitle { padding-inline-start: 20px; font: var(--ecms-font-label); font-weight: 400; color: var(--ecms-text-2); }
    .actions { flex-wrap: wrap; gap: var(--ecms-space-2); white-space: normal; }
    .actions:empty { display: none; }
    @media (max-width: 599.98px) { h1 { font-size: 19px; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PageHeader {
  readonly title = input.required<string>();
  readonly subtitle = input<string | null>(null);
  /** @deprecated kept for API compatibility; the signal chevron replaces page icons. */
  readonly icon = input<string | null>(null);
}
