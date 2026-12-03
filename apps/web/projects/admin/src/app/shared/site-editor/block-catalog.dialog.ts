// Copied from ECMS Pro apps/web/src/app/shared/site-editor/block-catalog.dialog.ts (commit 22554e87), unchanged.
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { BLOCK_GROUPS, BLOCK_GROUP_LABELS, PAGE_BLOCK_TYPES, SITE_BLOCKS, TID, type BlockDef, type SiteBlockType } from '@exam/shared';
import { I18nService } from '../../core/i18n/i18n.service';
import { LabelPipe } from '../../core/i18n/pipes';
import { dialogContext } from '../../core/ui/dialogs';
import { BlockThumb } from './block-thumb';
import { LabelFor } from './label-for';

export interface BlockChoice {
  type: SiteBlockType;
  variant: string;
}

/**
 * «إضافة قسم»: the page blocks of the catalog grouped like docs/SAAS-DESIGN.md §5.2 (hero, content, social proof,
 * conversion, data-bound), each with a thumbnail per layout; a click adds that block in that layout.
 */
@Component({
  selector: 'ecms-block-catalog-dialog',
  imports: [FormsModule, TranslocoPipe, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiTextfield, BlockThumb, LabelPipe],
  template: `
    <div class="dialog-form">
      <tui-textfield iconStart="@tui.search">
        <label tuiLabel>{{ 'cms.catalog.search' | transloco }}</label>
        <input tuiInput autocomplete="off" [ngModel]="q()" (ngModelChange)="q.set($event)" />
      </tui-textfield>
      <div class="groups">
        @for (g of groups(); track g.key) {
          <section class="group" [attr.aria-labelledby]="'cat-' + g.key">
            <h3 [id]="'cat-' + g.key">{{ g.label | l }}</h3>
            @for (b of g.blocks; track b.type) {
              <div class="block">
                <div class="b-head"><tui-icon [icon]="'@tui.' + b.icon" /><span>{{ b.label | l }}</span>
                  @if (b.dataBound) { <small class="tag">{{ 'cms.catalog.dataBound' | transloco }}</small> }</div>
                <div class="variants">
                  @for (v of b.variants; track v.value) {
                    <button type="button" class="variant" [attr.data-testid]="$first ? TID.cms.blockOption(b.type) : TID.cms.blockOption(b.type + '-' + v.value)"
                            [attr.aria-label]="(b.label | l) + ' — ' + (v.label | l)"
                            (click)="ctx.close({ type: $any(b.type), variant: v.value })">
                      <ecms-block-thumb [type]="b.type" [variant]="v.value" />
                      <span>{{ v.label | l }}</span>
                    </button>
                  }
                </div>
              </div>
            }
          </section>
        } @empty {
          <p class="muted">{{ 'cms.catalog.noMatch' | transloco }}</p>
        }
      </div>
    </div>
  `,
  styles: `
    .groups { display: flex; flex-direction: column; gap: var(--ecms-space-5); max-block-size: 64dvh; overflow: auto; padding: 2px; }
    .group { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    h3 { margin: 0; font: var(--ecms-font-overline); color: var(--ecms-text-2); text-transform: none; }
    .block { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .b-head { display: flex; align-items: center; gap: var(--ecms-space-2); font: var(--ecms-font-subheading); }
    .b-head tui-icon { font-size: 18px; color: var(--ecms-text-2); }
    .tag { font: var(--ecms-font-caption); color: var(--ecms-info); background: var(--ecms-info-bg); padding: 1px 6px; border-radius: var(--ecms-radius-pill); }
    .variants { display: grid; grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); gap: var(--ecms-space-2); }
    .variant { display: flex; flex-direction: column; gap: 6px; padding: 6px; border: 0; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2);
      color: inherit; font: var(--ecms-font-caption); cursor: pointer; transition: box-shadow var(--ecms-dur) var(--ecms-ease); }
    .variant:hover { box-shadow: inset 0 0 0 2px var(--ecms-ink); }
    .variant:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .muted { color: var(--ecms-text-2); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlockCatalogDialog {
  protected readonly TID = TID;
  protected readonly ctx = dialogContext<void, BlockChoice>();
  private readonly i18n = inject(I18nService);
  protected readonly q = signal('');

  protected readonly groups = computed(() => {
    const q = this.q().trim().toLowerCase();
    const match = (b: BlockDef) =>
      !q || b.label.ar.includes(q) || b.label.en.toLowerCase().includes(q) || b.type.includes(q) || b.variants.some((v) => v.label.ar.includes(q) || v.label.en.toLowerCase().includes(q));
    return BLOCK_GROUPS.map((key) => ({
      key,
      label: BLOCK_GROUP_LABELS[key],
      blocks: PAGE_BLOCK_TYPES.map((t) => SITE_BLOCKS[t] as BlockDef).filter((b) => b.group === key && match(b)),
    })).filter((g) => g.blocks.length);
  });

  /** keeps the language dependency visible to the template's pipes */
  protected readonly lang = this.i18n.lang;
}
