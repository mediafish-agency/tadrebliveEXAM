// Copied from ECMS Pro apps/api/src/cms/cms.controller.ts (commit 22554e87), changed: under /api/admin/cms behind AdminGuard (ECMS @Can permissions: every admin may edit and publish); no posts.
/**
 * The CMS API (admin.exam.tadreb.live, AdminGuard; @exam/shared cms.ts DTOs). Drafts are saved with
 * `If-Match: "<draftRev>"` (428 cms_if_match_required without it, 409 cms_stale_draft when stale); publish answers
 * 422 cms_publish_invalid with `details.issues` (CmsPublishIssue[]).
 *   GET  /api/admin/cms/pages[?archived=1]  CmsPageListItem[]
 *   POST /api/admin/cms/pages  CmsCreatePageRequest → CmsPageDto (201)
 *   GET  /api/admin/cms/pages/:id/draft  CmsPageDto
 *   PUT  /api/admin/cms/pages/:id/draft  CmsSavePageDraftRequest → CmsSaveDraftResponse (+ `draft` when the server
 *        filled a video poster)
 *   POST /api/admin/cms/pages/:id/publish  CmsPublishRequest → CmsPublishResponse
 *   GET  /api/admin/cms/pages/:id/versions  CmsVersionDto[]
 *   POST /api/admin/cms/pages/:id/versions/:no/restore  → CmsPageDto (If-Match optional)
 *   GET  /api/admin/cms/globals/:key  CmsGlobalDto
 *   PUT  /api/admin/cms/globals/:key  {draft} → CmsSaveDraftResponse
 *   POST /api/admin/cms/globals/:key/publish  {draftRev} → CmsPublishResponse
 * Media: media/media.controller.ts.
 */
import { Body, Controller, Get, Headers, HttpCode, Param, ParseIntPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import {
  parseCmsRevTag,
  type CmsGlobalDto, type CmsPageDto, type CmsPageListItem, type CmsPublishResponse, type CmsSaveDraftResponse, type CmsVersionDto,
  type SitePageDoc,
} from '@exam/shared';
import { AdminGuard } from '../admin/admin.guard.js';
import { ZodPipe } from '../core/http/zod.pipe.js';
import { cmsError } from './errors.js';
import { GlobalsService, isCmsGlobalKey } from './globals.service.js';
import { PagesService } from './pages.service.js';
import {
  createPageSchema, publishGlobalSchema, publishSchema, savePageDraftSchema,
  type CreatePageInput, type PublishInput, type SavePageDraftInput,
} from './schemas.js';

/** The If-Match revision, or null when the header is absent; a malformed header is a missing one. */
const rev = (header: string | undefined): number | null => parseCmsRevTag(header);

function globalKey(key: string) {
  if (!isCmsGlobalKey(key)) throw cmsError('cms_not_found', { key: key.slice(0, 40) });
  return key;
}

/** A global's PUT body: `{draft: value}` (canonical) or the value itself. */
const globalBody = (body: unknown): unknown =>
  body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 1 && 'draft' in body ? (body as { draft: unknown }).draft : body;

@Controller('api/admin/cms')
@UseGuards(AdminGuard)
export class CmsController {
  constructor(private readonly pages: PagesService, private readonly globals: GlobalsService) {}

  /* ---------------------------------------------------------------- pages */

  @Get('pages')
  listPages(@Query('archived') archived?: string): Promise<CmsPageListItem[]> {
    return this.pages.list(archived === '1' || archived === 'true');
  }

  @Post('pages')
  createPage(@Body(new ZodPipe(createPageSchema)) body: CreatePageInput): Promise<CmsPageDto> {
    return this.pages.create(body);
  }

  @Get('pages/:id/draft')
  pageDraft(@Param('id', ParseIntPipe) id: number): Promise<CmsPageDto> {
    return this.pages.get(id);
  }

  @Put('pages/:id/draft')
  savePageDraft(
    @Param('id', ParseIntPipe) id: number, @Headers('if-match') ifMatch: string | undefined, @Body(new ZodPipe(savePageDraftSchema)) body: SavePageDraftInput,
  ): Promise<CmsSaveDraftResponse & { draft?: SitePageDoc }> {
    return this.pages.saveDraft(id, rev(ifMatch), body);
  }

  @Post('pages/:id/publish')
  @HttpCode(200)
  publishPage(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(publishSchema)) body: PublishInput): Promise<CmsPublishResponse> {
    return this.pages.publish(id, body);
  }

  @Get('pages/:id/versions')
  versions(@Param('id', ParseIntPipe) id: number): Promise<CmsVersionDto[]> {
    return this.pages.versions(id);
  }

  @Post('pages/:id/versions/:no/restore')
  @HttpCode(200)
  restore(@Param('id', ParseIntPipe) id: number, @Param('no', ParseIntPipe) no: number, @Headers('if-match') ifMatch: string | undefined): Promise<CmsPageDto> {
    return this.pages.restore(id, no, rev(ifMatch));
  }

  /* ---------------------------------------------------------------- globals */

  @Get('globals/:key')
  global(@Param('key') key: string): Promise<CmsGlobalDto> {
    return this.globals.get(globalKey(key));
  }

  @Put('globals/:key')
  saveGlobal(@Param('key') key: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown): Promise<CmsSaveDraftResponse> {
    return this.globals.save(globalKey(key), rev(ifMatch), globalBody(body));
  }

  @Post('globals/:key/publish')
  @HttpCode(200)
  publishGlobal(@Param('key') key: string, @Body(new ZodPipe(publishGlobalSchema)) body: z.infer<typeof publishGlobalSchema>): Promise<CmsPublishResponse> {
    return this.globals.publish(globalKey(key), body.draftRev);
  }
}
