// Copied from ECMS Pro apps/web/src/app/features/admin/content/nav-links-editor.ts (commit 22554e87), unchanged.
import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { CdkDrag, CdkDragHandle, CdkDropList, type CdkDragDrop } from '@angular/cdk/drag-drop';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { catchError, of } from 'rxjs';
import type { CmsNavLink, CmsPageListItem, SiteLink } from '@exam/shared';
import { I18nService } from '../../../core/i18n/i18n.service';
import { NumPipe } from '../../../core/i18n/pipes';
import { moveItem, removeAt } from '../../../shared/site-editor/doc-ops';
import { SITE_EDITOR_API } from '../../../shared/site-editor/editor-api';
import { LinkField, linkTargetIcon } from '../../../shared/site-editor/link-picker';
import { pagePublicPath } from '../../../shared/site-editor/links';

/** The CMS page a link points at (kept in step with a slug change by the API), or null for any other target. */
export function pageIdFor(href: string, pages: readonly Pick<CmsPageListItem, 'id' | 'kind' | 'slug'>[]): number | null {
  return pages.find((p) => pagePublicPath(p) === href)?.id ?? null;
}

/** A new, empty link (the label is filled in the editor, the target picked with the link dialog). */
export const newNavLink = (): CmsNavLink => ({ label: { ar: '', en: '' }, href: '/', pageId: null });

/**
 * A menu of links (`CmsNavLink[]`: the header menu, a footer column): each link is a card with its label in Arabic
 * and English and its target (a page, an allowlisted URL or an anchor, through the link dialog); drag or ↑ ↓ to
 * reorder; one level of sub-links when `nested` (the header menu's drop-downs).
 */
