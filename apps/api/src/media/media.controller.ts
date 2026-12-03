// Copied from ECMS Pro apps/api/src/core/media/media.controller.ts (commit 22554e87), changed: under /api/admin/cms/media behind AdminGuard (every admin may manage media).
/**
 * The media library API (admin.exam.tadreb.live, AdminGuard):
 *   POST   /api/admin/cms/media                  multipart: `original` + optional `w640` / `w1280` /
 *                                                    `w1920` (WebP) + optional `og` (1200×630 JPEG) + `meta` (JSON
 *                                                    CmsMediaUploadMeta) → CmsMediaDto; 413 cms_media_too_large over
 *                                                    2 MB a file, 422 cms_media_invalid otherwise
 *   GET    /api/admin/cms/media?q=&before=       → CmsMediaDto[] with usage, newest first
 *   PATCH  /api/admin/cms/media/:id              CmsMediaUploadMeta → CmsMediaDto
 *   DELETE /api/admin/cms/media/:id              → 204; 409 cms_media_in_use
 *   POST   /api/admin/cms/media/youtube-poster   {youtubeId} → CmsMediaDto (the captured poster)
 */
import {
  type ArgumentsHost, BadRequestException, Body, Catch, Controller, Delete, type ExceptionFilter, Get, HttpCode, Param, ParseIntPipe, Patch,
  PayloadTooLargeException, Post, Query, UploadedFiles, UseFilters, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { MEDIA_LIMITS, YOUTUBE_ID_RE, type CmsMediaDto, type CmsYoutubePosterRequest } from '@exam/shared';
import { AdminGuard } from '../admin/admin.guard.js';
import { CMS_ERRORS, cmsError } from '../cms/errors.js';
import { ZodPipe } from '../core/http/zod.pipe.js';
import { MEDIA_FILE_FIELDS, MEDIA_UPLOAD_FIELDS, MediaService, mediaPatchSchema, type UploadedParts } from './media.service.js';

/** Multer's limits surface as 413 / 400: answer them with the media codes. */
@Catch(PayloadTooLargeException, BadRequestException)
class UploadLimitFilter implements ExceptionFilter {
  catch(e: PayloadTooLargeException | BadRequestException, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    if (e instanceof PayloadTooLargeException) {
      const err = CMS_ERRORS.cms_media_too_large;
      res.status(err.status).json({ statusCode: err.status, code: 'cms_media_too_large', message: err.message, details: { maxBytes: MEDIA_LIMITS.maxVariantBytes } });
      return;
    }
    const body = e.getResponse();
    // an unexpected field / too many parts from multer; our own 400s keep their body
    if (typeof body === 'object' && body && 'code' in body) {
      res.status(400).json(body);
      return;
    }
    const err = CMS_ERRORS.cms_media_invalid;
    res.status(err.status).json({ statusCode: err.status, code: 'cms_media_invalid', message: err.message, details: { reason: 'multipart' } });
  }
}

const posterSchema: z.ZodType<CmsYoutubePosterRequest> = z.object({ youtubeId: z.string().regex(YOUTUBE_ID_RE) });

@Controller('api/admin/cms/media')
@UseGuards(AdminGuard)
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Post()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseFilters(UploadLimitFilter)
  @UseInterceptors(FileFieldsInterceptor(MEDIA_FILE_FIELDS.map((name) => ({ name, maxCount: 1 })), {
    storage: multer.memoryStorage(),
    limits: { fileSize: MEDIA_LIMITS.maxVariantBytes, files: MEDIA_FILE_FIELDS.length, fields: 1, fieldSize: 4096, parts: MEDIA_FILE_FIELDS.length + 1 },
  }))
  upload(@UploadedFiles() files: UploadedParts | undefined, @Body() body: Record<string, unknown> | undefined): Promise<CmsMediaDto> {
    return this.media.upload(files ?? {}, body?.[MEDIA_UPLOAD_FIELDS.meta]);
  }

  @Get()
  list(@Query('q') q?: string, @Query('before') before?: string): Promise<CmsMediaDto[]> {
    const b = before && /^\d{1,9}$/.test(before) ? Number(before) : undefined;
    return this.media.list(typeof q === 'string' ? q : undefined, b);
  }

  @Post('youtube-poster')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  poster(@Body(new ZodPipe(posterSchema)) body: CmsYoutubePosterRequest): Promise<CmsMediaDto> {
    return this.media.capturePoster(body.youtubeId);
  }

  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(mediaPatchSchema)) body: z.infer<typeof mediaPatchSchema>): Promise<CmsMediaDto> {
    if (body.alt === undefined && body.focal === undefined) throw cmsError('cms_media_invalid', { reason: 'empty' });
    return this.media.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', ParseIntPipe) id: number): Promise<void> {
    await this.media.remove(id);
  }
}
