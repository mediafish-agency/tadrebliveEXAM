// Copied from ECMS Pro apps/web/src/app/features/admin/content/seo-defaults.page.ts (commit 22554e87), unchanged.
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { VERIFICATION_META_NAMES, type SeoDefaultsGlobal, type VerificationMetaName } from '@exam/shared';
import { I18nService } from '../../../core/i18n/i18n.service';
import { BilingualText } from '../../../shared/site-editor/bilingual-text';
import { MediaField } from '../../../shared/site-editor/media-field';
import { MediaStore } from '../../../shared/site-editor/media-store';
import { titleTemplateOk, withTemplateTokens } from './content-meta';
import { GlobalFrame, injectCmsAccess, injectGlobalEditor } from './global-frame';
import { LabelFor } from '../../../shared/site-editor/label-for';


/**
 * /admin/content/seo «محركات البحث»: the site-wide SEO defaults (`seo_defaults`) — the `<title>` pattern, the
 * description and share image a page falls back to, and the allowlisted verification tags (Google Search Console,
 * Facebook domain, Bing). The per-page SEO lives in each page's «محركات البحث» tab.
 */
@Component({
  selector: 'ecms-cms-seo-defaults-page',
  imports: [FormsModule, TranslocoPipe, TuiError, TuiInput, TuiLabel, LabelFor, TuiTextfield, BilingualText, GlobalFrame, MediaField],
  providers: [provideTranslocoScope('cms'), MediaStore],
  template: `
    <section class="page narrow">
      <ecms-global-frame [state]="$any(seo)" [readonly]="ro()" [title]="'cms.seoDefaults.title' | transloco" [subtitle]="'cms.seoDefaults.subtitle' | transloco">
        @if (seo.value(); as v) {
          <div class="card stack">
            <h2 class="sub">{{ 'cms.seoDefaults.defaults' | transloco }}</h2>
            <ecms-bilingual-text [label]="'cms.seoDefaults.titleTemplate' | transloco" [value]="v.titleTemplate" [max]="120" [readonly]="ro()" path="titleTemplate"
                                 [error]="templateError()" [hint]="templateHint()" (valueChange)="seo.set({ ...v, titleTemplate: $event })" />
            <ecms-bilingual-text kind="textarea" [label]="'cms.seoDefaults.description' | transloco" [value]="v.description" [max]="300" [readonly]="ro()"
                                 path="description" [hint]="'cms.seoDefaults.descriptionHint' | transloco" (valueChange)="seo.set({ ...v, description: $event })" />
            <ecms-media-field [label]="'cms.seoDefaults.ogImage' | transloco" [value]="v.ogImageMediaId ? { mediaId: v.ogImageMediaId } : null" [readonly]="ro()"
                              path="ogImage" [hint]="'cms.seo.ogImageHint' | transloco" (valueChange)="seo.set({ ...v, ogImageMediaId: $event?.mediaId ?? null })" />
          </div>
          <div class="card stack">
            <h2 class="sub">{{ 'cms.seoDefaults.verification' | transloco }}</h2>
            <p class="lead">{{ 'cms.seoDefaults.verificationHint' | transloco }}</p>
            @for (n of names; track n) {
              <div class="field">
                <tui-textfield [invalid]="bad(n)">
                  <label tuiLabel>{{ ('cms.seoDefaults.tag.' + tagKey(n)) | transloco }}</label>
                  <input tuiInput dir="ltr" autocomplete="off" spellcheck="false" maxlength="100" [readOnly]="ro()" [ngModel]="v.verification[n] ?? ''"
                         (ngModelChange)="setTag(v, n, $event)" [attr.data-testid]="'cms-field-verification-' + tagKey(n)" />
                </tui-textfield>
                @if (bad(n)) { <tui-error [error]="'cms.seoDefaults.tagInvalid' | transloco" /> }
                @else { <small class="field-hint"><bdi dir="ltr">&lt;meta name="{{ n }}" content="…"&gt;</bdi></small> }
              </div>
            }
          </div>
        }
      </ecms-global-frame>
    </section>
  `,
  styles: `
    .stack { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .stack + .stack { margin-block-start: var(--ecms-space-4); }
    .sub { margin: 0; font: var(--ecms-font-heading); }
    .lead { margin: calc(-1 * var(--ecms-space-2)) 0 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .field-hint { text-align: start; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CmsSeoDefaultsPage {
  private readonly i18n = inject(I18nService);
  private readonly access = injectCmsAccess();
  protected readonly ro = computed(() => !this.access.edit());
  protected readonly seo = injectGlobalEditor('seo_defaults');
  protected readonly names = VERIFICATION_META_NAMES;
  protected readonly templateHint = computed(() => withTemplateTokens(this.i18n.t('cms.seoDefaults.titleTemplateHint')));
  protected readonly templateError = computed(() => {
    const t = this.seo.value()?.titleTemplate;
    return t && (!titleTemplateOk(t.ar) || !titleTemplateOk(t.en)) ? withTemplateTokens(this.i18n.t('cms.seoDefaults.titleTemplateInvalid')) : null;
  });

  /** an i18n-safe key for a meta name (`msvalidate.01` has a dot) */
  protected tagKey(n: VerificationMetaName): string {
    return n.replace(/[^a-z]/g, '');
  }

  protected bad(n: VerificationMetaName): boolean {
    return this.seo.problems().includes(`verification.${n}`);
  }

  protected setTag(v: SeoDefaultsGlobal, n: VerificationMetaName, text: string): void {
    const verification = { ...v.verification };
    const t = text.trim();
    if (t) verification[n] = t;
    else delete verification[n];
    this.seo.set({ ...v, verification });
  }
}
