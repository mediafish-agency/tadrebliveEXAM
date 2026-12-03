// Copied from ECMS Pro apps/web/src/app/features/admin/content/content-layout.ts (commit 22554e87), changed: every item for every admin (no permissions).
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TID } from '@exam/shared';
import { CONTENT_NAV } from './content-meta';

/**
 * /content: the content screens' own menu (start side; a scrolling strip on phones) around the routed screen.
 * The page editor is routed outside this layout so it gets the whole width.
 */
@Component({
  selector: 'ecms-content-layout',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, TranslocoPipe, TuiIcon],
  providers: [provideTranslocoScope('cms')],
  template: `
    <div class="layout">
      <nav class="side" [attr.aria-label]="'cms.title' | transloco">
        <span class="head">{{ 'cms.title' | transloco }}</span>
        @for (n of items(); track n.key) {
          <a class="item" [routerLink]="n.key" routerLinkActive="on" [attr.data-testid]="CMS_TID.nav(n.key)">
            <tui-icon [icon]="'@tui.' + n.icon" /><span>{{ ('cms.nav.' + n.key) | transloco }}</span>
          </a>
        }
      </nav>
      <div class="main"><router-outlet /></div>
    </div>
  `,
  styles: `
    :host { display: block; }
    .layout { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 0; min-block-size: 100%; }
    .side { position: sticky; inset-block-start: 0; align-self: start; display: flex; flex-direction: column; gap: 2px;
      padding: var(--ecms-space-5) var(--ecms-space-3); }
    .head { font: var(--ecms-font-overline); color: var(--ecms-text-2); padding: 0 var(--ecms-space-3) var(--ecms-space-2); }
    .item { position: relative; display: flex; align-items: center; gap: var(--ecms-space-2); padding: 8px var(--ecms-space-3); border-radius: var(--ecms-radius-m);
      color: var(--ecms-text); text-decoration: none; font: var(--ecms-font-body); min-block-size: 40px; }
    .item:hover { background: var(--ecms-surface-2); }
    .item.on { background: var(--ecms-surface); box-shadow: var(--ecms-elevation-1); font-weight: 500; }
    .item.on::before { content: ''; position: absolute; inset-block: 8px; inset-inline-start: 0; inline-size: 3px; border-radius: 2px; background: var(--ecms-signal); }
    .item tui-icon { font-size: 18px; color: var(--ecms-text-2); flex: none; }
    .item:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .main { min-inline-size: 0; }
    @media (max-width: 959.98px) {
      .layout { grid-template-columns: minmax(0, 1fr); }
      .side { position: static; flex-direction: row; overflow-x: auto; padding: var(--ecms-space-3) var(--ecms-space-4) 0; gap: var(--ecms-space-1); scrollbar-width: none; }
      .head { display: none; }
      .item { flex: none; white-space: nowrap; min-block-size: 44px; }
      .item.on::before { inset-block: auto 0; inset-inline: 10px; inline-size: auto; block-size: 3px; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContentLayout {
  protected readonly CMS_TID = TID.cms;
  protected readonly items = () => CONTENT_NAV;
}
