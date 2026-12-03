// Copied from ECMS Pro apps/api/src/site-preview/site-preview.module.ts (commit 22554e87), changed: exam (03 D10): AdminModule for the guard; CatalogModule for the course pages.
import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { PreviewController, PreviewTokenController } from './preview.controller.js';
import { PreviewService } from './preview.service.js';

/**
 * Draft preview `GET /__preview/:token` on the admin host (03 D10): stateless HMAC tokens (HKDF from EXAM_SECRET_KEY;
 * editor 5 min, share link 24 h: preview-token.ts), rendered by the same site-kit as exam-site through its seam
 * `site-kit/api.ts` renderPreviewDocument(), with `Content-Security-Policy: sandbox allow-scripts allow-popups;
 * frame-ancestors 'self'`, X-Frame-Options SAMEORIGIN and X-Robots-Tag noindex. The editor talks to the frame with
 * @exam/shared site/preview-protocol.ts.
 */
@Module({
  imports: [AdminModule, CatalogModule],
  controllers: [PreviewTokenController, PreviewController],
  providers: [PreviewService],
})
export class SitePreviewModule {}
