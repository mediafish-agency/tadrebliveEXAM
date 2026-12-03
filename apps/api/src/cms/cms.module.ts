// Copied from ECMS Pro apps/api/src/cms/cms.module.ts (commit 22554e87), changed: no posts, hooks or publish job; AdminModule for the guard.
import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { MediaModule } from '../media/media.module.js';
import { CmsController } from './cms.controller.js';
import { GlobalsService } from './globals.service.js';
import { PagesService } from './pages.service.js';

/**
 * The website's content (03 D10, ECMS Pro's platform CMS): page drafts (If-Match), publish (immutable versions + the
 * site_state epoch, one runInPlatformTx()), restore, globals, and the site server purge after commit
 * (`POST 127.0.0.1:SITE_PORT/__site/purge` with the HKDF site key: site-purge.ts, site-key.ts). Endpoints:
 * cms.controller.ts. Sections validate with @exam/shared site/blocks.ts.
 */
@Module({
  imports: [AdminModule, MediaModule],
  controllers: [CmsController],
  providers: [PagesService, GlobalsService],
  exports: [PagesService, GlobalsService],
})
export class CmsModule {}
