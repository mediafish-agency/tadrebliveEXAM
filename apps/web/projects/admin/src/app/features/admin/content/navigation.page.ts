// Copied from ECMS Pro apps/web/src/app/features/admin/content/navigation.page.ts (commit 22554e87), changed: no «Powered by» switch (exam's footer has none, site-kit layout.ts).
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiTabs } from '@taiga-ui/kit';
import type { CmsNavLink, ContactGlobal, FooterGlobal, L, SocialGlobal } from '@exam/shared';
import { I18nService } from '../../../core/i18n/i18n.service';
import { NumPipe } from '../../../core/i18n/pipes';
import { BilingualText } from '../../../shared/site-editor/bilingual-text';
import { moveItem, removeAt } from '../../../shared/site-editor/doc-ops';
import { LinkField } from '../../../shared/site-editor/link-picker';
import { missingMarks } from './global-editor.state';
import { GlobalFrame, injectCmsAccess, injectGlobalEditor } from './global-frame';
import { SOCIAL_KEYS } from './content-meta';
import { NavLinksEditor } from './nav-links-editor';
import { LabelFor } from '../../../shared/site-editor/label-for';

type NavTab = 'header' | 'footer' | 'contact' | 'social';


/**
 * /admin/content/navigation «القوائم والتذييل»: the site-wide globals around every page — the header menu and its
 * button (`nav`), the footer columns (`footer`), the contact details (`contact`: footer, contact page, JSON-LD) and
 * the social profiles (`social`). Each tab is one global with its own draft, autosave and «نشر».
 */
