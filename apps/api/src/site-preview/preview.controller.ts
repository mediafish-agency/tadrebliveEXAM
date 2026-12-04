// Copied from ECMS Pro apps/api/src/site-preview/preview.controller.ts (commit 22554e87), changed: exam (03 D10): pages only, under /api/admin/cms behind AdminGuard; the key is always configured; the admin host only (Caddy); a course page previews under its course's header, the courses block with the catalog.
/**
 * Draft preview (03 D10):
 *   POST /api/admin/cms/pages/:id/preview-token   AdminGuard → CmsPreviewTokenResponse (5 minutes, the editor's iframe)
 *   POST /api/admin/cms/pages/:id/share-link      AdminGuard → CmsPreviewTokenResponse (24 hours, «معاينة على الهاتف»)
 *   GET  /__preview/:token[?lang=en]              no sign-in → the draft as HTML, rendered ONLY through the site-kit
 *        seam renderPreviewDocument(): `Content-Security-Policy: sandbox allow-scripts allow-popups; frame-ancestors
 *        'self'`, X-Frame-Options SAMEORIGIN, X-Robots-Tag noindex, Cache-Control no-store, Referrer-Policy no-referrer
 *        (the seam's headers, with these protections enforced: previewResponseHeaders). A bad or expired token is a
 *        small 404 page with the same protections. Caddy routes /__preview/* to the BFF on the admin host only (the
 *        editor frames it from there); the token is redacted from the access log (core/http/request-log.ts).
 */
import { Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Response } from 'express';
import { SITE_SCOPE_PLATFORM, previewPath, type CmsPreviewTokenResponse } from '@exam/shared';
import { AdminGuard } from '../admin/admin.guard.js';
import { CMS_ERRORS, cmsError } from '../cms/errors.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { pconn, platformAuditLog } from '../core/request-context.js';
import { cmsPages } from '../db/schema.js';
import { renderCoursePage, renderPreviewDocument } from '../site-kit/api.js';
import { previewResponseHeaders } from './preview-headers.js';
import { PreviewService } from './preview.service.js';
import { mintPreviewToken, previewKey, verifyPreviewToken, type PreviewTokenKind } from './preview-token.js';

/** Headers of every preview answer, the 404 page included (the seam sets the same on a rendered draft). */
const GUARD_HEADERS: Record<string, string> = {
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox; frame-ancestors 'self'",
  'X-Frame-Options': 'SAMEORIGIN',
  'X-Robots-Tag': 'noindex',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Type': 'text/html; charset=utf-8',
};

function notFoundPage(res: Response): void {
  const msg = CMS_ERRORS.cms_preview_invalid.message;
  const html = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="robots" content="noindex">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1"><title>tadreb.live</title></head>'
    + `<body style="font-family:system-ui,sans-serif;padding:2rem;color:#2b2b2b"><p>${msg.ar}</p><p dir="ltr" lang="en">${msg.en}</p></body></html>`;
  res.status(404).set(GUARD_HEADERS).send(html);
}

@Controller('api/admin/cms')
@UseGuards(AdminGuard)
export class PreviewTokenController {
  @Post('pages/:id/preview-token')
  @HttpCode(200)
  editorToken(@Param('id', ParseIntPipe) id: number): Promise<CmsPreviewTokenResponse> {
    return this.mint(id, 'editor');
  }

  @Post('pages/:id/share-link')
  @HttpCode(200)
  shareLink(@Param('id', ParseIntPipe) id: number): Promise<CmsPreviewTokenResponse> {
    return this.mint(id, 'share');
  }

  private async mint(id: number, kind: PreviewTokenKind): Promise<CmsPreviewTokenResponse> {
    const [row] = await pconn().select({ id: cmsPages.id }).from(cmsPages).where(eq(cmsPages.id, id));
    if (!row) throw cmsError('cms_not_found');
    const { token, expiresAt } = mintPreviewToken({ scope: SITE_SCOPE_PLATFORM, target: 'page', id, kind }, new Date(), previewKey());
    // a share link opens the draft to whoever holds it for 24 hours: who made one is recorded (never the token)
    if (kind === 'share') void platformAuditLog('cms.page.share_link', null, { pageId: id, expiresAt: expiresAt.toISOString() });
    return { token, url: previewPath(token), expiresAt: expiresAt.toISOString() };
  }
}

@Controller('__preview')
export class PreviewController {
  constructor(private readonly preview: PreviewService, private readonly catalog: CatalogService) {}

  @Get(':token')
  async render(@Param('token') token: string, @Query('lang') lang: string | undefined, @Res() res: Response): Promise<void> {
    const claims = verifyPreviewToken(token, new Date(), previewKey());
    if (!claims || claims.scope !== SITE_SCOPE_PLATFORM || claims.target !== 'page') return notFoundPage(res);
    const wanted = lang === 'en' ? 'en' : lang === 'ar' ? 'ar' : null;
    const input = await this.preview.input(pconn(), claims.id, wanted);
    if (!input) return notFoundPage(res);
    // the courses as the site shows them: for a course page's header and for the courses block (none while Odoo fails)
    const { page } = input;
    const needed = page.kind === 'course' || page.doc.sections.some((s) => s.type === 'courses');
    const courses = needed ? await this.catalog.publicCatalog(input.lang).then((c) => c.courses).catch(() => []) : [];
    // a course page whose course is not on the site previews as a plain page
    const course = page.kind === 'course' ? courses.find((c) => `courses/${c.slug}` === page.slug) : undefined;
    const out = course ? renderCoursePage({ ...input, course, courses }) : renderPreviewDocument({ ...input, courses });
    res.status(out.status).set(previewResponseHeaders(out.headers)).send(out.html);
  }
}
