// Copied from ECMS Pro apps/web/src/app/shared/site-editor/icon-picker.ts (commit 22554e87), unchanged.
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiDropdown, TuiHint, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiChevron } from '@taiga-ui/kit';
import { siteIconSchema } from '@exam/shared';
import { LabelFor } from './label-for';

/**
 * Lucide icons offered first in the picker (the meanings a marketing page needs: the product's own features, trust,
 * money, time, contact). Any other Lucide name can be typed in the search field; it is checked against the catalog's
 * icon rule (siteIconSchema) and shown before it is chosen.
 */
export const SITE_ICONS: readonly string[] = [
  'check', 'circle-check', 'badge-check', 'shield-check', 'sparkles', 'star', 'heart', 'thumbs-up', 'zap', 'rocket', 'target', 'trophy', 'award', 'gift',
  'clipboard-check', 'scan-line', 'qr-code', 'id-card', 'contact', 'users', 'user', 'user-plus', 'user-check', 'users-round', 'graduation-cap', 'school',
  'book-open', 'book', 'notebook-pen', 'pencil', 'library', 'banknote', 'wallet', 'credit-card', 'receipt', 'receipt-text', 'hand-coins', 'coins',
  'piggy-bank', 'calculator', 'percent', 'badge-percent', 'chart-line', 'chart-column', 'chart-pie', 'trending-up', 'calendar', 'calendar-days',
  'calendar-check', 'clock', 'alarm-clock', 'timer', 'hourglass', 'bell', 'bell-ring', 'message-circle', 'message-square', 'messages-square', 'mail', 'send',
  'phone', 'smartphone', 'tablet', 'monitor', 'laptop', 'printer', 'file-text', 'file-spreadsheet', 'file-up', 'file-down', 'upload', 'download', 'cloud',
  'cloud-check', 'database', 'server', 'hard-drive', 'lock', 'lock-keyhole', 'key-round', 'shield', 'fingerprint', 'eye', 'settings', 'sliders-horizontal',
  'wrench', 'layout-dashboard', 'layout-grid', 'list', 'list-checks', 'list-ordered', 'table', 'kanban', 'globe', 'map-pin', 'map', 'building', 'building-2',
  'house', 'store', 'link', 'share-2', 'external-link', 'video', 'circle-play', 'image', 'camera', 'megaphone', 'newspaper', 'circle-help', 'info', 'lightbulb',
  'life-buoy', 'headset', 'handshake', 'smile', 'arrow-right', 'arrow-left', 'chevron-right', 'refresh-cw', 'rotate-ccw', 'repeat', 'infinity', 'layers',
  'boxes', 'package', 'workflow', 'wifi-off', 'plug', 'monitor-smartphone', 'app-window', 'languages', 'type', 'ticket', 'stamp', 'signature',
  'clipboard-list', 'clipboard-pen-line', 'notebook-tabs',
];

/** Whether `name` is an icon name the catalog accepts (lowercase Lucide name, no `@tui.` prefix). */
export const isIconName = (name: string): boolean => siteIconSchema.safeParse(name).success;

/**
 * The inspector's icon control: the current icon as a button; the dropdown has a search field and a grid of icons
 * (`SITE_ICONS`, filtered), plus the typed name itself when it is a valid icon name that is not in the list.
 */
@Component({
  selector: 'ecms-icon-field',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiChevron, TuiDropdown, TuiHint, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiTextfield],
  template: `
    <span class="label">{{ label() }}</span>
    <button tuiButton type="button" size="s" appearance="secondary" tuiChevron class="trigger" [disabled]="readonly()"
            [tuiDropdown]="panel" [tuiDropdownOpen]="open()" (tuiDropdownOpenChange)="open.set($event)" [attr.data-testid]="testId()">
      @if (value()) { <tui-icon [icon]="'@tui.' + value()" class="cur" /> }
      <bdi dir="ltr" class="name">{{ value() || ('cms.icon.none' | transloco) }}</bdi>
    </button>
    <ng-template #panel>
      <div class="panel">
        <tui-textfield iconStart="@tui.search" tuiTextfieldSize="s">
          <label tuiLabel>{{ 'cms.icon.search' | transloco }}</label>
          <input tuiInput dir="ltr" autocomplete="off" [ngModel]="q()" (ngModelChange)="q.set($event)" />
        </tui-textfield>
        <div class="grid" role="listbox" [attr.aria-label]="label()">
          @for (n of shown(); track n) {
            <button type="button" role="option" class="ico" [class.on]="n === value()" [attr.aria-selected]="n === value()" [tuiHint]="n" (click)="choose(n)">
              <tui-icon [icon]="'@tui.' + n" /><span class="sr">{{ n }}</span>
            </button>
          } @empty {
            <p class="muted">{{ 'cms.icon.noMatch' | transloco }}</p>
          }
        </div>
        @if (allowNone()) {
          <button tuiButton type="button" size="xs" appearance="flat" iconStart="@tui.x" (click)="choose(null)">{{ 'cms.icon.clear' | transloco }}</button>
        }
      </div>
    </ng-template>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-1); align-items: flex-start; }
    .label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .trigger { max-inline-size: 100%; }
    .cur { font-size: 18px; margin-inline-end: 6px; }
    .name { font: var(--ecms-font-caption); }
    .panel { display: flex; flex-direction: column; gap: var(--ecms-space-2); padding: var(--ecms-space-3); inline-size: min(340px, 90vw); }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(40px, 1fr)); gap: 4px; max-block-size: 240px; overflow: auto; }
    .ico { display: grid; place-items: center; block-size: 40px; border: 0; border-radius: var(--ecms-radius-s); background: none; color: var(--ecms-text); cursor: pointer; }
    .ico:hover { background: var(--ecms-surface-2); }
    .ico.on { background: var(--ecms-ink-soft); box-shadow: inset 0 0 0 2px var(--ecms-ink); }
    .ico tui-icon { font-size: 20px; }
    .sr { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
    .muted { grid-column: 1 / -1; color: var(--ecms-text-2); margin: 0; font: var(--ecms-font-caption); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IconField {
  readonly label = input('');
  readonly value = input<string | null>(null);
  /** an optional icon (product-tour tabs) can be cleared */
  readonly allowNone = input(false);
  readonly readonly = input(false);
  readonly testId = input<string | null>(null);
  readonly valueChange = output<string | null>();
  protected readonly open = signal(false);
  protected readonly q = signal('');

  protected readonly shown = computed(() => {
    const q = this.q().trim().toLowerCase();
    const list = q ? SITE_ICONS.filter((n) => n.includes(q)) : SITE_ICONS;
    return q && isIconName(q) && !list.includes(q) ? [q, ...list] : list;
  });

  protected choose(name: string | null): void {
    this.open.set(false);
    this.valueChange.emit(name);
  }
}