@Component({
  selector: 'ecms-cms-navigation-page',
  imports: [
    FormsModule, TranslocoPipe, TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiTabs, TuiTextfield, BilingualText, GlobalFrame, LinkField,
    NavLinksEditor, NumPipe,
  ],
  providers: [provideTranslocoScope('cms')],
  template: `
    <section class="page">
      <header class="intro">
        <h1 class="signal-title">{{ 'cms.navigation.title' | transloco }}</h1>
        <p>{{ 'cms.navigation.subtitle' | transloco }}</p>
      </header>
      <tui-tabs class="tabs" [activeItemIndex]="tabs.indexOf(tab())" (activeItemIndexChange)="tab.set(tabs[$event]!)">
        @for (t of tabs; track t) {
          <button tuiTab type="button" role="tab" [attr.aria-selected]="tab() === t" [id]="'nav-tab-' + t" aria-controls="nav-panel">{{ ('cms.navigation.tab.' + t) | transloco }}</button>
        }
      </tui-tabs>

      <div id="nav-panel" role="tabpanel" [attr.aria-labelledby]="'nav-tab-' + tab()">
        @switch (tab()) {
          @case ('header') {
            <ecms-global-frame [state]="$any(nav)" [section]="true" [readonly]="ro()" [title]="'cms.navigation.tab.header' | transloco" [subtitle]="'cms.navigation.headerHint' | transloco">
              @if (nav.value(); as v) {
                <div class="card cols">
                  <ecms-nav-links-editor [label]="'cms.navigation.menuLinks' | transloco" [links]="v.items" [nested]="true" [max]="12" [readonly]="ro()" path="items"
                                         (linksChange)="nav.set({ ...v, items: $event })" />
                  <div class="side">
                    <ecms-link-field [label]="'cms.navigation.cta' | transloco" [value]="v.cta" [readonly]="ro()" path="cta"
                                     [missing]="marks(nav.missing(), 'cta.label')" [hint]="'cms.navigation.ctaHint' | transloco"
                                     (valueChange)="nav.set({ ...v, cta: $event })" />
                  </div>
                </div>
              }
            </ecms-global-frame>
          }
          @case ('footer') {
            <ecms-global-frame [state]="$any(footer)" [section]="true" [readonly]="ro()" [title]="'cms.navigation.tab.footer' | transloco" [subtitle]="'cms.navigation.footerHint' | transloco">
              @if (footer.value(); as v) {
                <div class="columns">
                  @for (c of v.columns; track $index; let i = $index) {
                    <section class="card column">
                      <header class="col-head">
                        <span class="col-no"><bdi dir="ltr">{{ i + 1 | num }}</bdi></span>
                        <span class="col-name">{{ i18n.l(c.title) || ('cms.navigation.column' | transloco) }}</span>
                        @if (!ro()) {
                          <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.arrow-up" [disabled]="i === 0"
                                  (click)="moveColumn(v, i, i - 1)">{{ 'cms.inspector.up' | transloco }}</button>
                          <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.arrow-down" [disabled]="i === v.columns.length - 1"
                                  (click)="moveColumn(v, i, i + 1)">{{ 'cms.inspector.down' | transloco }}</button>
                          <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.trash-2" (click)="removeColumn(v, i)">{{ 'common.delete' | transloco }}</button>
                        }
                      </header>
                      <ecms-bilingual-text [label]="'cms.navigation.columnTitle' | transloco" [value]="c.title" [max]="60" [required]="true" [readonly]="ro()"
                                           [path]="'columns.' + i + '.title'" [missing]="marks(footer.missing(), 'columns.' + i + '.title')"
                                           (valueChange)="setColumn(v, i, { title: $event })" />
                      <ecms-nav-links-editor [label]="'cms.navigation.columnLinks' | transloco" [links]="c.links" [max]="12" [readonly]="ro()"
                                             [path]="'columns.' + i + '.links'" (linksChange)="setColumn(v, i, { links: $event })" />
                    </section>
                  }
                  @if (!ro() && v.columns.length < 6) {
                    <button type="button" class="add-col" (click)="addColumn(v)"><tui-icon icon="@tui.plus" />{{ 'cms.navigation.addColumn' | transloco }}</button>
                  }
                </div>
                <div class="card stack">
                  <ecms-bilingual-text [label]="'cms.navigation.legalLine' | transloco" [value]="v.legalLine" [max]="200" [readonly]="ro()" path="legalLine"
                                       [hint]="'cms.navigation.legalLineHint' | transloco" (valueChange)="footer.set({ ...v, legalLine: $event })" />
                </div>
              }
            </ecms-global-frame>
          }
          @case ('contact') {
            <ecms-global-frame [state]="$any(contact)" [section]="true" [readonly]="ro()" [title]="'cms.navigation.tab.contact' | transloco" [subtitle]="'cms.navigation.contactHint' | transloco">
              @if (contact.value(); as v) {
                <div class="card stack">
                  <div class="field">
                    <span class="label">{{ 'cms.contact.phones' | transloco }}</span>
                    @for (p of v.phones; track $index; let i = $index) {
                      <div class="inline">
                        <tui-textfield iconStart="@tui.phone" class="grow" [invalid]="bad(contact.problems(), 'phones.' + i)">
                          <label tuiLabel>{{ 'cms.contact.phone' | transloco: { n: (i + 1 | num) } }}</label>
                          <input tuiInput dir="ltr" inputmode="tel" autocomplete="off" [readOnly]="ro()" [ngModel]="p" (ngModelChange)="setPhone(v, i, $event)" />
                        </tui-textfield>
                        @if (!ro()) {
                          <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.trash-2" (click)="contact.set({ ...v, phones: drop(v.phones, i) })">{{ 'common.delete' | transloco }}</button>
                        }
                      </div>
                      @if (bad(contact.problems(), 'phones.' + i)) { <tui-error [error]="'cms.contact.phoneInvalid' | transloco" /> }
                    }
                    @if (!ro() && v.phones.length < 5) {
                      <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.plus" class="start" (click)="contact.set({ ...v, phones: [...v.phones, ''] })">{{ 'cms.contact.addPhone' | transloco }}</button>
                    }
                  </div>
                  <div class="form-grid">
                    <div class="field">
                      <tui-textfield iconStart="@tui.message-circle" [invalid]="bad(contact.problems(), 'whatsapp')">
                        <label tuiLabel>{{ 'cms.contact.whatsapp' | transloco }}</label>
                        <input tuiInput dir="ltr" inputmode="tel" autocomplete="off" [readOnly]="ro()" [ngModel]="v.whatsapp ?? ''"
                               (ngModelChange)="contact.set({ ...v, whatsapp: digits($event) })" />
                      </tui-textfield>
                      @if (bad(contact.problems(), 'whatsapp')) { <tui-error [error]="'cms.contact.whatsappInvalid' | transloco" /> }
                      @else { <small class="field-hint">{{ 'cms.contact.whatsappHint' | transloco }}</small> }
                    </div>
                    <div class="field">
                      <tui-textfield iconStart="@tui.mail" [invalid]="bad(contact.problems(), 'email')">
                        <label tuiLabel>{{ 'cms.contact.email' | transloco }}</label>
                        <input tuiInput dir="ltr" inputmode="email" autocomplete="off" [readOnly]="ro()" [ngModel]="v.email ?? ''"
                               (ngModelChange)="contact.set({ ...v, email: $event.trim() || null })" />
                      </tui-textfield>
                      @if (bad(contact.problems(), 'email')) { <tui-error [error]="'cms.contact.emailInvalid' | transloco" /> }
                    </div>
                  </div>
                  <ecms-bilingual-text kind="textarea" [label]="'cms.contact.address' | transloco" [value]="v.address" [max]="200" [readonly]="ro()" path="address"
                                       (valueChange)="contact.set({ ...v, address: $event })" />
                  <ecms-bilingual-text [label]="'cms.contact.hours' | transloco" [value]="v.hours" [max]="120" [readonly]="ro()" path="hours"
                                       [hint]="'cms.contact.hoursHint' | transloco" (valueChange)="contact.set({ ...v, hours: $event })" />
                </div>
              }
            </ecms-global-frame>
          }
          @case ('social') {
            <ecms-global-frame [state]="$any(social)" [section]="true" [readonly]="ro()" [title]="'cms.navigation.tab.social' | transloco" [subtitle]="'cms.navigation.socialHint' | transloco">
              @if (social.value(); as v) {
                <div class="card form-grid">
                  @for (s of socialKeys; track s.key) {
                    <div class="field">
                      <tui-textfield [iconStart]="'@tui.' + s.icon" [invalid]="bad(social.problems(), s.key)">
                        <label tuiLabel>{{ ('cms.social.' + s.key) | transloco }}</label>
                        <input tuiInput dir="ltr" inputmode="url" autocomplete="off" [placeholder]="s.example" [readOnly]="ro()" [ngModel]="v[s.key] ?? ''"
                               (ngModelChange)="setSocial(v, s.key, $event)" />
                      </tui-textfield>
                      @if (bad(social.problems(), s.key)) { <tui-error [error]="'cms.social.invalid' | transloco" /> }
                    </div>
                  }
                </div>
              }
            </ecms-global-frame>
          }
        }
      </div>
    </section>
  `,
  styles: `
    .intro h1 { margin: 0; }
    .intro p { margin: var(--ecms-space-1) 0 0; color: var(--ecms-text-2); font: var(--ecms-font-label); font-weight: 400; }
    .tabs { border-block-end: 1px solid var(--ecms-border); }
    .cols { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: var(--ecms-space-5); align-items: start; }
    @media (max-width: 1199.98px) { .cols { grid-template-columns: minmax(0, 1fr); } }
    .columns { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: var(--ecms-space-4); align-items: start; }
    .column, .stack { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .stack { margin-block-start: var(--ecms-space-4); }
    .col-head { display: flex; align-items: center; gap: var(--ecms-space-2); }
    .col-no { display: grid; place-items: center; inline-size: 28px; block-size: 28px; border-radius: var(--ecms-radius-s); background: var(--ecms-surface-2);
      font: var(--ecms-font-label); flex: none; }
    .col-name { flex: 1; min-inline-size: 0; font: var(--ecms-font-subheading); overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .add-col { display: flex; align-items: center; justify-content: center; gap: var(--ecms-space-2); min-block-size: 120px; border: 1px dashed var(--ecms-border-strong);
      border-radius: var(--ecms-radius-l); background: none; color: var(--ecms-text-2); font: var(--ecms-font-label); cursor: pointer; }
    .add-col:hover { background: var(--ecms-surface-2); color: var(--ecms-text); }
    .add-col:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .inline { display: flex; align-items: center; gap: var(--ecms-space-2); }
    .grow { flex: 1; min-inline-size: 0; }
    .start { align-self: flex-start; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CmsNavigationPage {
  protected readonly i18n = inject(I18nService);
  protected readonly tabs: readonly NavTab[] = ['header', 'footer', 'contact', 'social'];
  protected readonly tab = signal<NavTab>('header');
  protected readonly socialKeys = SOCIAL_KEYS;
  private readonly access = injectCmsAccess();
  protected readonly ro = computed(() => !this.access.edit());

  protected readonly nav = injectGlobalEditor('nav');
  protected readonly footer = injectGlobalEditor('footer');
  protected readonly contact = injectGlobalEditor('contact');
  protected readonly social = injectGlobalEditor('social');

  protected readonly marks = missingMarks;
  protected readonly bad = (problems: readonly string[], path: string): boolean => problems.includes(path);
  protected readonly drop = <T>(list: readonly T[], i: number): T[] => removeAt(list, i);

  /* footer columns */
  protected addColumn(v: FooterGlobal): void {
    this.footer.set({ ...v, columns: [...v.columns, { title: { ar: '', en: '' }, links: [] }] });
  }
  protected removeColumn(v: FooterGlobal, i: number): void {
    this.footer.set({ ...v, columns: removeAt(v.columns, i) });
  }
  protected moveColumn(v: FooterGlobal, from: number, to: number): void {
    if (to >= 0 && to < v.columns.length) this.footer.set({ ...v, columns: moveItem(v.columns, from, to) });
  }
  protected setColumn(v: FooterGlobal, i: number, patch: Partial<{ title: L; links: CmsNavLink[] }>): void {
    const columns = [...v.columns];
    columns[i] = { ...columns[i]!, ...patch };
    this.footer.set({ ...v, columns });
  }

  /* contact */
  protected setPhone(v: ContactGlobal, i: number, text: string): void {
    const phones = [...v.phones];
    phones[i] = text.trim();
    this.contact.set({ ...v, phones });
  }
  /** the WhatsApp number as international digits (spaces and dashes typed with it are dropped) */
  protected digits(text: string): string | null {
    const d = text.replace(/[\s-]/g, '');
    return d || null;
  }

  /* social */
  protected setSocial(v: SocialGlobal, key: keyof SocialGlobal, url: string): void {
    this.social.set({ ...v, [key]: url.trim() || null });
  }
}