@Component({
  selector: 'ecms-nav-links-editor',
  imports: [CdkDrag, CdkDragHandle, CdkDropList, TranslocoPipe, TuiButton, TuiIcon, LinkField, NumPipe],
  template: `
    <div class="head">
      <span class="label">{{ label() }}</span>
      <bdi dir="ltr" class="count">{{ links().length | num }} / {{ max() | num }}</bdi>
    </div>
    <ol class="links" cdkDropList [cdkDropListDisabled]="readonly()" (cdkDropListDropped)="drop($event)">
      @for (l of links(); track $index; let i = $index) {
        <li class="link" cdkDrag cdkDragLockAxis="y" [class.open]="open() === i" [attr.data-incomplete]="!l.label.ar.trim() || null">
          <header class="row">
            @if (!readonly()) {
              <button type="button" class="grip" cdkDragHandle tabindex="-1" [attr.aria-label]="'cms.inspector.drag' | transloco"><tui-icon icon="@tui.grip-vertical" /></button>
            }
            <button type="button" class="toggle" [attr.aria-expanded]="open() === i" (click)="open.set(open() === i ? null : i)">
              <tui-icon [icon]="icon(l.href)" class="t-ico" />
              <span class="txt">
                <bdi class="name">{{ i18n.l(l.label) || ('cms.nav.untitled' | transloco) }}</bdi>
                <bdi dir="ltr" class="href">{{ l.href }}</bdi>
              </span>
              @if (l.children?.length) { <span class="kids">{{ 'cms.nav.subLinks' | transloco: { n: (l.children!.length | num) } }}</span> }
            </button>
            @if (!readonly()) {
              <div class="btns">
                <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.arrow-up" [disabled]="i === 0" (click)="move(i, i - 1)">{{ 'cms.inspector.up' | transloco }}</button>
                <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.arrow-down" [disabled]="i === links().length - 1" (click)="move(i, i + 1)">{{ 'cms.inspector.down' | transloco }}</button>
                <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.trash-2" (click)="remove(i)">{{ 'common.delete' | transloco }}</button>
              </div>
            }
          </header>
          @if (open() === i) {
            <div class="body">
              <ecms-link-field [label]="'cms.nav.link' | transloco" [value]="asSiteLink(l)" [required]="true" [readonly]="readonly()"
                               [missing]="{ ar: !l.label.ar.trim(), en: !l.label.en.trim() }" [path]="path() + '.' + i" (valueChange)="setLink(i, $event)" />
              @if (nested()) {
                <ecms-nav-links-editor class="kids-editor" [label]="'cms.nav.children' | transloco" [links]="l.children ?? []" [nested]="false" [max]="12"
                                       [readonly]="readonly()" [path]="path() + '.' + i + '.children'" (linksChange)="setChildren(i, $event)" />
              }
            </div>
          }
        </li>
      } @empty {
        <li class="empty">{{ 'cms.nav.empty' | transloco }}</li>
      }
    </ol>
    @if (!readonly() && links().length < max()) {
      <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.plus" class="add" (click)="add()">{{ 'cms.nav.add' | transloco }}</button>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .head { display: flex; align-items: baseline; justify-content: space-between; }
    .label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .count { font: var(--ecms-font-caption); color: var(--ecms-text-3); }
    .links { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .link { border-radius: var(--ecms-radius-m); background: var(--ecms-surface); box-shadow: inset 0 0 0 1px var(--ecms-border); }
    .link.open { box-shadow: inset 0 0 0 1px var(--ecms-border-strong); }
    .link[data-incomplete] { box-shadow: inset calc(3px * var(--tui-inline, 1)) 0 0 var(--ecms-warn), inset 0 0 0 1px var(--ecms-border); }
    .row { display: flex; align-items: center; gap: 2px; padding: 2px; min-block-size: 44px; }
    .grip { display: grid; place-items: center; inline-size: 24px; block-size: 36px; border: 0; background: none; color: var(--ecms-text-3); cursor: grab; flex: none; }
    .toggle { flex: 1; min-inline-size: 0; display: flex; align-items: center; gap: var(--ecms-space-2); padding: 6px; border: 0; background: none; color: inherit;
      font: inherit; text-align: start; cursor: pointer; border-radius: var(--ecms-radius-s); }
    .toggle:hover { background: var(--ecms-surface-2); }
    .toggle:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: -2px; }
    .t-ico { font-size: 18px; color: var(--ecms-text-2); flex: none; }
    .txt { display: flex; flex-direction: column; min-inline-size: 0; flex: 1; }
    .name { font: var(--ecms-font-body); font-weight: 500; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .href { font: var(--ecms-font-caption); color: var(--ecms-text-3); text-align: start; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .kids { font: var(--ecms-font-caption); color: var(--ecms-text-2); white-space: nowrap; }
    .btns { display: flex; flex: none; }
    .body { display: flex; flex-direction: column; gap: var(--ecms-space-3); padding: var(--ecms-space-3); border-block-start: 1px solid var(--ecms-border); }
    .kids-editor { padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .empty { padding: var(--ecms-space-3); color: var(--ecms-text-2); font: var(--ecms-font-caption); text-align: center;
      border-radius: var(--ecms-radius-m); box-shadow: inset 0 0 0 1px var(--ecms-border); }
    .add { align-self: flex-start; }
    .cdk-drag-preview { box-shadow: var(--ecms-elevation-3); }
    .cdk-drag-placeholder { opacity: .35; }
    .cdk-drag-animating, .links.cdk-drop-list-dragging .link:not(.cdk-drag-placeholder) { transition: transform 200ms var(--ecms-ease); }
    @media (prefers-reduced-motion: reduce) { .cdk-drag-animating, .links.cdk-drop-list-dragging .link { transition: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NavLinksEditor {
  readonly label = input('');
  readonly links = input<readonly CmsNavLink[]>([]);
  /** links may have one level of sub-links (the header menu) */
  readonly nested = input(false);
  readonly max = input(12);
  readonly readonly = input(false);
  /** the data path of the list (test ids, problems) */
  readonly path = input('items');
  readonly linksChange = output<CmsNavLink[]>();

  protected readonly i18n = inject(I18nService);
  private readonly api = inject(SITE_EDITOR_API);
  private readonly pages = toSignal(this.api.pages().pipe(catchError(() => of([] as CmsPageListItem[]))), { initialValue: [] as CmsPageListItem[] });
  protected readonly open = signal<number | null>(null);
  protected readonly icon = linkTargetIcon;

  protected asSiteLink(l: CmsNavLink): SiteLink {
    return { label: l.label, href: l.href };
  }

  private emit(list: CmsNavLink[]): void {
    if (!this.readonly()) this.linksChange.emit(list);
  }

  protected add(): void {
    const list = [...this.links(), newNavLink()];
    this.emit(list);
    this.open.set(list.length - 1);
  }

  protected remove(i: number): void {
    this.emit(removeAt(this.links(), i));
    this.open.set(null);
  }

  protected move(from: number, to: number): void {
    if (to < 0 || to >= this.links().length) return;
    this.emit(moveItem(this.links(), from, to));
    if (this.open() === from) this.open.set(to);
    else if (this.open() === to) this.open.set(from);
  }

  protected drop(e: CdkDragDrop<unknown>): void {
    if (e.previousIndex !== e.currentIndex) this.move(e.previousIndex, e.currentIndex);
  }

  /** the label / target changed: the page id follows the target */
  protected setLink(i: number, v: SiteLink | null): void {
    if (!v) return;
    const cur = this.links()[i]!;
    const next: CmsNavLink = { ...cur, label: v.label, href: v.href, pageId: pageIdFor(v.href, this.pages()) };
    const list = [...this.links()];
    list[i] = next;
    this.emit(list);
  }

  protected setChildren(i: number, children: CmsNavLink[]): void {
    const list = [...this.links()];
    const next: CmsNavLink = { ...list[i]! };
    if (children.length) next.children = children;
    else delete next.children;
    list[i] = next;
    this.emit(list);
  }
}
