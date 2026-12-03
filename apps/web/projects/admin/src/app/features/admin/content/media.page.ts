// Copied from ECMS Pro apps/web/src/app/features/admin/content/media.page.ts (commit 22554e87), changed: every admin may upload (no permissions).
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { MEDIA_LIMITS } from '@exam/shared';
import { NumPipe } from '../../../core/i18n/pipes';
import { PageHeader } from '../../../core/ui/page-header';
import { MediaLibrary } from '../../../shared/site-editor/media-library';
import { MediaStore } from '../../../shared/site-editor/media-store';

/**
 * /admin/content/media «مكتبة الوسائط»: every image of the site. An upload is resized in the browser (at most 2560 px,
 * WebP copies at 640 / 1280 / 1920 and the 1200×630 share image cut around the focal point) before it is sent; each
 * image has its alt text in both languages and a usage count, and only an unused image can be deleted.
 */
@Component({
  selector: 'ecms-cms-media-page',
  imports: [TranslocoPipe, TuiIcon, NumPipe, PageHeader, MediaLibrary],
  providers: [provideTranslocoScope('cms'), MediaStore],
  template: `
    <section class="page">
      <ecms-page-header [title]="'cms.media.title' | transloco" [subtitle]="'cms.media.subtitle' | transloco" />
      <p class="notice"><tui-icon icon="@tui.image-up" />
        <span>{{ 'cms.media.rules' | transloco: { edge: (limits.maxEdgePx | num), w: limits.og.width, h: limits.og.height } }}</span></p>
      <div class="card">
        <ecms-media-library mode="manage" [canUpload]="true" />
      </div>
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CmsMediaPage {
  protected readonly limits = MEDIA_LIMITS;
}
