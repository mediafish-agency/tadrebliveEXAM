// Copied from ECMS Pro apps/api/src/core/media/media.module.ts (commit 22554e87), changed: AdminModule for the guard.
import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { MediaController } from './media.controller.js';
import { MediaService } from './media.service.js';

/**
 * Uploaded media (docs/SAAS-DESIGN.md §5.3 "Media library"; work package A2): server-side checks of the browser-made
 * variants (magic bytes, dimensions, ≤ 2 MB, PNG / JPEG / WebP only, metadata stripped or refused: image.ts),
 * content-addressed storage under FILES_DIR (served by Caddy at /files/*: storage.ts), usage counts, the one-time
 * YouTube poster capture (youtube.ts). Contracts: @exam/shared cms.ts
 * (CMS_MEDIA_MIMES, MEDIA_LIMITS, CmsMediaDto). The CMS and the preview import MediaService.
 */
@Module({
  imports: [AdminModule],
  controllers: [MediaController],
  providers: [MediaService],
  exports: [MediaService],
})
export class MediaModule {}
