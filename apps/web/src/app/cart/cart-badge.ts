import { afterNextRender, ChangeDetectionStrategy, Component, computed, effect, inject, Injector } from '@angular/core';
import { TuiFocusTrap } from '@taiga-ui/cdk';
import { TuiButton, TuiClose, TuiPopup } from '@taiga-ui/core';
import { TuiBadgedContent, TuiBadgeNotification, TuiDrawer } from '@taiga-ui/kit';
import { I18nService } from '../core/i18n';
import { CartPanel } from './cart-panel';
import { focusPageHeading, whenGone } from './cart';
import { CartStore } from './cart.store';

/**
 * The cart's entry in the header (the app's cart badge, APP cart/components/cart-badge, beside its tab bar, which the
 * web header stands for): shown with the count once the cart has a line (cart-badge.html:2). It opens the drawer, which
 * an add opens too. TuiDrawer has no role, focus or Escape of its own: the dialog role, the focus trap (it gives focus
 * back on close) and TuiClose (Escape, a click outside; a confirm stacked above counts as inside) are added here.
 */
@Component({
  selector: 'exam-cart-badge',
  imports: [CartPanel, TuiBadgedContent, TuiBadgeNotification, TuiButton, TuiClose, TuiDrawer, TuiFocusTrap, TuiPopup],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // APP cart-badge.ts:86-97: the count again when the student comes back to the tab
  host: { '(window:focus)': 'store.refresh()', '(document:visibilitychange)': 'visible()' },
  template: `
    @if (store.count() > 0) {
      <tui-badged-content>
        <tui-badge-notification size="s" tuiSlot="top" aria-hidden="true">{{ store.count() }}</tui-badge-notification>
        <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.shopping-cart" aria-haspopup="dialog" [attr.aria-expanded]="store.open()" (click)="store.open.set(true)">
          {{ label() }}
        </button>
      </tui-badged-content>
    }

    <tui-drawer *tuiPopup="store.open()" direction="end" class="drawer" [overlay]="true" tuiFocusTrap role="dialog" aria-modal="true" aria-labelledby="exam-cart-title" (tuiClose)="store.open.set(false)">
      <exam-cart-panel />
    </tui-drawer>
  `,
  styles: `
    /* no box of its own: with no button, the header gets no extra gap */
    :host { display: contents; }
    /* APP core-modal-lateral: 320px at most (theme.design-system.scss:187) */
    .drawer { inline-size: 20rem; }
  `,
})
export class CartBadge {
  protected readonly store = inject(CartStore);
  private readonly i18n = inject(I18nService);
  private readonly injector = inject(Injector);

  /** APP cart-badge.ts a11yLabel (:114-121): "Cart, 3 items" */
  protected readonly label = computed(() => {
    const n = this.store.count();
    return `${this.i18n.t('cart.title')}, ${n === 1 ? this.i18n.t('cart.item_count_one') : this.i18n.t('cart.item_count', { count: n })}`;
  });

  constructor() {
    // the focus trap gives focus back to the element focused before the drawer; when that is gone (this button hides
    // at 0 items), the page's h1
    let was = false;
    effect(() => {
      const open = this.store.open();
      if (was && !open) {
        // the drawer opened from the header next time must not repeat the last add's words
        this.store.said.set('');
        // after the drawer has left: its focus trap gives focus back first, where it can
        afterNextRender(() => whenGone(document.querySelector('tui-drawer'), () => this.refocus()), { injector: this.injector });
      }
      was = open;
    });
  }

  protected visible(): void {
    if (document.visibilityState === 'visible') void this.store.refresh();
  }

  private refocus(): void {
    const a = document.activeElement;
    // the old drawer has left by now: focus in a drawer is a new one
    if (!a || a === document.body) focusPageHeading();
  }
}
